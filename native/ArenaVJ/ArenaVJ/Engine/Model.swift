// Modelo da composição — porta direta de src/engine/types.ts do app web.
// Mesma semântica, mesmos nomes; a paridade entre as duas versões é deliberada.

import Foundation

/// Modos de mesclagem. A ordem É o contrato com o shader de composição.
enum BlendMode: String, Codable, CaseIterable, Identifiable {
    case normal, add, screen, multiply, overlay, lighten, darken
    case difference, exclusion, softlight, hardlight, subtract

    var id: String { rawValue }

    /// Índice passado ao fragment de composição.
    var shaderIndex: Int32 { Int32(Self.allCases.firstIndex(of: self) ?? 0) }
}

enum FitMode: String, Codable, CaseIterable, Identifiable {
    case cover, contain, stretch, native
    var id: String { rawValue }
}

enum CrossfadeGroup: String, Codable, CaseIterable, Identifiable {
    case a = "A"
    case b = "B"
    case master
    var id: String { rawValue }
}

enum PlayMode: String, Codable, CaseIterable, Identifiable {
    case loop, once
    var id: String { rawValue }
}

enum SyncMode: String, Codable, CaseIterable, Identifiable {
    /// Roda livre na velocidade nativa.
    case free
    /// Reinicia no início de cada compasso.
    case bar
    /// Reinicia a cada batida.
    case beat
    /// Ajusta a velocidade para caber em `syncBars` compassos.
    case stretch

    var id: String { rawValue }

    var label: String {
        switch self {
        case .free: return "Livre"
        case .bar: return "Por compasso"
        case .beat: return "Por batida"
        case .stretch: return "Estica p/ compassos"
        }
    }
}

/// Um parâmetro de efeito com faixa e valor corrente.
struct EffectParam: Codable, Identifiable, Equatable {
    var id: String
    var label: String
    var min: Float
    var max: Float
    var value: Float
    var percent: Bool = false
}

/// Instância de um efeito na cadeia de um clipe ou camada.
struct EffectInstance: Codable, Identifiable, Equatable {
    var id: String
    /// Id do tipo registrado em EffectRegistry.
    var type: String
    var enabled: Bool = true
    /// Mistura seco/molhado, 0..1.
    var mix: Float = 1
    var params: [EffectParam]
}

struct Clip: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    /// Id do item na biblioteca de mídia.
    var mediaId: String
    var playMode: PlayMode = .loop
    var syncMode: SyncMode = .free
    /// Duração alvo em compassos quando `syncMode == .stretch`.
    var syncBars: Int = 4
    /// Velocidade base, multiplicada pelo sync.
    var speed: Float = 1
    var fit: FitMode = .cover
    var scale: Float = 1
    var offsetX: Float = 0
    var offsetY: Float = 0
    var rotation: Float = 0
    var opacity: Float = 1
    var effects: [EffectInstance] = []
}

struct Layer: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    /// `nil` = nada tocando nesta camada.
    var activeClipId: String?
    var opacity: Float = 1
    var blendMode: BlendMode = .add
    var bypassed: Bool = false
    var solo: Bool = false
    var group: CrossfadeGroup = .a
    /// Slots da camada — comprimento igual ao número de colunas.
    var clips: [Clip?]
    var effects: [EffectInstance] = []

    func clip(id: String?) -> Clip? {
        guard let id else { return nil }
        return clips.compactMap { $0 }.first { $0.id == id }
    }

    var activeClip: Clip? { clip(id: activeClipId) }
}

struct Column: Codable, Identifiable, Equatable {
    var id: String
    var name: String
}

struct MediaItem: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var duration: Double
    var width: Int
    var height: Int
    /// Nomes relativos ao diretório Media/ em Documents.
    var fileName: String
    var thumbFileName: String?
}

enum AutopilotMode: String, Codable, CaseIterable, Identifiable {
    case forward, backward, random
    var id: String { rawValue }
}

struct AutopilotState: Codable, Equatable {
    var enabled: Bool = false
    var everyBars: Int = 4
    var mode: AutopilotMode = .forward
    var skipEmpty: Bool = true
}

struct Composition: Codable, Equatable {
    var layers: [Layer]
    var columns: [Column]
    /// Master fader global, 0..1.
    var master: Float = 1
    /// 0 = só grupo A, 1 = só grupo B.
    var crossfade: Float = 0
    var bpm: Double = 128
    var autopilot = AutopilotState()
    var activeColumn: Int? = nil

    static let outputWidth = 1280
    static let outputHeight = 720

    /// Composição padrão: 4 camadas × 8 colunas, grupos alternados como no web.
    static func makeDefault() -> Composition {
        let columnCount = 8
        var layers: [Layer] = []
        for i in stride(from: 4, through: 1, by: -1) {
            let group: CrossfadeGroup = i == 4 ? .a : (i % 2 == 0 ? .b : .a)
            layers.append(Layer(
                id: UUID().uuidString,
                name: "Layer \(i)",
                blendMode: i == 1 ? .normal : .add,
                group: group,
                clips: Array(repeating: nil, count: columnCount)
            ))
        }
        let columns = (1...columnCount).map { Column(id: UUID().uuidString, name: "\($0)") }
        return Composition(layers: layers, columns: columns)
    }
}

/// Seleção corrente da UI — o que o painel de efeitos edita.
enum Selection: Equatable {
    case none
    case clip(layerId: String, clipId: String)
    case layer(layerId: String)
}
