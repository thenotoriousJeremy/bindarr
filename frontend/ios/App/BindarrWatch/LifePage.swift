import SwiftUI
import WatchKit

// Life totals for two to four. It needs nothing from the phone, and keeps the game when
// the app is closed.
struct LifePage: View {
    @AppStorage("life.players") private var players = 2
    @AppStorage("life.you") private var you = 20
    @AppStorage("life.opponent") private var opponent = 20
    @AppStorage("life.third") private var third = 20
    @AppStorage("life.fourth") private var fourth = 20
    @State private var asking = false

    var body: some View {
        // The others across the table, you nearest to yourself.
        VStack(spacing: 4) {
            HStack(spacing: 4) {
                LifeBox(name: "Opponent", number: players > 2 ? 1 : nil, narrow: players > 2, color: .orange, life: $opponent)
                if players > 2 { LifeBox(name: "Opponent", number: 2, narrow: true, color: .green, life: $third) }
            }
            HStack(spacing: 4) {
                if players > 3 { LifeBox(name: "Opponent", number: 3, narrow: true, color: .purple, life: $fourth) }
                LifeBox(name: "You", number: nil, narrow: players > 3, color: .blue, life: $you)
            }
        }
        .navigationTitle("Life")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button { asking = true } label: { Image(systemName: "arrow.counterclockwise") }
                    .accessibilityLabel(Text("New game"))
            }
        }
        .sheet(isPresented: $asking) {
            NewGame(players: players) { count, life in
                players = count
                you = life
                opponent = life
                third = life
                fourth = life
                asking = false
            }
        }
    }
}

// How many play, and the total that starts the game.
private struct NewGame: View {
    @State var players: Int
    let start: (Int, Int) -> Void

    // Points counted up start at 0.
    private static let starts = [20, 40, 30, 25, 0]

    var body: some View {
        List {
            Section {
                HStack(spacing: 4) {
                    ForEach(2...4, id: \.self) { count in
                        Button { players = count } label: {
                            Text(count.formatted())
                                .font(.headline)
                                .frame(maxWidth: .infinity, minHeight: 40)
                                .background(count == players ? Color.blue : Color.gray.opacity(0.3), in: RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(count == players ? .isSelected : [])
                    }
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            } header: { Text("Players") }
            Section {
                ForEach(Self.starts, id: \.self) { life in
                    Button(life.formatted()) { start(players, life) }
                }
            } header: { Text("New game") }
        }
    }
}

// One player: the left half takes one off, the right half adds one. What the last presses
// came to stands by the total for a moment.
// In a narrow box the signs are under the total: beside it, 12 reads as −12.
private struct LifeBox: View {
    let name: LocalizedStringKey
    let number: Int?
    let narrow: Bool
    let color: Color
    @Binding var life: Int
    @State private var change = 0
    @State private var forgetting: Task<Void, Never>?

    var body: some View {
        ZStack {
            HStack(spacing: 0) {
                step(-1, "minus", "Minus 1", narrow ? .bottomLeading : .leading)
                step(1, "plus", "Plus 1", narrow ? .bottomTrailing : .trailing)
            }
            Text(life.formatted())
                .font(.system(size: narrow ? 40 : 44, weight: .bold, design: .rounded))
                .monospacedDigit()
                .minimumScaleFactor(0.5)
                .lineLimit(1)
                .padding(.horizontal, narrow ? 6 : 28)
                .padding(.bottom, narrow ? 18 : 0)
                .allowsHitTesting(false)
                .accessibilityLabel(label)
                .accessibilityValue(Text(life.formatted()))
        }
        .overlay(alignment: narrow ? .bottom : .top) {
            if change != 0 {
                Text(verbatim: (change > 0 ? "+" : "−") + abs(change).formatted())
                    .font(.caption2.bold())
                    .foregroundStyle(color)
                    .padding(narrow ? .bottom : .top, narrow ? 6 : 2)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(color.opacity(0.3), in: RoundedRectangle(cornerRadius: 16))
        .accessibilityElement(children: .contain)
    }

    private var label: Text {
        guard let number else { return Text(name) }
        return Text(name) + Text(verbatim: " \(number)")
    }

    private func step(_ by: Int, _ symbol: String, _ label: LocalizedStringKey, _ side: Alignment) -> some View {
        Button {
            let next = min(999, max(-99, life + by))
            change += next - life
            life = next
            WKInterfaceDevice.current().play(.click)
            forgetting?.cancel()
            forgetting = Task { @MainActor in
                try? await Task.sleep(for: .seconds(2))
                if !Task.isCancelled { change = 0 }
            }
        } label: {
            Image(systemName: symbol)
                .font(narrow ? .body.bold() : .title3.bold())
                .foregroundStyle(color)
                .padding(.horizontal, narrow ? 12 : 8)
                // As high as a plus: a minus alone would sit lower.
                .frame(height: narrow ? 26 : nil)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: side)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .buttonRepeatBehavior(.enabled)
        .accessibilityLabel(Text(label))
    }
}
