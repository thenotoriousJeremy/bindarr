import OSLog
import SwiftUI
import UIKit

struct WishlistPage: View {
    let snapshot: Snapshot?
    // The card that is opened, by its id.
    @State private var path: [String]

    init(snapshot: Snapshot?) {
        self.snapshot = snapshot
        // `-page card -card 1` opens the second one, for ios.yml.
        let asked = UserDefaults.standard
        let cards = asked.string(forKey: "page") == "card" ? snapshot?.wishlist.dropFirst(asked.integer(forKey: "card")) : nil
        _path = State(initialValue: cards?.first.map { [$0.id] } ?? [])
    }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if let snapshot, !snapshot.wishlist.isEmpty {
                    List(snapshot.wishlist) { card in
                        NavigationLink(value: card.id) { WantedRow(card: card) }
                    }
                } else if snapshot != nil {
                    Text("Your wishlist is empty").foregroundStyle(.secondary).multilineTextAlignment(.center)
                } else {
                    NoSnapshot()
                }
            }
            .navigationTitle("Wishlist")
            .navigationDestination(for: String.self) { id in
                // Gone from the wishlist while it was open: nothing to show.
                if let card = snapshot?.wishlist.first(where: { $0.id == id }) { WantedPage(card: card) }
            }
        }
    }
}

private struct WantedRow: View {
    let card: Snapshot.Wanted

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(card.name).font(.headline).lineLimit(2)
            Text(card.about).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            Prices(card: card)
                .font(.footnote)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

private struct Prices: View {
    let card: Snapshot.Wanted

    var body: some View {
        HStack(spacing: 6) {
            if let price = card.price {
                // At or under the max price.
                if card.good {
                    Label(price, systemImage: "checkmark.circle.fill").labelStyle(.titleAndIcon).foregroundStyle(.green)
                } else {
                    Text(price)
                }
            }
            if let max = card.max { Text("Max \(max)").foregroundStyle(.secondary) }
            if let need = card.need, need > 1 { Text(verbatim: "×\(need)").foregroundStyle(.secondary) }
        }
    }
}

// One card, to hold beside the one on the table: its picture, and all of what the row cuts.
private struct WantedPage: View {
    let card: Snapshot.Wanted

    var body: some View {
        ScrollView {
            VStack(spacing: 6) {
                Text(card.name).font(.headline)
                Text(card.about).font(.footnote).foregroundStyle(.secondary)
                Prices(card: card).font(.body)
                // Last, so the price is there at once and nothing moves when it comes.
                if let url = card.image.flatMap(URL.init(string:)) { CardPicture(url: url) }
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
        }
    }
}

// Needs the phone or a connection the first time. Without one the words do.
private struct CardPicture: View {
    let url: URL
    @State private var picture: UIImage?
    @State private var failed = false

    private static let log = Logger(subsystem: "com.bindarr.app.watchkitapp", category: "picture")

    var body: some View {
        Group {
            if let picture {
                Image(uiImage: picture).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 6))
            } else if !failed {
                ProgressView().frame(height: 120)
            }
        }
        .frame(maxHeight: 170)
        .accessibilityHidden(true)
        .task(id: url) { await load() }
    }

    private func load() async {
        picture = nil
        failed = false
        if let image = Pictures.kept(url).flatMap(UIImage.init(data:)) {
            picture = image
            return
        }
        for wait in [1, 3, 0] {
            do {
                let data = try await fetch()
                if let image = UIImage(data: data) {
                    Pictures.keep(data, for: url)
                    picture = image
                    return
                }
                Self.log.error("Not a picture: \(url, privacy: .public) \(data.count) bytes")
            } catch {
                Self.log.error("Not fetched: \(url, privacy: .public) \(error.localizedDescription, privacy: .public)")
            }
            // The page was left.
            if Task.isCancelled { return }
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        }
        if !Task.isCancelled { failed = true }
    }

    private func fetch() async throws -> Data {
        if !["webp", "avif"].contains(url.pathExtension.lowercased()),
           let (data, _) = try? await URLSession.shared.data(from: url), UIImage(data: data) != nil {
            return data
        }
        return try await Pictures.fromPhone(url)
    }
}
