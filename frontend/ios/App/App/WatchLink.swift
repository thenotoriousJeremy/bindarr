import Foundation
import Capacitor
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
// the watch is next in reach, so nothing here waits for the watch.
@objc(WatchLink)
public class WatchLink: CAPPlugin, CAPBridgedPlugin, WCSessionDelegate {
    public let identifier = "WatchLink"
    public let jsName = "WatchLink"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    // What was asked for before the session was ready. Main thread only.
    private var waiting: [() -> Void] = []

    override public func load() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    private func whenReady(_ work: @escaping () -> Void) {
        DispatchQueue.main.async {
            if !WCSession.isSupported() || WCSession.default.activationState == .activated {
                work()
            } else {
                self.waiting.append(work)
            }
        }
    }

    private var installed: Bool {
        WCSession.isSupported() && WCSession.default.activationState == .activated
            && WCSession.default.isPaired && WCSession.default.isWatchAppInstalled
    }

    @objc func status(_ call: CAPPluginCall) {
        whenReady { call.resolve(["installed": self.installed]) }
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
        whenReady {
            guard self.installed else { return call.resolve() }
            do {
                try WCSession.default.updateApplicationContext(context)
                call.resolve()
            } catch {
                call.reject("The watch did not take it: \(error.localizedDescription)")
            }
        }
    }

    public func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async {
            let ready = self.waiting
            self.waiting = []
            ready.forEach { $0() }
        }
    }

    public func sessionDidBecomeInactive(_ session: WCSession) {}

    public func sessionWatchStateDidChange(_ session: WCSession) {
        notifyListeners("watchChange", data: [:])
    }

    // Another watch was put on.
    public func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }
}
