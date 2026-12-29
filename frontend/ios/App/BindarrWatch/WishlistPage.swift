import SwiftUI

struct WishlistPage: View {
    let snapshot: Snapshot?
    // The card that is opened, by its id.
    @State private var path: [String]

    init(snapshot: Snapshot?) {
        self.snapshot = snapshot
        let first = UserDefaults.standard.string(forKey: "page") == "card" ? snapshot?.wishlist.first : nil
        _path = State(initialValue: first.map { [$0.id] } ?? [])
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
                // The watch fetches it, so it needs a connection. Without one the words do.
                if let url = card.image.flatMap(URL.init(string:)) {
                    AsyncImage(url: url) { phase in
                        if let image = phase.image {
                            image.resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 6))
                        } else if phase.error == nil {
                            ProgressView().frame(height: 120)
                        }
                    }
                    .frame(maxHeight: 170)
                    .accessibilityHidden(true)
                }
                Text(card.name).font(.headline)
                Text(card.about).font(.footnote).foregroundStyle(.secondary)
                Prices(card: card).font(.body)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
        }
    }
}
