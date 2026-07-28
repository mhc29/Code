// Barra superior: relógio, tap tempo, autopilot, master, crossfader e o
// indicador de telão — que na versão nativa conecta sozinho.

import SwiftUI

struct TransportView: View {
    @EnvironmentObject var store: EngineStore
    @EnvironmentObject var external: ExternalDisplayManager

    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 6) {
                Text("▶").foregroundStyle(Theme.accent)
                Text("ARENA VJ").font(.system(size: 12, weight: .heavy)).tracking(2)
            }

            clockPanel
            autopilotPanel
            fadersPanel

            VStack(spacing: 5) {
                externalBadge
                ConsoleButton(label: "CLEAR ALL", danger: true) { store.clearAll() }
            }
        }
        .padding(8)
        .background(Theme.panel)
    }

    private var clockPanel: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text(String(format: "%.1f", store.displayBpm))
                    .font(.system(size: 26, weight: .bold, design: .monospaced))
                Text("BPM").font(.system(size: 10)).foregroundStyle(Theme.dim)
                // Metrônomo: downbeat verde, demais em laranja.
                HStack(spacing: 4) {
                    ForEach(1...store.clock.beatsPerBar, id: \.self) { beat in
                        RoundedRectangle(cornerRadius: 2)
                            .fill(beat == store.beatInBar
                                  ? (beat == 1 ? Theme.ok : Theme.accent)
                                  : Theme.panel2)
                            .frame(width: 12, height: 6)
                    }
                }
            }
            HStack(spacing: 5) {
                ConsoleButton(label: "−") { store.setBpm(store.displayBpm - 1) }
                ConsoleButton(label: "TAP") { store.tapTempo() }
                ConsoleButton(label: "+") { store.setBpm(store.displayBpm + 1) }
                ConsoleButton(label: store.transportRunning ? "⏸" : "▶",
                              active: store.transportRunning) { store.toggleTransport() }
                ConsoleButton(label: "RESYNC") { store.resync() }
            }
        }
        .padding(8)
        .background(Theme.panel2)
        .clipShape(RoundedRectangle(cornerRadius: 6))
    }

    private var autopilotPanel: some View {
        VStack(spacing: 5) {
            ConsoleButton(label: "AUTOPILOT", active: store.composition.autopilot.enabled) {
                store.setAutopilot { $0.enabled.toggle() }
            }
            HStack(spacing: 5) {
                Picker("", selection: Binding(
                    get: { store.composition.autopilot.everyBars },
                    set: { bars in store.setAutopilot { $0.everyBars = bars } }
                )) {
                    ForEach([1, 2, 4, 8, 16, 32], id: \.self) { Text("\($0) bar").tag($0) }
                }
                Picker("", selection: Binding(
                    get: { store.composition.autopilot.mode },
                    set: { mode in store.setAutopilot { $0.mode = mode } }
                )) {
                    Text("→").tag(AutopilotMode.forward)
                    Text("←").tag(AutopilotMode.backward)
                    Text("rand").tag(AutopilotMode.random)
                }
            }
            .pickerStyle(.menu)
            .tint(Theme.text)
        }
        .padding(8)
        .background(Theme.panel2)
        .clipShape(RoundedRectangle(cornerRadius: 6))
    }

    private var fadersPanel: some View {
        VStack(spacing: 2) {
            ParamSlider(
                label: "MASTER",
                range: 0...1,
                value: Binding(
                    get: { store.composition.master },
                    set: { store.setMaster($0) }
                ),
                format: { "\(Int($0 * 100))%" }
            )
            ParamSlider(
                label: "A ◄ XF ► B",
                range: 0...1,
                value: Binding(
                    get: { store.composition.crossfade },
                    set: { store.setCrossfade($0) }
                ),
                format: { v in v < 0.02 ? "A" : v > 0.98 ? "B" : "\(Int((1 - v) * 100))/\(Int(v * 100))" }
            )
        }
        .padding(8)
        .frame(maxWidth: .infinity)
        .background(Theme.panel2)
        .clipShape(RoundedRectangle(cornerRadius: 6))
    }

    private var externalBadge: some View {
        Text(external.isConnected ? "● TELÃO LIGADO" : "○ SEM TELÃO")
            .font(.system(size: 11, weight: .bold))
            .foregroundStyle(external.isConnected ? Theme.ok : Theme.dim)
            .padding(.horizontal, 10)
            .frame(minHeight: 40)
            .background(Theme.panel2)
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .help("Espelhe a tela via AirPlay ou ligue um cabo — o telão recebe só o programa.")
    }
}
