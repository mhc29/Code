// Tema escuro de console — mesmo vocabulário visual do app web.

import SwiftUI

enum Theme {
    static let bg = Color(red: 0.075, green: 0.075, blue: 0.075)
    static let panel = Color(red: 0.118, green: 0.118, blue: 0.118)
    static let panel2 = Color(red: 0.149, green: 0.149, blue: 0.149)
    static let line = Color(red: 0.22, green: 0.22, blue: 0.22)
    static let text = Color(red: 0.91, green: 0.91, blue: 0.91)
    static let dim = Color(red: 0.6, green: 0.6, blue: 0.6)
    static let accent = Color(red: 1.0, green: 0.584, blue: 0.0)
    static let ok = Color(red: 0.19, green: 0.82, blue: 0.35)
    static let danger = Color(red: 1.0, green: 0.23, blue: 0.19)
    static let select = Color(red: 0.18, green: 0.53, blue: 1.0)
}

/// Botão compacto de console, com estado ativo em laranja.
struct ConsoleButton: View {
    let label: String
    var active = false
    var danger = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(label)
                .font(.system(size: 12, weight: .bold))
                .tracking(0.5)
                .lineLimit(1)
                .padding(.horizontal, 12)
                .frame(minHeight: 40)
                .background(active ? Theme.accent : Theme.panel2)
                .foregroundStyle(active ? .black : (danger ? Theme.danger : Theme.text))
                .clipShape(RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).stroke(Theme.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }
}

/// Linha rótulo + slider + leitura, o par mais repetido nos painéis.
struct ParamSlider: View {
    let label: String
    let range: ClosedRange<Float>
    @Binding var value: Float
    var format: (Float) -> String = { String(format: "%.2f", $0) }

    var body: some View {
        HStack(spacing: 8) {
            Text(label)
                .font(.system(size: 11))
                .foregroundStyle(Theme.dim)
                .frame(width: 86, alignment: .leading)
            Slider(value: Binding(
                get: { Double(value) },
                set: { value = Float($0) }
            ), in: Double(range.lowerBound)...Double(range.upperBound))
            .tint(Theme.accent)
            Text(format(value))
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(Theme.dim)
                .frame(width: 52, alignment: .trailing)
        }
    }
}
