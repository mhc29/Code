// Registro de efeitos — porta de src/engine/effects/registry.ts.
// A ordem de `params` de cada efeito É o contrato com params[] no shader.

import Foundation

struct EffectParamDef {
    let id: String
    let label: String
    let min: Float
    let max: Float
    let def: Float
    var percent: Bool = false
}

struct EffectDef: Identifiable {
    let id: String
    let label: String
    let category: String
    /// Nome da fragment function em Shaders.metal.
    let fragmentName: String
    var usesFeedback: Bool = false
    let params: [EffectParamDef]
}

enum EffectRegistry {
    private static func p(
        _ id: String, _ label: String, _ min: Float, _ max: Float, _ def: Float,
        percent: Bool = false
    ) -> EffectParamDef {
        EffectParamDef(id: id, label: label, min: min, max: max, def: def, percent: percent)
    }

    static let all: [EffectDef] = [
        EffectDef(id: "rgbshift", label: "RGB Shift", category: "distort", fragmentName: "fx_rgbshift", params: [
            p("amount", "Amount", 0, 0.2, 0.02),
            p("angle", "Angle", 0, 6.2832, 0),
            p("pulse", "Beat Pulse", 0, 1, 0, percent: true),
        ]),
        EffectDef(id: "kaleido", label: "Kaleidoscope", category: "distort", fragmentName: "fx_kaleido", params: [
            p("sides", "Sides", 2, 24, 6),
            p("rotate", "Rotate", -3.1416, 3.1416, 0),
            p("zoom", "Zoom", 0.2, 3, 1),
        ]),
        EffectDef(id: "glitch", label: "Glitch", category: "stylize", fragmentName: "fx_glitch", params: [
            p("amount", "Amount", 0, 1, 0.3, percent: true),
            p("blocks", "Blocks", 2, 64, 16),
            p("speed", "Speed", 0, 20, 6),
            p("color", "Color Tear", 0, 1, 0.5, percent: true),
        ]),
        EffectDef(id: "blur", label: "Blur", category: "stylize", fragmentName: "fx_blur", params: [
            p("radius", "Radius", 0, 24, 4),
        ]),
        EffectDef(id: "colorize", label: "Colorize", category: "color", fragmentName: "fx_colorize", params: [
            p("hue", "Hue", -1, 1, 0),
            p("saturation", "Saturation", 0, 3, 1),
            p("brightness", "Brightness", 0, 3, 1),
            p("contrast", "Contrast", 0, 3, 1),
        ]),
        EffectDef(id: "strobe", label: "Strobe", category: "time", fragmentName: "fx_strobe", params: [
            p("rate", "Rate", 0.25, 16, 4),
            p("duty", "Duty", 0.05, 0.95, 0.5, percent: true),
            p("sync", "Beat Sync", 0, 1, 1, percent: true),
        ]),
        EffectDef(id: "feedback", label: "Feedback", category: "time", fragmentName: "fx_feedback", usesFeedback: true, params: [
            p("decay", "Decay", 0, 0.99, 0.85, percent: true),
            p("zoom", "Zoom", 0.9, 1.1, 1.02),
            p("rotate", "Rotate", -0.1, 0.1, 0),
            p("hueShift", "Hue Drift", -0.1, 0.1, 0),
        ]),
        EffectDef(id: "mirror", label: "Mirror", category: "transform", fragmentName: "fx_mirror", params: [
            p("horizontal", "Horizontal", 0, 1, 1),
            p("vertical", "Vertical", 0, 1, 0),
            p("flip", "Flip Side", 0, 1, 0),
        ]),
        EffectDef(id: "pixelate", label: "Pixelate", category: "stylize", fragmentName: "fx_pixelate", params: [
            p("size", "Size", 1, 200, 32),
        ]),
        EffectDef(id: "posterize", label: "Posterize", category: "color", fragmentName: "fx_posterize", params: [
            p("levels", "Levels", 2, 32, 6),
            p("invert", "Invert", 0, 1, 0, percent: true),
        ]),
        EffectDef(id: "scanlines", label: "CRT Scanlines", category: "stylize", fragmentName: "fx_scanlines", params: [
            p("density", "Density", 50, 1200, 400),
            p("depth", "Depth", 0, 1, 0.5, percent: true),
            p("vignette", "Vignette", 0, 1, 0.4, percent: true),
            p("roll", "Roll", -4, 4, 0),
        ]),
        EffectDef(id: "transform", label: "Transform", category: "transform", fragmentName: "fx_transform", params: [
            p("zoom", "Zoom", 0.1, 4, 1),
            p("panX", "Pan X", -1, 1, 0),
            p("panY", "Pan Y", -1, 1, 0),
            p("rotate", "Rotate", -3.1416, 3.1416, 0),
            p("tile", "Tile", 0, 1, 0, percent: true),
        ]),
        EffectDef(id: "threshold", label: "Threshold", category: "color", fragmentName: "fx_threshold", params: [
            p("level", "Level", 0, 1, 0.5, percent: true),
            p("softness", "Softness", 0.001, 0.5, 0.05),
            p("tintR", "Tint R", 0, 1, 1, percent: true),
            p("tintG", "Tint G", 0, 1, 1, percent: true),
            p("tintB", "Tint B", 0, 1, 1, percent: true),
        ]),
    ]

    static let byId: [String: EffectDef] = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })

    /// Instancia um efeito com os valores padrão do registro.
    static func makeInstance(typeId: String) -> EffectInstance? {
        guard let def = byId[typeId] else { return nil }
        let params = def.params.map {
            EffectParam(id: $0.id, label: $0.label, min: $0.min, max: $0.max, value: $0.def, percent: $0.percent)
        }
        return EffectInstance(id: UUID().uuidString, type: typeId, params: params)
    }
}
