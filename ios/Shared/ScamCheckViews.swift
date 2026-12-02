import SwiftUI

// The scam check's result, shared by the app and the Share extension.
struct ChatCheckResultView: View {
    let result: ChatCheck

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Card {
                Label(result.label.title, systemImage: result.label.symbol)
                    .font(.title2.weight(.bold))
                    .foregroundStyle(result.label.color)
                Text(result.summary)
                    .foregroundStyle(Theme.ink)
                if result.fallbackUsed {
                    Text("The screenshots couldn't be read, so only the pasted text was checked.")
                        .font(.footnote)
                        .foregroundStyle(Theme.inkSoft)
                }
            }
            .overlay(alignment: .top) {
                result.label.color.frame(height: 4)
            }
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .accessibilityElement(children: .combine)

            if !result.signals.isEmpty {
                Text("What we found")
                    .font(.headline)
                ForEach(result.signals) { SignalCard(signal: $0) }
            }

            Card {
                Text("Safe habits for every Marketplace deal")
                    .font(.subheadline.weight(.semibold))
                ForEach(result.safeHabits, id: \.self) { habit in
                    Label(habit, systemImage: "checkmark")
                        .font(.footnote)
                        .foregroundStyle(Theme.inkSoft)
                }
            }

            if let read = result.read {
                DisclosureGroup("What we read from the screenshots") {
                    VStack(alignment: .leading, spacing: 4) {
                        if let item = read.item { Text("Item: \(item)") }
                        if let price = read.price { Text("Price: \(price)") }
                        if let joined = read.joined { Text("Profile: \(joined)") }
                        if let ratings = read.ratings { Text("Ratings: \(ratings)") }
                        if !read.transcript.isEmpty {
                            Text(read.transcript)
                                .font(.caption.monospaced())
                                .padding(.top, 6)
                        }
                    }
                    .font(.footnote)
                    .foregroundStyle(Theme.inkSoft)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 8)
                }
                .font(.subheadline.weight(.semibold))
                .tint(Theme.ink)
            }

            Text("This checks the conversation for common scam patterns. It doesn't say whether a person is honest. If you think you've been scammed, report the listing to Facebook and contact your bank.")
                .font(.caption)
                .foregroundStyle(Theme.muted)
        }
    }
}

struct SignalCard: View {
    let signal: ChatSignal

    var body: some View {
        Card {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(signal.severity.title.uppercased())
                    .font(.caption2.weight(.bold))
                    .tracking(1)
                    .foregroundStyle(signal.severity.color)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(signal.severity.color.opacity(0.12), in: Capsule())
                Text(signal.title)
                    .font(.subheadline.weight(.semibold))
            }
            Text(signal.evidence)
                .font(.footnote.italic())
                .foregroundStyle(Theme.inkSoft)
                .padding(.leading, 10)
                .overlay(alignment: .leading) { Rectangle().fill(Theme.rule).frame(width: 2) }
            Text(signal.why)
                .font(.footnote)
            Text("\(Text("What to do:").bold()) \(signal.advice)")
                .font(.footnote)
        }
    }
}

@MainActor
@Observable
final class ChatCheckModel {
    var text = ""
    var screenshots: [UIImage] = []
    var busy = false
    var error: String?
    var result: ChatCheck?

    var ready: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !screenshots.isEmpty }

    func run() async {
        guard ready, !busy else { return }
        busy = true
        error = nil
        result = nil
        defer { busy = false }
        do {
            result = try await API.checkChat(text: text, screenshots: screenshots)
        } catch {
            self.error = error.localizedDescription
        }
    }
}
