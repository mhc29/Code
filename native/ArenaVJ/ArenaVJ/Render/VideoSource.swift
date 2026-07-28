// Fonte de vídeo: um AVPlayer por camada, com textura Metal extraída do
// quadro corrente. Mesma decisão do app web: só o clipe ativo de cada camada
// decodifica, então a composição padrão mantém no máximo 4 decoders vivos.

import AVFoundation
import CoreVideo
import Foundation
import Metal

@MainActor
final class VideoSource {
    let player = AVPlayer()

    private var output: AVPlayerItemVideoOutput?
    private var textureCache: CVMetalTextureCache?
    private var endObserver: NSObjectProtocol?
    private var currentURL: URL?
    private var loopMode: PlayMode = .loop
    /// Retidos até o fim do frame para a GPU não ler textura liberada.
    private(set) var lastCVTexture: CVMetalTexture?
    private var lastTexture: MTLTexture?

    private(set) var videoWidth = 0
    private(set) var videoHeight = 0
    private(set) var duration: Double = 0

    init(device: MTLDevice) {
        player.isMuted = true
        player.actionAtItemEnd = .none
        CVMetalTextureCacheCreate(kCFAllocatorDefault, nil, device, nil, &textureCache)
        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: nil,
            queue: .main
        ) { [weak self] note in
            Task { @MainActor [weak self] in
                guard let self, let item = note.object as? AVPlayerItem,
                      item === self.player.currentItem else { return }
                if self.loopMode == .loop {
                    self.player.seek(to: .zero, toleranceBefore: .zero, toleranceAfter: .zero)
                    self.player.play()
                } else {
                    self.player.pause()
                }
            }
        }
    }

    deinit {
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
    }

    /// Aponta a fonte para outra URL. Sem efeito se já for a mesma.
    func load(url: URL?, playMode: PlayMode) {
        loopMode = playMode
        guard url != currentURL else { return }
        currentURL = url
        lastTexture = nil
        lastCVTexture = nil
        guard let url else {
            player.replaceCurrentItem(with: nil)
            return
        }

        let item = AVPlayerItem(url: url)
        let attrs: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
        ]
        let out = AVPlayerItemVideoOutput(pixelBufferAttributes: attrs)
        item.add(out)
        output = out
        player.replaceCurrentItem(with: item)
        player.play()

        Task { [weak self] in
            let asset = item.asset
            let duration = (try? await asset.load(.duration).seconds) ?? 0
            await MainActor.run { self?.duration = duration }
        }
    }

    /// Reinicia no começo — usado pelos modos de sync por batida/compasso.
    func retrigger() {
        player.seek(to: .zero, toleranceBefore: .zero, toleranceAfter: .zero)
        if player.rate == 0 { player.play() }
    }

    func setRate(_ rate: Float) {
        let clamped = Swift.min(Swift.max(rate, 0.0625), 16)
        // Trocar rate a cada frame reseta o pipeline de decodificação.
        if abs(player.rate - clamped) > 0.001, player.currentItem != nil {
            player.rate = clamped
        }
    }

    /// Textura do quadro corrente. Reusa a anterior quando não há quadro novo.
    func currentTexture() -> MTLTexture? {
        guard let output, let cache = textureCache else { return lastTexture }
        let hostTime = CACurrentMediaTime()
        let itemTime = output.itemTime(forHostTime: hostTime)
        guard output.hasNewPixelBuffer(forItemTime: itemTime),
              let pixelBuffer = output.copyPixelBuffer(forItemTime: itemTime, itemTimeForDisplay: nil)
        else { return lastTexture }

        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        var cvTexture: CVMetalTexture?
        let status = CVMetalTextureCacheCreateTextureFromImage(
            kCFAllocatorDefault, cache, pixelBuffer, nil,
            .bgra8Unorm, width, height, 0, &cvTexture
        )
        guard status == kCVReturnSuccess, let cvTexture,
              let texture = CVMetalTextureGetTexture(cvTexture) else { return lastTexture }

        videoWidth = width
        videoHeight = height
        lastCVTexture = cvTexture
        lastTexture = texture
        return texture
    }

    func dispose() {
        player.pause()
        player.replaceCurrentItem(with: nil)
        lastTexture = nil
        lastCVTexture = nil
    }
}
