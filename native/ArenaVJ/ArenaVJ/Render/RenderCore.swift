// Compositor Metal — porta de src/engine/render/Renderer.ts.
//
// A cada vsync: cada camada visível desenha seu clipe num alvo, roda as
// cadeias de efeitos em ping-pong, é composta no acumulador do seu grupo;
// crossfade A/B, grupo master por cima, master fader no fim. O resultado fica
// em `programTexture`, que o preview do iPad e a tela externa apenas blitam —
// um render, N telas.

import Foundation
import Metal
import MetalKit
import QuartzCore
import UIKit

// Espelhos exatos dos structs de Shaders.metal — layout é contrato.
private struct SourceUniforms {
    var fitScale: SIMD2<Float>
    var offset: SIMD2<Float>
    var scale: Float
    var rotation: Float
    var opacity: Float
    var pad: Float = 0
}

private struct CompositeUniforms {
    var opacity: Float
    var mode: Int32
}

private struct CrossfadeUniforms {
    var mixAB: Float
    var master: Float
}

private struct FitUniforms {
    var scale: SIMD2<Float>
}

private struct FxUniforms {
    var resolution: SIMD2<Float>
    var time: Float
    var beatPos: Float
    var beatEnv: Float
    var mix_: Float
    var params: (Float, Float, Float, Float, Float, Float, Float, Float)

    init(resolution: SIMD2<Float>, time: Float, beatPos: Float, beatEnv: Float,
         mix mixValue: Float, params list: [Float]) {
        self.resolution = resolution
        self.time = time
        self.beatPos = beatPos
        self.beatEnv = beatEnv
        self.mix_ = mixValue
        func at(_ i: Int) -> Float { i < list.count ? list[i] : 0 }
        self.params = (at(0), at(1), at(2), at(3), at(4), at(5), at(6), at(7))
    }
}

@MainActor
final class RenderCore: NSObject {
    static let shared = RenderCore()

    let device: MTLDevice
    private let queue: MTLCommandQueue
    private let library: MTLLibrary

    private var pipeSource: MTLRenderPipelineState!
    private var pipeComposite: MTLRenderPipelineState!
    private var pipeCrossfade: MTLRenderPipelineState!
    private var pipeBlitOffscreen: MTLRenderPipelineState!
    private var pipeFitView: MTLRenderPipelineState!
    private var effectPipes: [String: MTLRenderPipelineState] = [:]

    /// Alvo final de cada frame; as views só leem daqui.
    private(set) var programTexture: MTLTexture!
    private var pool: [MTLTexture] = []
    private var poolInUse = 0
    private var feedbackBuffers: [String: MTLTexture] = [:]

    private var store: EngineStore?
    private var displayLink: CADisplayLink?
    private var lastTimestamp: CFTimeInterval = 0
    /// Views vivas que blitam o programa (preview + telas externas).
    private var blitViews = NSHashTable<MTKView>.weakObjects()

    private let width = Composition.outputWidth
    private let height = Composition.outputHeight

    override private init() {
        guard let device = MTLCreateSystemDefaultDevice(),
              let queue = device.makeCommandQueue(),
              let library = device.makeDefaultLibrary() else {
            fatalError("Metal indisponível")
        }
        self.device = device
        self.queue = queue
        self.library = library
        super.init()
        buildPipelines()
        programTexture = makeTexture()
    }

    func attach(store: EngineStore) {
        self.store = store
        store.attach(device: device)
        guard displayLink == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(frame))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
        link.add(to: .main, forMode: .common)
        displayLink = link
    }

    // ------------------------------------------------------------------ views

    /// MTKView que apenas desenha o programa com aspect-fit. Serve tanto para o
    /// preview no console quanto para a janela na tela externa.
    func makeBlitView() -> MTKView {
        let view = MTKView(frame: .zero, device: device)
        view.delegate = self
        view.framebufferOnly = true
        view.preferredFramesPerSecond = 60
        view.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)
        blitViews.add(view)
        return view
    }

    // ------------------------------------------------------------------ frame

    @objc private func frame(link: CADisplayLink) {
        let dt = lastTimestamp == 0 ? 0 : link.targetTimestamp - lastTimestamp
        lastTimestamp = link.targetTimestamp
        guard let store else { return }
        store.tick(dt: dt)
        render(store: store)
    }

    private func render(store: EngineStore) {
        guard let cmd = queue.makeCommandBuffer() else { return }
        poolInUse = 0

        let comp = store.composition
        var groups: [CrossfadeGroup: MTLTexture] = [
            .a: acquireCleared(cmd),
            .b: acquireCleared(cmd),
            .master: acquireCleared(cmd),
        ]
        let anySolo = comp.layers.contains { $0.solo }

        // Primeiro da lista = camada de cima; compõe de baixo para cima.
        for layer in comp.layers.reversed() {
            if layer.bypassed { continue }
            if anySolo && !layer.solo { continue }
            if layer.opacity <= 0.001 { continue }
            guard let clip = layer.activeClip,
                  let source = store.sources[layer.id],
                  let videoTexture = source.currentTexture() else { continue }

            var rendered = acquire()
            drawSource(cmd, into: rendered, video: videoTexture, clip: clip,
                       videoW: source.videoWidth, videoH: source.videoHeight)
            rendered = applyEffects(cmd, input: rendered, effects: clip.effects, store: store)
            rendered = applyEffects(cmd, input: rendered, effects: layer.effects, store: store)

            let target = groups[layer.group]!
            let composed = acquire()
            var u = CompositeUniforms(opacity: layer.opacity, mode: layer.blendMode.shaderIndex)
            drawPass(cmd, into: composed, pipeline: pipeComposite,
                     textures: [target, rendered], bytes: &u,
                     length: MemoryLayout<CompositeUniforms>.stride)
            groups[layer.group] = composed
        }

        // Crossfade A/B com master, e o grupo master composto por cima.
        let mixed = acquire()
        var xf = CrossfadeUniforms(mixAB: comp.crossfade, master: comp.master)
        drawPass(cmd, into: mixed, pipeline: pipeCrossfade,
                 textures: [groups[.a]!, groups[.b]!], bytes: &xf,
                 length: MemoryLayout<CrossfadeUniforms>.stride)

        var top = CompositeUniforms(opacity: comp.master, mode: 0)
        drawPass(cmd, into: programTexture, pipeline: pipeComposite,
                 textures: [mixed, groups[.master]!], bytes: &top,
                 length: MemoryLayout<CompositeUniforms>.stride)

        // Retém as texturas de vídeo até a GPU terminar de ler.
        let held = store.sources.values.compactMap { $0.lastCVTexture }
        cmd.addCompletedHandler { _ in _ = held }
        cmd.commit()
    }

    private func drawSource(_ cmd: MTLCommandBuffer, into target: MTLTexture,
                            video: MTLTexture, clip: Clip, videoW: Int, videoH: Int) {
        let fit = fitScale(clip.fit, vw: videoW, vh: videoH, ow: width, oh: height)
        var u = SourceUniforms(
            fitScale: fit,
            offset: SIMD2(clip.offsetX, clip.offsetY),
            scale: clip.scale,
            rotation: clip.rotation,
            opacity: clip.opacity
        )
        drawPass(cmd, into: target, pipeline: pipeSource, textures: [video],
                 bytes: &u, length: MemoryLayout<SourceUniforms>.stride, clear: true)
    }

    private func applyEffects(_ cmd: MTLCommandBuffer, input: MTLTexture,
                              effects: [EffectInstance], store: EngineStore) -> MTLTexture {
        var current = input
        for fx in effects {
            guard fx.enabled, fx.mix > 0.001,
                  let def = EffectRegistry.byId[fx.type],
                  let pipe = effectPipes[def.fragmentName] else { continue }

            let output = acquire()
            var u = FxUniforms(
                resolution: SIMD2(Float(width), Float(height)),
                time: Float(store.clock.time),
                beatPos: Float(store.clock.beatPos),
                beatEnv: Float(store.clock.beatEnv),
                mix: fx.mix,
                params: fx.params.map(\.value)
            )
            var textures = [current]
            if def.usesFeedback { textures.append(feedbackBuffer(fx.id, cmd)) }
            drawPass(cmd, into: output, pipeline: pipe, textures: textures,
                     bytes: &u, length: MemoryLayout<FxUniforms>.stride)

            if def.usesFeedback {
                // Guarda a saída para o próximo frame realimentar.
                var none: Int32 = 0
                drawPass(cmd, into: feedbackBuffers[fx.id]!, pipeline: pipeBlitOffscreen,
                         textures: [output], bytes: &none, length: MemoryLayout<Int32>.stride)
            }
            current = output
        }
        return current
    }

    /// Passe fullscreen genérico para os alvos offscreen.
    private func drawPass(_ cmd: MTLCommandBuffer, into target: MTLTexture,
                          pipeline: MTLRenderPipelineState, textures: [MTLTexture],
                          bytes: UnsafeMutableRawPointer, length: Int, clear: Bool = true) {
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = target
        pass.colorAttachments[0].loadAction = clear ? .clear : .load
        pass.colorAttachments[0].storeAction = .store
        pass.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
        guard let enc = cmd.makeRenderCommandEncoder(descriptor: pass) else { return }
        enc.setRenderPipelineState(pipeline)
        for (i, tex) in textures.enumerated() { enc.setFragmentTexture(tex, index: i) }
        enc.setFragmentBytes(bytes, length: length, index: 0)
        enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        enc.endEncoding()
    }

    // ------------------------------------------------------------- infra GPU

    private func buildPipelines() {
        pipeSource = makePipeline(fragment: "sourceFragment", format: .rgba8Unorm)
        pipeComposite = makePipeline(fragment: "compositeFragment", format: .rgba8Unorm)
        pipeCrossfade = makePipeline(fragment: "crossfadeFragment", format: .rgba8Unorm)
        pipeBlitOffscreen = makePipeline(fragment: "blitFragment", format: .rgba8Unorm)
        pipeFitView = makePipeline(
            vertex: "fitVertex", fragment: "blitFragment", format: .bgra8Unorm)
        for def in EffectRegistry.all {
            effectPipes[def.fragmentName] = makePipeline(fragment: def.fragmentName, format: .rgba8Unorm)
        }
    }

    private func makePipeline(vertex: String = "fullscreenVertex", fragment: String,
                              format: MTLPixelFormat) -> MTLRenderPipelineState {
        let desc = MTLRenderPipelineDescriptor()
        desc.vertexFunction = library.makeFunction(name: vertex)
        desc.fragmentFunction = library.makeFunction(name: fragment)
        desc.colorAttachments[0].pixelFormat = format
        do {
            return try device.makeRenderPipelineState(descriptor: desc)
        } catch {
            fatalError("Pipeline \(fragment): \(error)")
        }
    }

    private func makeTexture() -> MTLTexture {
        let desc = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .rgba8Unorm, width: width, height: height, mipmapped: false)
        desc.usage = [.renderTarget, .shaderRead]
        desc.storageMode = .private
        guard let tex = device.makeTexture(descriptor: desc) else {
            fatalError("Falha ao alocar render target")
        }
        return tex
    }

    /// Pool de alvos do mesmo tamanho — alocar por frame estoura a memória.
    private func acquire() -> MTLTexture {
        if poolInUse < pool.count {
            poolInUse += 1
            return pool[poolInUse - 1]
        }
        let tex = makeTexture()
        pool.append(tex)
        poolInUse += 1
        return tex
    }

    private func acquireCleared(_ cmd: MTLCommandBuffer) -> MTLTexture {
        let tex = acquire()
        var none: Int32 = 0
        // Limpa via passe vazio (loadAction .clear + draw nulo não existe; o
        // blit de si mesmo com clear resolve barato).
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = tex
        pass.colorAttachments[0].loadAction = .clear
        pass.colorAttachments[0].storeAction = .store
        pass.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
        cmd.makeRenderCommandEncoder(descriptor: pass)?.endEncoding()
        _ = none
        return tex
    }

    private func feedbackBuffer(_ id: String, _ cmd: MTLCommandBuffer) -> MTLTexture {
        if let buf = feedbackBuffers[id] { return buf }
        let buf = makeTexture()
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = buf
        pass.colorAttachments[0].loadAction = .clear
        pass.colorAttachments[0].storeAction = .store
        cmd.makeRenderCommandEncoder(descriptor: pass)?.endEncoding()
        feedbackBuffers[id] = buf
        return buf
    }

    func dropFeedback(instanceId: String) {
        feedbackBuffers.removeValue(forKey: instanceId)
    }
}

// Blit do programa para cada view com aspect-fit.
extension RenderCore: MTKViewDelegate {
    nonisolated func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

    nonisolated func draw(in view: MTKView) {
        MainActor.assumeIsolated {
            guard let program = programTexture,
                  let pass = view.currentRenderPassDescriptor,
                  let drawable = view.currentDrawable,
                  let cmd = queue.makeCommandBuffer(),
                  let enc = cmd.makeRenderCommandEncoder(descriptor: pass) else { return }

            let viewW = Float(view.drawableSize.width)
            let viewH = Float(view.drawableSize.height)
            let programAspect = Float(width) / Float(height)
            let viewAspect = viewW / max(viewH, 1)
            var fit = FitUniforms(scale: SIMD2(1, 1))
            if viewAspect > programAspect {
                fit.scale = SIMD2(programAspect / viewAspect, 1)
            } else {
                fit.scale = SIMD2(1, viewAspect / programAspect)
            }

            enc.setRenderPipelineState(pipeFitView)
            enc.setVertexBytes(&fit, length: MemoryLayout<FitUniforms>.stride, index: 0)
            enc.setFragmentTexture(program, index: 0)
            enc.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
            enc.endEncoding()
            cmd.present(drawable)
            cmd.commit()
        }
    }
}

private func fitScale(_ fit: FitMode, vw: Int, vh: Int, ow: Int, oh: Int) -> SIMD2<Float> {
    guard vw > 0, vh > 0 else { return SIMD2(1, 1) }
    let va = Float(vw) / Float(vh)
    let oa = Float(ow) / Float(oh)
    switch fit {
    case .stretch: return SIMD2(1, 1)
    case .native: return SIMD2(Float(vw) / Float(ow), Float(vh) / Float(oh))
    case .contain: return va > oa ? SIMD2(1, va / oa) : SIMD2(oa / va, 1)
    case .cover: return va > oa ? SIMD2(oa / va, 1) : SIMD2(1, va / oa)
    }
}
