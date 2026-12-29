import SwiftUI
import WatchKit

// Life totals for two. It needs nothing from the phone, and keeps the game when the
// app is closed.
struct LifePage: View {
    @AppStorage("life.opponent") private var opponent = 20
    @AppStorage("life.you") private var you = 20
    @State private var asking = false

    // Points counted up start at 0.
    private static let starts = [20, 40, 30, 25, 0]

    var body: some View {
        VStack(spacing: 4) {
            LifeRow(name: "Opponent", color: .orange, life: $opponent)
            LifeRow(name: "You", color: .blue, life: $you)
        }
        .navigationTitle("Life")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button { asking = true } label: { Image(systemName: "arrow.counterclockwise") }
                    .accessibilityLabel(Text("New game"))
            }
        }
        .confirmationDialog("New game", isPresented: $asking) {
            ForEach(Self.starts, id: \.self) { life in
                Button(life.formatted()) {
                    opponent = life
                    you = life
                }
            }
        }
    }
}

private struct LifeRow: View {
    let name: LocalizedStringKey
    let color: Color
    @Binding var life: Int

    var body: some View {
        HStack(spacing: 0) {
            step(-1, "minus", "Minus 1")
            Text(life.formatted())
                .font(.system(size: 44, weight: .bold, design: .rounded))
                .monospacedDigit()
                .minimumScaleFactor(0.5)
                .lineLimit(1)
                .frame(maxWidth: .infinity)
                .accessibilityLabel(Text(name))
                .accessibilityValue(Text(life.formatted()))
            step(1, "plus", "Plus 1")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(color.opacity(0.3), in: RoundedRectangle(cornerRadius: 16))
        .accessibilityElement(children: .contain)
    }

    private func step(_ by: Int, _ symbol: String, _ label: LocalizedStringKey) -> some View {
        Button {
            life = min(999, max(-99, life + by))
            WKInterfaceDevice.current().play(.click)
        } label: {
            Image(systemName: symbol)
                .font(.title3.bold())
                .foregroundStyle(color)
                .frame(maxWidth: 48, maxHeight: .infinity)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .buttonRepeatBehavior(.enabled)
        .accessibilityLabel(Text(label))
    }
}
