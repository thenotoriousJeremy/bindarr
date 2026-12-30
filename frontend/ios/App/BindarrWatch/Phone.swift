import Combine
import CryptoKit
import Foundation
import WatchConnectivity

// What the iPhone app sends: src/utils/watchLink.js writes it, amounts and counts as
// text in the phone's language and currency. Numbers are only there to draw with.
struct Snapshot: Codable {
    struct Change: Codable { let text: String; let up: Bool }
    struct Game: Codable, Identifiable { let id: String; let name: String; let cardsText: String; let value: String? }
    struct Wanted: Codable, Identifiable {
        let id: String
        let name: String
        let about: String
        let price: String?
        let max: String?
        let good: Bool
        // Not in what an older phone app sent.
        let need: Int?
        let image: String?
    }

    let version: Int
    var at: Date
    let cards: Int
    let cardsText: String
    let value: String?
    let change: Change?
    let line: [Double]
    let games: [Game]
    let wishlist: [Wanted]

    static func read(_ text: String) -> Snapshot? {
        let decoder = JSONDecoder()
        // As JavaScript writes a date, with milliseconds, which .iso8601 refuses.
        decoder.dateDecodingStrategy = .custom { decoder in
            let text = try decoder.singleValueContainer().decode(String.self)
            let format = ISO8601DateFormatter()
            format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            guard let date = format.date(from: text) else {
                throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: text))
            }
            return date
        }
        return try? decoder.decode(Snapshot.self, from: Data(text.utf8))
    }
}

// The last snapshot, kept on the watch so it is there without the phone.
final class Phone: NSObject, ObservableObject, WCSessionDelegate {
    @Published private(set) var snapshot: Snapshot?
    private static let key = "snapshot"

    override init() {
        super.init()
        #if DEBUG
        // `-sample YES`: the demo's numbers, for the simulator and the store's pictures.
        // Sample.json is made by scripts/watch-sample.mjs and left out of a release.
        if UserDefaults.standard.bool(forKey: "sample"),
           let url = Bundle.main.url(forResource: "Sample", withExtension: "json"),
           let text = try? String(contentsOf: url, encoding: .utf8) {
            snapshot = Snapshot.read(text)
            snapshot?.at = Date()
            return
        }
        #endif
        snapshot = UserDefaults.standard.string(forKey: Self.key).flatMap(Snapshot.read)
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    private func take(_ context: [String: Any]) {
        if context["cleared"] != nil {
            UserDefaults.standard.removeObject(forKey: Self.key)
            Pictures.forget()
            DispatchQueue.main.async { self.snapshot = nil }
        } else if let text = context["snapshot"] as? String, let new = Snapshot.read(text) {
            UserDefaults.standard.set(text, forKey: Self.key)
            DispatchQueue.main.async { self.snapshot = new }
        }
    }

    // Sent while this app was closed.
    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        take(session.receivedApplicationContext)
    }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        take(applicationContext)
    }
}

// Card pictures. The watch reads JPEG and PNG by itself; WebP and AVIF, which most are, it
// has the phone turn into JPEG. What it has shown stays on the watch, for without the phone.
enum Pictures {
    struct Unavailable: LocalizedError { let errorDescription: String? }

    private static let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("pictures", isDirectory: true)

    private static func file(_ url: URL) -> URL {
        let name = SHA256.hash(data: Data(url.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined()
        return folder.appendingPathComponent(name)
    }

    static func kept(_ url: URL) -> Data? { try? Data(contentsOf: file(url)) }

    static func keep(_ data: Data, for url: URL) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? data.write(to: file(url), options: .atomic)
    }

    static func forget() { try? FileManager.default.removeItem(at: folder) }

    // Also starts the iPhone app if it is closed.
    static func fromPhone(_ url: URL) async throws -> Data {
        guard WCSession.default.activationState == .activated else {
            throw Unavailable(errorDescription: "no phone yet")
        }
        return try await withCheckedThrowingContinuation { done in
            WCSession.default.sendMessageData(Data(url.absoluteString.utf8)) { data in
                // A JPEG, or why there is none.
                if data.starts(with: [0xFF, 0xD8]) {
                    done.resume(returning: data)
                } else {
                    done.resume(throwing: Unavailable(errorDescription: "phone: " + String(decoding: data, as: UTF8.self)))
                }
            } errorHandler: { done.resume(throwing: $0) }
        }
    }
}
