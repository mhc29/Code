// Entrada do app + a feature que motivou a versão nativa: tela externa de
// verdade. Quando o iPad espelha via AirPlay (ou liga num monitor por cabo),
// o iPadOS entrega uma cena de tela externa — e aí o telão recebe SÓ o
// programa enquanto o console continua no iPad. É o truque do Keynote,
// inacessível a apps web.

import MetalKit
import SwiftUI
import UIKit

@main
struct ArenaVJApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @StateObject private var store = EngineStore()

    var body: some Scene {
        WindowGroup {
            ConsoleView()
                .environmentObject(store)
                .environmentObject(ExternalDisplayManager.shared)
                .preferredColorScheme(.dark)
                .statusBarHidden()
                .onAppear {
                    RenderCore.shared.attach(store: store)
                    UIApplication.shared.isIdleTimerDisabled = true
                }
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        // Qualquer papel que não seja a janela principal é tela externa —
        // o nome exato do papel mudou entre versões do iPadOS, então não
        // comparamos com um valor específico. O Info.plist declara o mesmo
        // arranjo; este método é o reforço em runtime.
        if connectingSceneSession.role != .windowApplication {
            let config = UISceneConfiguration(
                name: "External", sessionRole: connectingSceneSession.role)
            config.delegateClass = ExternalSceneDelegate.self
            return config
        }
        // Cena principal fica com o SwiftUI.
        return UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
    }
}

/// Estado observável da tela externa, para a UI mostrar "TELÃO CONECTADO".
@MainActor
final class ExternalDisplayManager: ObservableObject {
    static let shared = ExternalDisplayManager()
    @Published var isConnected = false
    private init() {}
}

final class ExternalSceneDelegate: NSObject, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = ProgramOutputViewController()
        window.isHidden = false
        self.window = window
        Task { @MainActor in ExternalDisplayManager.shared.isConnected = true }
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        window = nil
        Task { @MainActor in ExternalDisplayManager.shared.isConnected = false }
    }
}

/// Só o programa, em preto, sem nenhum elemento de interface.
final class ProgramOutputViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        let metalView = RenderCore.shared.makeBlitView()
        metalView.frame = view.bounds
        metalView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(metalView)
    }

    override var prefersStatusBarHidden: Bool { true }
}
