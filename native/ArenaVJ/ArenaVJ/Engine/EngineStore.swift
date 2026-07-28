// Estado + ações — porta de src/engine/VJEngine.ts, sem a parte de render.
// A UI só chama métodos daqui; o RenderCore lê o estado a cada frame.

import Combine
import Foundation
import Metal
import QuartzCore

@MainActor
final class EngineStore: ObservableObject {
    @Published var composition: Composition
    @Published var selection: Selection = .none
    @Published var mediaItems: [MediaItem] = []
    /// Mídia armada no navegador, aguardando um toque num slot vazio.
    @Published var armedMediaId: String?
    /// Refletido do relógio uma vez por frame para a UI observar barato.
    @Published var displayBpm: Double = 128
    @Published var transportRunning = true
    @Published var beatInBar = 1

    let clock = BpmClock()
    let library = MediaLibrary()

    /// Uma fonte de vídeo por camada — só o clipe ativo decodifica.
    private(set) var sources: [String: VideoSource] = [:]
    private var device: MTLDevice?
    private var barsSinceAdvance = 0
    private var persistScheduled = false

    private static var storeURL: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("composition.json")
    }

    init() {
        if let data = try? Data(contentsOf: Self.storeURL),
           let saved = try? JSONDecoder().decode(Composition.self, from: data) {
            composition = saved
        } else {
            composition = Composition.makeDefault()
        }
        clock.bpm = composition.bpm
        mediaItems = library.items

        clock.onBeat = { [weak self] _ in self?.handleBeat() }
        clock.onBar = { [weak self] _ in self?.handleBar() }
    }

    /// Chamado pelo RenderCore quando o Metal está de pé.
    func attach(device: MTLDevice) {
        self.device = device
        for layer in composition.layers { syncLayerSource(layerId: layer.id) }
    }

    // ------------------------------------------------------------------ tick

    /// Um passo do relógio + sync das fontes. Chamado a cada frame pelo render.
    func tick(dt: Double) {
        clock.update(dt: dt)
        if displayBpm != clock.bpm { displayBpm = clock.bpm }
        if transportRunning != clock.running { transportRunning = clock.running }
        if beatInBar != clock.beatInBar { beatInBar = clock.beatInBar }

        for layer in composition.layers {
            guard let clip = layer.activeClip, let source = sources[layer.id] else { continue }
            switch clip.syncMode {
            case .stretch:
                // Encaixa o clipe em `syncBars` compassos.
                let target = Double(clip.syncBars * clock.beatsPerBar) * 60 / max(clock.bpm, 1)
                let span = max(source.duration, 0.05)
                source.setRate(Float(span / max(target, 0.05)) * clip.speed)
            default:
                source.setRate(clip.speed)
            }
        }
    }

    private func handleBeat() {
        for layer in composition.layers where layer.activeClip?.syncMode == .beat {
            sources[layer.id]?.retrigger()
        }
    }

    private func handleBar() {
        for layer in composition.layers where layer.activeClip?.syncMode == .bar {
            sources[layer.id]?.retrigger()
        }
        guard composition.autopilot.enabled else { return }
        barsSinceAdvance += 1
        guard barsSinceAdvance >= composition.autopilot.everyBars else { return }
        barsSinceAdvance = 0
        advanceColumn()
    }

    private func advanceColumn() {
        let ap = composition.autopilot
        let total = composition.columns.count
        guard total > 0 else { return }

        var candidates: [Int] = []
        for i in 0..<total where !ap.skipEmpty || columnHasClips(i) {
            candidates.append(i)
        }
        guard !candidates.isEmpty else { return }

        let current = composition.activeColumn ?? -1
        let next: Int
        if ap.mode == .random {
            let pool = candidates.count > 1 ? candidates.filter { $0 != current } : candidates
            next = pool.randomElement() ?? candidates[0]
        } else {
            let dir = ap.mode == .backward ? -1 : 1
            let pos = candidates.firstIndex(of: current) ?? (dir > 0 ? -1 : candidates.count)
            let idx = ((pos + dir) % candidates.count + candidates.count) % candidates.count
            next = candidates[idx]
        }
        triggerColumn(next)
    }

    private func columnHasClips(_ index: Int) -> Bool {
        composition.layers.contains { $0.clips.indices.contains(index) && $0.clips[index] != nil }
    }

    // ------------------------------------------------------------ transporte

    func tapTempo() {
        clock.tap()
        composition.bpm = clock.bpm
        persistSoon()
    }

    func setBpm(_ bpm: Double) {
        clock.bpm = bpm
        composition.bpm = clock.bpm
        displayBpm = clock.bpm
        persistSoon()
    }

    func toggleTransport() {
        clock.running.toggle()
        transportRunning = clock.running
    }

    func resync() {
        clock.resync()
        barsSinceAdvance = 0
        for layer in composition.layers where layer.activeClipId != nil {
            sources[layer.id]?.retrigger()
        }
    }

    func setMaster(_ v: Float) { composition.master = min(max(v, 0), 1) }
    func setCrossfade(_ v: Float) { composition.crossfade = min(max(v, 0), 1) }

    func setAutopilot(_ mutate: (inout AutopilotState) -> Void) {
        mutate(&composition.autopilot)
        barsSinceAdvance = 0
        persistSoon()
    }

    // --------------------------------------------------------------- disparo

    func triggerClip(layerId: String, clipId: String?) {
        guard let i = layerIndex(layerId) else { return }
        composition.layers[i].activeClipId = clipId
        syncLayerSource(layerId: layerId)
        persistSoon()
    }

    /// Dispara a coluna: cada camada assume seu clipe daquela posição.
    /// Camada sem clipe na coluna mantém o que está tocando.
    func triggerColumn(_ index: Int) {
        for i in composition.layers.indices {
            guard composition.layers[i].clips.indices.contains(index),
                  let clip = composition.layers[i].clips[index] else { continue }
            composition.layers[i].activeClipId = clip.id
            syncLayerSource(layerId: composition.layers[i].id)
        }
        composition.activeColumn = index
        persistSoon()
    }

    func clearLayer(layerId: String) { triggerClip(layerId: layerId, clipId: nil) }

    func clearAll() {
        for i in composition.layers.indices {
            composition.layers[i].activeClipId = nil
            syncLayerSource(layerId: composition.layers[i].id)
        }
        composition.activeColumn = nil
        persistSoon()
    }

    private func syncLayerSource(layerId: String) {
        guard let device, let i = layerIndex(layerId) else { return }
        let layer = composition.layers[i]
        guard let clip = layer.activeClip, let media = library.item(id: clip.mediaId) else {
            sources[layerId]?.load(url: nil, playMode: .loop)
            return
        }
        let source = sources[layerId] ?? {
            let s = VideoSource(device: device)
            sources[layerId] = s
            return s
        }()
        source.load(url: library.url(for: media), playMode: clip.playMode)
        source.retrigger()
    }

    // ----------------------------------------------------------------- mídia

    func importVideo(from url: URL, originalName: String) async {
        do {
            _ = try await library.importVideo(from: url, originalName: originalName)
            mediaItems = library.items
        } catch {
            print("[media] falha ao importar \(originalName): \(error)")
        }
    }

    func removeMedia(id: String) {
        library.remove(id: id)
        mediaItems = library.items
        if armedMediaId == id { armedMediaId = nil }
    }

    /// Coloca a mídia armada num slot vazio, criando o clipe.
    func assignArmedMedia(layerId: String, column: Int) {
        guard let mediaId = armedMediaId,
              let media = library.item(id: mediaId),
              let i = layerIndex(layerId),
              composition.layers[i].clips.indices.contains(column) else { return }
        composition.layers[i].clips[column] = Clip(
            id: UUID().uuidString,
            name: media.name,
            mediaId: mediaId
        )
        armedMediaId = nil
        persistSoon()
    }

    func removeClip(layerId: String, column: Int) {
        guard let i = layerIndex(layerId),
              composition.layers[i].clips.indices.contains(column),
              let clip = composition.layers[i].clips[column] else { return }
        if composition.layers[i].activeClipId == clip.id {
            composition.layers[i].activeClipId = nil
            syncLayerSource(layerId: layerId)
        }
        for fx in clip.effects { RenderCore.shared.dropFeedback(instanceId: fx.id) }
        composition.layers[i].clips[column] = nil
        if case .clip(_, let clipId) = selection, clipId == clip.id { selection = .none }
        persistSoon()
    }

    // --------------------------------------------------------------- camadas

    func setLayer(_ layerId: String, _ mutate: (inout Layer) -> Void) {
        guard let i = layerIndex(layerId) else { return }
        mutate(&composition.layers[i])
        persistSoon()
    }

    // ----------------------------------------------------------------- clipe

    /// Aplica uma mutação ao clipe onde quer que ele esteja na grade.
    func setClip(_ clipId: String, _ mutate: (inout Clip) -> Void) {
        for i in composition.layers.indices {
            for j in composition.layers[i].clips.indices {
                guard composition.layers[i].clips[j]?.id == clipId else { continue }
                mutate(&composition.layers[i].clips[j]!)
                if composition.layers[i].activeClipId == clipId {
                    syncLayerSource(layerId: composition.layers[i].id)
                }
                persistSoon()
                return
            }
        }
    }

    // --------------------------------------------------------------- efeitos

    /// Aplica uma mutação à cadeia de efeitos do alvo selecionado.
    func withSelectedEffects(_ mutate: (inout [EffectInstance]) -> Void) {
        switch selection {
        case .none:
            return
        case .layer(let layerId):
            guard let i = layerIndex(layerId) else { return }
            mutate(&composition.layers[i].effects)
        case .clip(let layerId, let clipId):
            guard let i = layerIndex(layerId) else { return }
            for j in composition.layers[i].clips.indices
            where composition.layers[i].clips[j]?.id == clipId {
                mutate(&composition.layers[i].clips[j]!.effects)
            }
        }
        persistSoon()
    }

    var selectedEffects: [EffectInstance] {
        switch selection {
        case .none: return []
        case .layer(let layerId):
            return composition.layers.first { $0.id == layerId }?.effects ?? []
        case .clip(let layerId, let clipId):
            return composition.layers.first { $0.id == layerId }?.clip(id: clipId)?.effects ?? []
        }
    }

    var selectedClip: Clip? {
        guard case .clip(let layerId, let clipId) = selection else { return nil }
        return composition.layers.first { $0.id == layerId }?.clip(id: clipId)
    }

    var selectionLabel: String {
        switch selection {
        case .none: return "Nada selecionado"
        case .layer(let layerId):
            let name = composition.layers.first { $0.id == layerId }?.name ?? "?"
            return "Layer · \(name)"
        case .clip(let layerId, let clipId):
            let name = composition.layers.first { $0.id == layerId }?.clip(id: clipId)?.name ?? "?"
            return "Clip · \(name)"
        }
    }

    func addEffect(typeId: String) {
        guard let fx = EffectRegistry.makeInstance(typeId: typeId) else { return }
        withSelectedEffects { $0.append(fx) }
    }

    func removeEffect(instanceId: String) {
        withSelectedEffects { chain in
            chain.removeAll { $0.id == instanceId }
        }
        RenderCore.shared.dropFeedback(instanceId: instanceId)
    }

    func moveEffect(instanceId: String, delta: Int) {
        withSelectedEffects { chain in
            guard let i = chain.firstIndex(where: { $0.id == instanceId }) else { return }
            let j = i + delta
            guard j >= 0 && j < chain.count else { return }
            chain.swapAt(i, j)
        }
    }

    // ---------------------------------------------------------- persistência

    private func layerIndex(_ layerId: String) -> Int? {
        composition.layers.firstIndex { $0.id == layerId }
    }

    private func persistSoon() {
        guard !persistScheduled else { return }
        persistScheduled = true
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 500_000_000)
            self?.persistScheduled = false
            self?.persist()
        }
    }

    private func persist() {
        guard let data = try? JSONEncoder().encode(composition) else { return }
        try? data.write(to: Self.storeURL)
    }
}
