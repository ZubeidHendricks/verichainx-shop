import SwiftUI

// The Shop tab before the first search: a greeting and things to tap, in place of welcome slides.
struct ShopHome: View {
    // e.g. "3 free searches left"; nil until the server has answered.
    let searchesLeft: String?
    // Fills in the search box. It doesn't send, so a tap never uses up a search.
    let fill: (String) -> Void
    // Switches to another tab by its value in VeriChainXApp.
    let openTab: (String) -> Void

    var body: some View {
        VStack(spacing: 20) {
            VStack(spacing: 8) {
                Text("Hey Buddy, how can I assist you?")
                    .font(.largeTitle.weight(.bold))
                    .foregroundStyle(Theme.ink)
                    .accessibilityAddTraits(.isHeader)
                Text("Tell me what you need. I'll find it and check the seller first.")
                    .foregroundStyle(Theme.inkSoft)
                if let searchesLeft {
                    Label(searchesLeft, systemImage: "sparkles")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.brass)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Theme.brass.opacity(0.12), in: Capsule())
                        .padding(.top, 4)
                }
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)

            VStack(spacing: 12) {
                HStack(alignment: .top, spacing: 12) {
                    tile("magnifyingglass", Theme.brass, "Find the right thing", "Best air fryer for a small kitchen")
                    tile("square.on.square", Theme.pass, "Compare", "Budget vs premium running shoes")
                }
                .fixedSize(horizontal: false, vertical: true)
                row("gift", Theme.fail, "Find a gift", "A gift under $50 for a coffee lover") { fill("A gift under $50 for a coffee lover") }
                row("checkmark.shield", Theme.pass, "Is this a scam?", "Check a message before you pay") { openTab("check") }
                row("person.2", Theme.brass, "Shop with friends", "Share a live cart and split the bill") { openTab("together") }
            }
        }
        .padding(.top, 8)
    }

    private func tile(_ icon: String, _ color: Color, _ label: String, _ ask: String) -> some View {
        Button { fill(ask) } label: {
            VStack(alignment: .leading, spacing: 6) {
                badge(icon, color).padding(.bottom, 6)
                words(label, ask)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .modifier(HomeCard())
        }
        .buttonStyle(.plain)
    }

    private func row(_ icon: String, _ color: Color, _ label: String, _ text: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 14) {
                badge(icon, color)
                VStack(alignment: .leading, spacing: 2) { words(label, text) }
                Spacer(minLength: 0)
            }
            .modifier(HomeCard())
        }
        .buttonStyle(.plain)
    }

    private func badge(_ icon: String, _ color: Color) -> some View {
        Image(systemName: icon)
            .font(.title3.weight(.semibold))
            .foregroundStyle(color)
            .frame(width: 48, height: 48)
            .background(color.opacity(0.14), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .accessibilityHidden(true)
    }

    @ViewBuilder private func words(_ label: String, _ text: String) -> some View {
        Text(label).font(.footnote).foregroundStyle(Theme.inkSoft)
        Text(text).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).multilineTextAlignment(.leading)
    }
}

private struct HomeCard: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(14)
            .background(Theme.sheet, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Theme.rule))
            .contentShape(Rectangle())
    }
}
