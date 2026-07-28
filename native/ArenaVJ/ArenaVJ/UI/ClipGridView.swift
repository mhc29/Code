// Grade de clipes: colunas dispáraveis no topo, uma linha por camada.
// Fluxo de preenchimento igual ao web: arma uma mídia, toca no slot vazio.

import SwiftUI

struct ClipGridView: View {
    @EnvironmentObject var store: EngineStore

    private let layerColWidth: CGFloat = 230
    private let clipColWidth: CGFloat = 128
    private let rowHeight: CGFloat = 96

    var body: some View {
        ScrollView([.horizontal, .vertical]) {
            VStack(alignment: .leading, spacing: 5) {
                headerRow
                ForEach(store.composition.layers) { layer in
                    HStack(spacing: 5) {
                        LayerControlView(layer: layer)
                            .frame(width: layerColWidth, height: rowHeight)
                        ForEach(0..<store.composition.columns.count, id: \.self) { col in
                            ClipCellView(layer: layer, column: col)
                                .frame(width: clipColWidth, height: rowHeight)
                        }
                    }
                }
            }
            .padding(8)
        }
        .background(Theme.bg)
    }

    private var headerRow: some View {
        HStack(spacing: 5) {
            Text("COMPOSITION")
                .font(.system(size: 10, weight: .bold)).tracking(1.5)
                .foregroundStyle(Theme.dim)
                .frame(width: layerColWidth, alignment: .leading)
            ForEach(Array(store.composition.columns.enumerated()), id: \.element.id) { index, column in
                ConsoleButton(
                    label: column.name,
                    active: store.composition.activeColumn == index
                ) {
                    store.triggerColumn(index)
                }
                .frame(width: clipColWidth)
            }
        }
    }
}

struct LayerControlView: View {
    @EnvironmentObject var store: EngineStore
    let layer: Layer

    var body: some View {
        VStack(spacing: 4) {
            HStack {
                Button {
                    store.selection = .layer(layerId: layer.id)
                } label: {
                    Text(layer.name)
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(isSelected ? Theme.select : Theme.text)
                }
                .buttonStyle(.plain)
                Spacer()
                miniToggle("B", on: layer.bypassed, tint: Theme.danger) {
                    store.setLayer(layer.id) { $0.bypassed.toggle() }
                }
                miniToggle("S", on: layer.solo, tint: Theme.accent) {
                    store.setLayer(layer.id) { $0.solo.toggle() }
                }
                miniToggle("✕", on: false, tint: Theme.dim) {
                    store.clearLayer(layerId: layer.id)
                }
            }

            Slider(value: Binding(
                get: { Double(layer.opacity) },
                set: { v in store.setLayer(layer.id) { $0.opacity = Float(v) } }
            ), in: 0...1)
            .tint(Theme.accent)

            HStack(spacing: 4) {
                Picker("", selection: Binding(
                    get: { layer.blendMode },
                    set: { mode in store.setLayer(layer.id) { $0.blendMode = mode } }
                )) {
                    ForEach(BlendMode.allCases) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.menu)
                .tint(Theme.text)
                .frame(maxWidth: .infinity)

                ForEach(CrossfadeGroup.allCases) { group in
                    miniToggle(
                        group == .master ? "M" : group.rawValue,
                        on: layer.group == group,
                        tint: Theme.accent
                    ) {
                        store.setLayer(layer.id) { $0.group = group }
                    }
                }
            }
        }
        .padding(6)
        .background(Theme.panel)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .overlay(RoundedRectangle(cornerRadius: 6).stroke(Theme.line, lineWidth: 1))
    }

    private var isSelected: Bool {
        if case .layer(let id) = store.selection { return id == layer.id }
        return false
    }

    private func miniToggle(_ label: String, on: Bool, tint: Color,
                            action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.system(size: 11, weight: .bold))
                .frame(width: 28, height: 28)
                .background(on ? tint : Theme.panel2)
                .foregroundStyle(on ? .black : Theme.text)
                .clipShape(RoundedRectangle(cornerRadius: 4))
        }
        .buttonStyle(.plain)
    }
}

struct ClipCellView: View {
    @EnvironmentObject var store: EngineStore
    let layer: Layer
    let column: Int

    private var clip: Clip? {
        layer.clips.indices.contains(column) ? layer.clips[column] : nil
    }

    var body: some View {
        Group {
            if let clip {
                filledCell(clip)
            } else {
                emptyCell
            }
        }
    }

    private func filledCell(_ clip: Clip) -> some View {
        let playing = layer.activeClipId == clip.id
        let selected: Bool = {
            if case .clip(_, let id) = store.selection { return id == clip.id }
            return false
        }()

        return Button {
            store.triggerClip(layerId: layer.id, clipId: clip.id)
            store.selection = .clip(layerId: layer.id, clipId: clip.id)
        } label: {
            ZStack(alignment: .bottomLeading) {
                if let media = store.library.item(id: clip.mediaId),
                   let thumb = store.library.thumbnail(for: media) {
                    Image(uiImage: thumb)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                } else {
                    Theme.panel2
                }
                LinearGradient(colors: [.clear, .black.opacity(0.8)],
                               startPoint: .center, endPoint: .bottom)
                Text(clip.name)
                    .font(.system(size: 10, weight: .semibold))
                    .lineLimit(1)
                    .padding(4)
                if clip.syncMode != .free {
                    Text(clip.syncMode.rawValue.uppercased())
                        .font(.system(size: 8, weight: .heavy))
                        .padding(.horizontal, 4).padding(.vertical, 1)
                        .background(Theme.accent)
                        .foregroundStyle(.black)
                        .clipShape(RoundedRectangle(cornerRadius: 3))
                        .frame(maxWidth: .infinity, maxHeight: .infinity,
                               alignment: .topLeading)
                        .padding(3)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .overlay(
                RoundedRectangle(cornerRadius: 6)
                    .stroke(playing ? Theme.accent : (selected ? Theme.select : Theme.line),
                            lineWidth: playing || selected ? 2 : 1)
            )
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Remover clipe", role: .destructive) {
                store.removeClip(layerId: layer.id, column: column)
            }
        }
    }

    private var emptyCell: some View {
        Button {
            store.assignArmedMedia(layerId: layer.id, column: column)
        } label: {
            RoundedRectangle(cornerRadius: 6)
                .strokeBorder(
                    store.armedMediaId != nil ? Theme.accent : Theme.line,
                    style: StrokeStyle(lineWidth: 1, dash: [5])
                )
                .background(
                    store.armedMediaId != nil
                        ? Theme.accent.opacity(0.08) : Color.clear
                )
                .overlay(Text("+").font(.system(size: 20)).foregroundStyle(Theme.dim))
        }
        .buttonStyle(.plain)
    }
}
