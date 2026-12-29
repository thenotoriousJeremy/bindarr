import SwiftUI
import Charts

struct CollectionPage: View {
    let snapshot: Snapshot?

    var body: some View {
        Group {
            if let snapshot, snapshot.cards > 0 {
                ScrollView { Numbers(snapshot: snapshot) }
            } else if snapshot != nil {
                Text("No cards yet").foregroundStyle(.secondary)
            } else {
                NoSnapshot()
            }
        }
        .navigationTitle("Collection")
    }
}

private struct Numbers: View {
    let snapshot: Snapshot

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(snapshot.value ?? snapshot.cardsText)
                .font(.system(.title, design: .rounded, weight: .bold))
                .minimumScaleFactor(0.5)
                .lineLimit(1)
            if let change = snapshot.change {
                HStack(spacing: 4) {
                    Label((change.up ? "+" : "−") + change.text, systemImage: change.up ? "arrow.up.right" : "arrow.down.right")
                        .labelStyle(.titleAndIcon)
                        .foregroundStyle(change.up ? .green : .red)
                    Text("30 days").foregroundStyle(.secondary)
                }
                .font(.footnote)
                .minimumScaleFactor(0.7)
                .lineLimit(1)
            }
            if snapshot.value != nil {
                if snapshot.line.count > 1 { ValueLine(values: snapshot.line).frame(height: 44) }
                Text(snapshot.cardsText).font(.footnote).foregroundStyle(.secondary)
            }
            if snapshot.games.count > 1 {
                ForEach(snapshot.games) { game in
                    HStack {
                        VStack(alignment: .leading) {
                            Text(game.name)
                            Text(game.cardsText).font(.caption2).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if let value = game.value { Text(value).monospacedDigit() }
                    }
                    .font(.footnote)
                    .lineLimit(1)
                    .padding(10)
                    .background(.quaternary, in: RoundedRectangle(cornerRadius: 12))
                    .accessibilityElement(children: .combine)
                }
            }
            Text("Updated \(snapshot.at.formatted(.relative(presentation: .named)))")
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
    }
}

// The value over the 30 days the change is about, which says it in words.
private struct ValueLine: View {
    let values: [Double]

    var body: some View {
        let low = values.min() ?? 0
        let high = values.max() ?? 0
        let room = max((high - low) * 0.1, 0.01)
        Chart(Array(values.enumerated()), id: \.offset) { day, value in
            LineMark(x: .value("x", day), y: .value("y", value))
                .foregroundStyle(.blue)
                .interpolationMethod(.monotone)
        }
        .chartXAxis(.hidden)
        .chartYAxis(.hidden)
        .chartXScale(domain: 0...(values.count - 1))
        .chartYScale(domain: (low - room)...(high + room))
        .accessibilityHidden(true)
    }
}
