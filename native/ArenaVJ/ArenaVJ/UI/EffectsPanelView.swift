// Painel inferior: parâmetros do clipe selecionado e a cadeia de efeitos.

import SwiftUI

struct EffectsPanelView: View {
    @EnvironmentObject var store: EngineStore
    @State private var collapsed = false

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(store.selectionLabel)
                    .font(.system(size: 11, weight: .bold)).tracking(1)
                    .foregroundStyle(Theme.dim)
                Spacer()
                Button(collapsed ? "▴" : "▾") { collapsed.toggle() }
                    .buttonStyle(.plain)
                    .frame(width: 34, height: 30)
            }
            .padding(.horizontal, 10).padding(.vertical, 4)

            if !collapsed {
                ScrollView(.horizontal) {
                    HStack(alignment: .top, spacing: 12) {
                        if store.selectedClip != nil { clipParams }
                        addEffectMenu
                        ForEach(store.selectedEffects) { fx in
                            EffectCardView(fx: fx)
                        }
                    }
                    .padding(10)
                }
                .frame(height: 210)
            }
        }
        .background(Theme.panel)
    }

    private var clipParams: some View {
        // Sliders editam via setClip para o clipe seguir selecionado na grade.
        let clip = store.selectedClip!
        return VStack(alignment: .leading, spacing: 4) {
            Text("CLIPE").font(.system(size: 10, weight: .bold)).foregroundStyle(Theme.accent)
            ParamSlider(label: "Opacidade", range: 0...1, value: clipBinding(clip.id, \.opacity)) {
                "\(Int($0 * 100))%"
            }
            ParamSlider(label: "Velocidade", range: 0.125...4, value: clipBinding(clip.id, \.speed)) {
                String(format: "%.2f×", $0)
            }
            ParamSlider(label: "Escala", range: 0.1...4, value: clipBinding(clip.id, \.scale)) {
                String(format: "%.2f×", $0)
            }
            ParamSlider(label: "Rotação", range: -3.1416...3.1416, value: clipBinding(clip.id, \.rotation)) {
                "\(Int($0 * 180 / .pi))°"
            }
            HStack {
                Picker("Sync", selection: Binding(
                    get: { clip.syncMode },
                    set: { mode in store.setClip(clip.id) { $0.syncMode = mode } }
                )) {
                    ForEach(SyncMode.allCases) { Text($0.label).tag($0) }
                }
                if clip.syncMode == .stretch {
                    Picker("", selection: Binding(
                        get: { clip.syncBars },
                        set: { bars in store.setClip(clip.id) { $0.syncBars = bars } }
                    )) {
                        ForEach([1, 2, 4, 8, 16], id: \.self) { Text("\($0)").tag($0) }
                    }
                }
                Picker("Fit", selection: Binding(
                    get: { clip.fit },
                    set: { fit in store.setClip(clip.id) { $0.fit = fit } }
                )) {
                    ForEach(FitMode.allCases) { Text($0.rawValue).tag($0) }
                }
            }
            .pickerStyle(.menu)
            .tint(Theme.text)
        }
        .frame(width: 330)
        .padding(8)
        .background(Theme.panel2)
        .clipShape(RoundedRectangle(cornerRadius: 6))
    }

    private func clipBinding(_ clipId: String, _ keyPath: WritableKeyPath<Clip, Float>) -> Binding<Float> {
        Binding(
            get: { store.selectedClip?[keyPath: keyPath] ?? 0 },
            set: { v in store.setClip(clipId) { $0[keyPath: keyPath] = v } }
        )
    }

    private var addEffectMenu: some View {
        Menu {
            ForEach(EffectRegistry.all) { def in
                Button(def.label) { store.addEffect(typeId: def.id) }
            }
        } label: {
            VStack {
                Text("+").font(.system(size: 22))
                Text("EFEITO").font(.system(size: 10, weight: .bold))
            }
            .foregroundStyle(store.selection == .none ? Theme.dim : Theme.text)
            .frame(width: 72, maxHeight: .infinity)
            .background(Theme.panel2)
            .clipShape(RoundedRectangle(cornerRadius: 6))
        }
        .disabled(store.selection == .none)
    }
}

struct EffectCardView: View {
    @EnvironmentObject var store: EngineStore
    let fx: EffectInstance

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(fx.type.uppercased())
                    .font(.system(size: 11, weight: .heavy)).tracking(0.5)
                    .foregroundStyle(fx.enabled ? Theme.accent : Theme.dim)
                Spacer()
                cardButton(fx.enabled ? "●" : "○") { toggle() }
                cardButton("◀") { store.moveEffect(instanceId: fx.id, delta: -1) }
                cardButton("▶") { store.moveEffect(instanceId: fx.id, delta: 1) }
                cardButton("✕") { store.removeEffect(instanceId: fx.id) }
            }

            ScrollView {
                VStack(spacing: 2) {
                    ParamSlider(label: "Mix", range: 0...1, value: mixBinding) {
                        "\(Int($0 * 100))%"
                    }
                    ForEach(fx.params) { param in
                        ParamSlider(
                            label: param.label,
                            range: param.min...param.max,
                            value: paramBinding(param.id),
                            format: { param.percent ? "\(Int($0 * 100))%" : String(format: "%.2f", $0) }
                        )
                    }
                }
            }
        }
        .padding(8)
        .frame(width: 300)
        .background(Theme.panel2)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .opacity(fx.enabled ? 1 : 0.5)
    }

    private var mixBinding: Binding<Float> {
        Binding(
            get: { store.selectedEffects.first { $0.id == fx.id }?.mix ?? 0 },
            set: { v in
                store.withSelectedEffects { chain in
                    guard let i = chain.firstIndex(where: { $0.id == fx.id }) else { return }
                    chain[i].mix = v
                }
            }
        )
    }

    private func paramBinding(_ paramId: String) -> Binding<Float> {
        Binding(
            get: {
                store.selectedEffects.first { $0.id == fx.id }?
                    .params.first { $0.id == paramId }?.value ?? 0
            },
            set: { v in
                store.withSelectedEffects { chain in
                    guard let i = chain.firstIndex(where: { $0.id == fx.id }),
                          let j = chain[i].params.firstIndex(where: { $0.id == paramId })
                    else { return }
                    chain[i].params[j].value = v
                }
            }
        )
    }

    private func toggle() {
        store.withSelectedEffects { chain in
            guard let i = chain.firstIndex(where: { $0.id == fx.id }) else { return }
            chain[i].enabled.toggle()
        }
    }

    private func cardButton(_ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.system(size: 11))
                .frame(width: 26, height: 26)
                .background(Theme.panel)
                .clipShape(RoundedRectangle(cornerRadius: 4))
        }
        .buttonStyle(.plain)
    }
}
