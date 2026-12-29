import SwiftUI

struct WishlistPage: View {
    let snapshot: Snapshot?

    var body: some View {
        Group {
            if let snapshot, !snapshot.wishlist.isEmpty {
                List(snapshot.wishlist) { WantedRow(card: $0) }
            } else if snapshot != nil {
                Text("Your wishlist is empty").foregroundStyle(.secondary).multilineTextAlignment(.center)
            } else {
                NoSnapshot()
            }
        }
        .navigationTitle("Wishlist")
    }
}

private struct WantedRow: View {
    let card: Snapshot.Wanted

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(card.name).font(.headline).lineLimit(2)
            Text(card.about).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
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
            }
            .font(.footnote)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}
