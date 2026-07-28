// Navegador de mídia: importa da Fototeca (PhotosPicker) e do Files
// (fileImporter). Toque arma a mídia; o slot vazio da grade consome.

import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Transferable que copia o vídeo escolhido na Fototeca para um arquivo local.
struct ImportedMovie: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { received in
            let dest = FileManager.default.temporaryDirectory
                .appendingPathComponent(UUID().uuidString)
                .appendingPathExtension(received.file.pathExtension.isEmpty
                                        ? "mov" : received.file.pathExtension)
            try FileManager.default.copyItem(at: received.file, to: dest)
            return ImportedMovie(url: dest)
        }
    }
}

struct MediaBrowserView: View {
    @EnvironmentObject var store: EngineStore
    @State private var pickerItems: [PhotosPickerItem] = []
    @State private var showFileImporter = false
    @State private var importing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("MEDIA")
                    .font(.system(size: 11, weight: .bold)).tracking(1.5)
                    .foregroundStyle(Theme.dim)
                Spacer()
                if importing { ProgressView().controlSize(.small) }
            }

            PhotosPicker(selection: $pickerItems, matching: .videos) {
                importLabel("+ FOTOTECA")
            }
            Button { showFileImporter = true } label: {
                importLabel("+ ARQUIVOS")
            }
            .buttonStyle(.plain)

            Text(store.armedMediaId != nil
                 ? "Agora toque num slot vazio da grade."
                 : "Toque numa mídia para armar, depois num slot vazio.")
                .font(.system(size: 10))
                .foregroundStyle(store.armedMediaId != nil ? Theme.accent : Theme.dim)

            ScrollView {
                LazyVStack(spacing: 6) {
                    ForEach(store.mediaItems) { item in
                        mediaCard(item)
                    }
                }
            }
        }
        .padding(8)
        .background(Theme.panel)
        .onChange(of: pickerItems) { _, items in
            guard !items.isEmpty else { return }
            pickerItems = []
            importing = true
            Task {
                for item in items {
                    if let movie = try? await item.loadTransferable(type: ImportedMovie.self) {
                        await store.importVideo(from: movie.url, originalName: movie.url.lastPathComponent)
                        try? FileManager.default.removeItem(at: movie.url)
                    }
                }
                importing = false
            }
        }
        .fileImporter(
            isPresented: $showFileImporter,
            allowedContentTypes: [.movie, .mpeg4Movie, .quickTimeMovie],
            allowsMultipleSelection: true
        ) { result in
            guard case .success(let urls) = result else { return }
            importing = true
            Task {
                for url in urls {
                    let scoped = url.startAccessingSecurityScopedResource()
                    await store.importVideo(from: url, originalName: url.lastPathComponent)
                    if scoped { url.stopAccessingSecurityScopedResource() }
                }
                importing = false
            }
        }
    }

    private func importLabel(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 12, weight: .bold))
            .frame(maxWidth: .infinity, minHeight: 40)
            .background(Theme.panel2)
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).stroke(Theme.line, lineWidth: 1))
    }

    private func mediaCard(_ item: MediaItem) -> some View {
        let armed = store.armedMediaId == item.id
        return Button {
            store.armedMediaId = armed ? nil : item.id
        } label: {
            HStack(spacing: 8) {
                Group {
                    if let thumb = store.library.thumbnail(for: item) {
                        Image(uiImage: thumb).resizable().aspectRatio(contentMode: .fill)
                    } else {
                        Theme.panel2
                    }
                }
                .frame(width: 56, height: 34)
                .clipShape(RoundedRectangle(cornerRadius: 4))

                VStack(alignment: .leading, spacing: 2) {
                    Text(item.name)
                        .font(.system(size: 12, weight: .semibold))
                        .lineLimit(1)
                    Text("\(item.width)×\(item.height) · \(String(format: "%.1f", item.duration))s")
                        .font(.system(size: 10))
                        .foregroundStyle(Theme.dim)
                }
                Spacer(minLength: 0)
            }
            .padding(6)
            .background(armed ? Theme.accent.opacity(0.18) : Theme.panel2)
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .overlay(
                RoundedRectangle(cornerRadius: 6)
                    .stroke(armed ? Theme.accent : Theme.line, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Remover da biblioteca", role: .destructive) {
                store.removeMedia(id: item.id)
            }
        }
    }
}
