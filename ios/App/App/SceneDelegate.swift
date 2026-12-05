import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    private var captureObserver: NSObjectProtocol?
    private var privacyCover: UIView?
    private var sceneIsActive = false

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = CAPBridgeViewController()
        window?.makeKeyAndVisible()

        sceneIsActive = scene.activationState == .foregroundActive
        captureObserver = NotificationCenter.default.addObserver(
            forName: UIScreen.capturedDidChangeNotification,
            object: windowScene.screen,
            queue: .main
        ) { [weak self] _ in
            self?.updatePrivacyCover()
        }
        updatePrivacyCover()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func sceneWillResignActive(_ scene: UIScene) {
        // Cover sensitive content before iOS snapshots the app switcher card.
        sceneIsActive = false
        updatePrivacyCover()
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        sceneIsActive = true
        updatePrivacyCover()
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        if let captureObserver {
            NotificationCenter.default.removeObserver(captureObserver)
            self.captureObserver = nil
        }
        privacyCover?.removeFromSuperview()
        privacyCover = nil
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    private func updatePrivacyCover() {
        guard let window else { return }

        // iOS does not provide a supported API to prevent the user taking a
        // screenshot. Recording and mirroring are detectable, so mask the
        // window while captured. Also retain the mask while the app is inactive.
        let isCaptured = window.windowScene?.screen.isCaptured ?? false
        let shouldCover = !sceneIsActive || isCaptured

        if shouldCover {
            guard privacyCover == nil else { return }
            let cover = UIView(frame: window.bounds)
            cover.backgroundColor = .black
            cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            cover.isAccessibilityElement = false
            window.addSubview(cover)
            privacyCover = cover
        } else {
            privacyCover?.removeFromSuperview()
            privacyCover = nil
        }
    }
}
