// Relógio de BPM — porta direta de src/engine/clock.ts.
// Tudo que é rítmico (retrigger, strobe, autopilot) lê daqui.

import Foundation
import QuartzCore

final class BpmClock {
    var bpm: Double = 128 {
        didSet { bpm = Swift.min(Swift.max(bpm, Self.minBpm), Self.maxBpm) }
    }
    var beatsPerBar = 4
    var running = true

    /// Posição contínua em batidas desde o último resync.
    private(set) var beatPos: Double = 0
    /// Segundos desde a criação — base de tempo dos shaders.
    private(set) var time: Double = 0

    var onBeat: ((Int) -> Void)?
    var onBar: ((Int) -> Void)?

    private static let minBpm = 20.0
    private static let maxBpm = 300.0
    /// Taps separados por mais que isso começam uma nova medição.
    private static let tapTimeout = 2.0
    /// Acima disso, um intervalo entre frames é interrupção, não lentidão.
    private static let gapSeconds = 0.5

    private var taps: [Double] = []
    private var lastBeat = -1
    private var lastBar = -1

    /// Avança o relógio. `dt` em segundos, vindo do CADisplayLink.
    func update(dt: Double) {
        guard dt > 0 else { return }
        time += dt
        guard running else { return }

        // Sem clamp: quem toca junto com uma música não perdoa o beat grid
        // atrasar porque o dispositivo engasgou num frame.
        beatPos += dt * bpm / 60

        let beat = Int(floor(beatPos))
        guard beat != lastBeat else { return }

        // Um salto grande (app em segundo plano) avança o relógio mas não deve
        // disparar de uma vez os retriggers das batidas que passaram.
        let burst = beat - lastBeat > 1 && dt > Self.gapSeconds
        lastBeat = beat
        let bar = beat / beatsPerBar
        let barChanged = bar != lastBar
        lastBar = bar
        guard !burst else { return }

        onBeat?(beat)
        if barChanged { onBar?(bar) }
    }

    /// Envelope 1→0 dentro da batida corrente, com queda acentuada.
    var beatEnv: Double {
        let frac = beatPos - floor(beatPos)
        return pow(1 - frac, 3)
    }

    /// Batida corrente dentro do compasso, base 1.
    var beatInBar: Int { (Int(floor(beatPos)) % beatsPerBar) + 1 }

    var bar: Int { Int(floor(beatPos)) / beatsPerBar }

    /// Registra um tap e recalcula o BPM pela média dos intervalos recentes.
    func tap(now: Double = CACurrentMediaTime()) {
        if let last = taps.last, now - last > Self.tapTimeout { taps.removeAll() }
        taps.append(now)
        // Janela deslizante: acompanha uma banda que acelera sem recomeçar.
        if taps.count > 8 { taps.removeFirst() }
        guard taps.count >= 2 else {
            resync()
            return
        }
        var sum = 0.0
        for i in 1..<taps.count { sum += taps[i] - taps[i - 1] }
        let avg = sum / Double(taps.count - 1)
        let candidate = 60.0 / avg
        if candidate >= Self.minBpm && candidate <= Self.maxBpm {
            bpm = (candidate * 10).rounded() / 10
        }
        resync()
    }

    /// Recoloca o "1" na posição atual.
    func resync() {
        beatPos = 0
        lastBeat = -1
        lastBar = -1
    }
}
