import Capacitor
import UIKit
import WatchConnectivity

// Hands the Apple Watch app (BindarrWatch) what it shows. The JavaScript half,
// src/utils/watchLink.js, makes the snapshot; the watch reads it in Phone.swift.
//
//   status()             -> { installed }   a paired watch has the app
//   send({ snapshot })   -> {}              JSON text, replaces the last one
//   clear()              -> {}              logged out
//   "watchChange"                          a watch was paired or got the app, or the opposite
//
// It goes as the application context: iOS keeps only the newest and delivers it when
// the watch is next in reach, so nothing here waits for the watch. The other way, the
// watch asks WatchSession for card pictures.
@objc(WatchLink)
public class WatchLink: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WatchLink"
    public let jsName = "WatchLink"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    override public func load() {
        WatchSession.shared.changed = { [weak self] in self?.notifyListeners("watchChange", data: [:]) }
    }

    private var installed: Bool {
        WCSession.isSupported() && WCSession.default.activationState == .activated
            && WCSession.default.isPaired && WCSession.default.isWatchAppInstalled
    }

    @objc func status(_ call: CAPPluginCall) {
        WatchSession.shared.whenReady { call.resolve(["installed": self.installed]) }
    }

    @objc func send(_ call: CAPPluginCall) {
        guard let snapshot = call.getString("snapshot") else {
            call.reject("snapshot is required")
            return
        }
        update(["snapshot": snapshot], for: call)
    }

    // An empty context would not be told apart from none having been sent yet.
    @objc func clear(_ call: CAPPluginCall) {
        update(["cleared": true], for: call)
    }

    private func update(_ context: [String: Any], for call: CAPPluginCall) {
        WatchSession.shared.whenReady {
            guard self.installed else { return call.resolve() }
            do {
                try WCSession.default.updateApplicationContext(context)
                call.resolve()
            } catch {
                call.reject("The watch did not take it: \(error.localizedDescription)")
            }
        }
    }
}

// The connection to the watch. The app starts it, not the plugin: a watch that asks for a
// picture starts the app in the background, where no page is loaded.
final class WatchSession: NSObject, WCSessionDelegate {
    static let shared = WatchSession()
    // Main thread only, both.
    var changed: () -> Void = {}
    // What was asked for before the session was ready.
    private var waiting: [() -> Void] = []

    func start() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    func whenReady(_ work: @escaping () -> Void) {
        DispatchQueue.main.async {
            if !WCSession.isSupported() || WCSession.default.activationState == .activated {
                work()
            } else {
                self.waiting.append(work)
            }
        }
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async {
            let ready = self.waiting
            self.waiting = []
            ready.forEach { $0() }
        }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    func sessionWatchStateDidChange(_ session: WCSession) {
        DispatchQueue.main.async { self.changed() }
    }

    // Another watch was put on.
    func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }

    // The watch sends a picture's address and gets a JPEG back, or the reason as text. It cannot read
    // WebP and AVIF, which is what most card pictures are.
    func session(_ session: WCSession, didReceiveMessageData messageData: Data, replyHandler: @escaping (Data) -> Void) {
        guard let url = URL(string: String(decoding: messageData, as: UTF8.self)), url.scheme == "https" else {
            return replyHandler(Data("not an address".utf8))
        }
        // In the background iOS would otherwise stop the app before the picture is here.
        DispatchQueue.main.async {
            let background = UIApplication.shared.beginBackgroundTask(withName: "picture for the watch")
            URLSession.shared.dataTask(with: URLRequest(url: url, timeoutInterval: 20)) { data, answer, error in
                if let jpeg = data.flatMap(Self.jpeg) {
                    replyHandler(jpeg)
                } else {
                    let status = (answer as? HTTPURLResponse)?.statusCode ?? 0
                    replyHandler(Data((error?.localizedDescription ?? "status \(status), \(data?.count ?? 0) bytes, not readable").utf8))
                }
                DispatchQueue.main.async { UIApplication.shared.endBackgroundTask(background) }
            }.resume()
        }
    }

    // As high as a watch shows it, and small enough for one message (64 KB).
    private static func jpeg(_ data: Data) -> Data? {
        guard let image = UIImage(data: data), image.size.height > 0 else { return nil }
        let scale = min(1, 400 / image.size.height)
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        // Black behind a card's round corners, as on the watch.
        format.opaque = true
        let small = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        for quality in [0.8, 0.6, 0.4, 0.2] {
            if let jpeg = small.jpegData(compressionQuality: quality), jpeg.count < 60_000 { return jpeg }
        }
        return nil
    }
}
