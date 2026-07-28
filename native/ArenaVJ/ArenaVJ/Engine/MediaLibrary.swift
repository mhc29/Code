// Biblioteca de mídia: cópia dos vídeos importados para Documents/Media,
// metadados + miniaturas persistidos. Equivalente ao IndexedDB do app web,
// só que aqui os arquivos são cidadãos de primeira classe do sandbox.

import AVFoundation
import Foundation
import UIKit

@MainActor
final class MediaLibrary {
    private(set) var items: [MediaItem] = []

    private let mediaDir: URL
    private let indexFile: URL

    init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        mediaDir = docs.appendingPathComponent("Media", isDirectory: true)
        indexFile = docs.appendingPathComponent("media.json")
        try? FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        load()
    }

    func url(for item: MediaItem) -> URL {
        mediaDir.appendingPathComponent(item.fileName)
    }

    func thumbnail(for item: MediaItem) -> UIImage? {
        guard let name = item.thumbFileName else { return nil }
        return UIImage(contentsOfFile: mediaDir.appendingPathComponent(name).path)
    }

    func item(id: String) -> MediaItem? {
        items.first { $0.id == id }
    }

    /// Copia o arquivo para dentro do sandbox, extrai metadados e miniatura.
    func importVideo(from source: URL, originalName: String) async throws -> MediaItem {
        let id = UUID().uuidString
        let ext = source.pathExtension.isEmpty ? "mov" : source.pathExtension
        let fileName = "\(id).\(ext)"
        let dest = mediaDir.appendingPathComponent(fileName)
        try FileManager.default.copyItem(at: source, to: dest)

        let asset = AVURLAsset(url: dest)
        let duration = (try? await asset.load(.duration).seconds) ?? 0
        var width = 0
        var height = 0
        if let track = try? await asset.loadTracks(withMediaType: .video).first,
           let size = try? await track.load(.naturalSize),
           let transform = try? await track.load(.preferredTransform) {
            let oriented = size.applying(transform)
            width = Int(abs(oriented.width))
            height = Int(abs(oriented.height))
        }

        // Um quadro logo no início costuma ser preto; 10% adiante rende melhor.
        var thumbFileName: String? = nil
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 320, height: 320)
        let at = CMTime(seconds: Swift.min(duration * 0.1, 2), preferredTimescale: 600)
        if let cgImage = try? await generator.image(at: at).image {
            let name = "\(id).jpg"
            let data = UIImage(cgImage: cgImage).jpegData(compressionQuality: 0.6)
            if let data {
                try? data.write(to: mediaDir.appendingPathComponent(name))
                thumbFileName = name
            }
        }

        let cleanName = (originalName as NSString).deletingPathExtension
        let item = MediaItem(
            id: id,
            name: cleanName.isEmpty ? "clip" : cleanName,
            duration: duration,
            width: width,
            height: height,
            fileName: fileName,
            thumbFileName: thumbFileName
        )
        items.append(item)
        persist()
        return item
    }

    func remove(id: String) {
        guard let item = item(id: id) else { return }
        try? FileManager.default.removeItem(at: url(for: item))
        if let thumb = item.thumbFileName {
            try? FileManager.default.removeItem(at: mediaDir.appendingPathComponent(thumb))
        }
        items.removeAll { $0.id == id }
        persist()
    }

    private func load() {
        guard let data = try? Data(contentsOf: indexFile),
              let decoded = try? JSONDecoder().decode([MediaItem].self, from: data) else { return }
        // Itens cujo arquivo sumiu não voltam para a lista.
        items = decoded.filter {
            FileManager.default.fileExists(atPath: mediaDir.appendingPathComponent($0.fileName).path)
        }
    }

    private func persist() {
        guard let data = try? JSONEncoder().encode(items) else { return }
        try? data.write(to: indexFile)
    }
}
