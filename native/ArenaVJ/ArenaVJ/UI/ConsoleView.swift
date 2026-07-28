// Layout do console: transporte, mídia + grade + preview, painel de efeitos.

import MetalKit
import SwiftUI

/// Preview do programa — o mesmo blit da tela externa, dentro do console.
struct ProgramPreview: UIViewRepresentable {
    func makeUIView(context: Context) -> MTKView {
        RenderCore.shared.makeBlitView()
    }

    func updateUIView(_ view: MTKView, context: Context) {}
}

struct ConsoleView: View {
    @EnvironmentObject var store: EngineStore
    @EnvironmentObject var external: ExternalDisplayManager

    var body: some View {
        VStack(spacing: 1) {
            TransportView()
            HStack(spacing: 1) {
                MediaBrowserView()
                    .frame(width: 250)
                ClipGridView()
                previewRail
                    .frame(width: 270)
            }
            EffectsPanelView()
        }
        .background(Theme.line)
        .foregroundStyle(Theme.text)
    }

    private var previewRail: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("PROGRAM")
                .font(.system(size: 11, weight: .bold)).tracking(1.5)
                .foregroundStyle(Theme.dim)

            ProgramPreview()
                .aspectRatio(CGFloat(Composition.outputWidth) / CGFloat(Composition.outputHeight),
                             contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: 6))
                .overlay(
                    RoundedRectangle(cornerRadius: 6)
                        .stroke(external.isConnected ? Theme.ok : Theme.line, lineWidth: 1)
                )

            if external.isConnected {
                Text("O telão está recebendo só o programa. Este preview é seu monitor.")
                    .font(.system(size: 10))
                    .foregroundStyle(Theme.ok)
            } else {
                Text("Para projetar: espelhe a tela (Central de Controle → " +
                     "Espelhamento) ou ligue um cabo USB-C→HDMI. O telão recebe " +
                     "só o programa, automaticamente — o console fica aqui.")
                    .font(.system(size: 10))
                    .foregroundStyle(Theme.dim)
            }

            Spacer()
        }
        .padding(8)
        .background(Theme.panel)
    }
}
