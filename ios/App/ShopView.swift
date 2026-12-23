import SwiftUI

@MainActor
@Observable
final class ShopModel {
    var input = ""
    var busy = false
    var error: String?
    var result: ShopResult?
    // The shopper's message while the agent is answering, so it shows straight away.
    var pending: String?

    var turns: [Turn] {
        var t = result?.conversation ?? []
        if let pending { t.append(Turn(role: "shopper", text: pending)) }
        return t
    }

    func send(_ message: String? = nil) async {
        let text = (message ?? input).trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.count >= 2, !busy else { return }
        busy = true
        error = nil
        pending = text
        input = ""
        defer {
            busy = false
            pending = nil
        }
        do {
            result = try await API.shop(message: text, sessionID: result?.run_id)
        } catch {
            self.error = error.localizedDescription
            input = text
        }
    }

    func reset() {
        result = nil
        error = nil
        input = ""
    }
}

struct ShopView: View {
    @Environment(Subscription.self) private var subscription
    @State private var model = ShopModel()
    @State private var selected: ShopItem?
    @FocusState private var typing: Bool

    private let examples = ["Handmade leather wallet", "Kente scarf under $80", "Running shoes, size 10"]

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        if model.turns.isEmpty { intro }
                        ForEach(Array(model.turns.enumerated()), id: \.offset) { i, turn in
                            Bubble(turn: turn).id("turn-\(i)")
                        }
                        if model.busy {
                            HStack(spacing: 8) {
                                ProgressView()
                                Text("Searching and checking sellers…").foregroundStyle(Theme.inkSoft)
                            }
                            .font(.subheadline)
                        }
                        if let q = model.result?.question, !model.busy {
                            FlowChips(options: q.options) { option in Task { await model.send(option) } }
                        }
                        if let items = model.result?.items, !items.isEmpty, !model.busy {
                            results(items).id("results")
                        }
                        if let error = model.error {
                            Text(error).font(.footnote).foregroundStyle(Theme.fail)
                        }
                        Color.clear.frame(height: 1).id("bottom")
                    }
                    .padding()
                }
                .onChange(of: model.turns.count) { withAnimation { proxy.scrollTo("bottom") } }
                // When results arrive, show the agent's answer and the first results, not the end of the grid.
                .onChange(of: model.result?.items.count) {
                    guard model.result?.items.isEmpty == false else { return }
                    withAnimation { proxy.scrollTo("results", anchor: .bottom) }
                    Task {
                        try? await Task.sleep(for: .milliseconds(350))
                        withAnimation { proxy.scrollTo("turn-\(model.turns.count - 1)", anchor: .top) }
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.vellum)
            .navigationTitle("Shop")
            .safeAreaInset(edge: .top, spacing: 0) {
                if model.result != nil {
                    Label("Powered by VeriChainX", systemImage: "checkmark.seal.fill")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Theme.brass)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 4)
                }
            }
            .toolbar {
                if subscription.state != .subscribed {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Get Plus", systemImage: "sparkles") { NotificationCenter.default.post(name: .hbShowPlus, object: nil) }
                    }
                }
                if model.result != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("New search", systemImage: "square.and.pencil") { model.reset() }
                    }
                }
            }
            .safeAreaInset(edge: .bottom) { composer }
            .sheet(item: $selected) { ItemDetailView(item: $0) }
        }
        #if DEBUG
        // `-autoShop "<request>"` sends a request on launch and `-autoOpenItem YES` opens the first result,
        // for App Store screenshots and the preview video.
        .task {
            guard model.result == nil, let ask = UserDefaults.standard.string(forKey: "autoShop") else { return }
            try? await Task.sleep(for: .seconds(UserDefaults.standard.double(forKey: "autoShopDelay")))
            for ch in ask {
                model.input.append(ch)
                try? await Task.sleep(for: .milliseconds(45))
            }
            print("DEMO sent \(Date().timeIntervalSince1970)")
            await model.send()
            print("DEMO results \(Date().timeIntervalSince1970)")
            if UserDefaults.standard.bool(forKey: "autoOpenItem"), let first = model.result?.items.first {
                try? await Task.sleep(for: .seconds(2.5))
                selected = first
            }
        }
        #endif
    }

    private var intro: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("VERICHAINX AGENTIC SHOPPING", systemImage: "checkmark.seal.fill")
                .font(.caption.weight(.bold))
                .tracking(1.2)
                .foregroundStyle(Theme.brass)
            Text("Tell the agent what you want.")
                .font(.largeTitle.weight(.bold))
            Text("It asks what it needs, then searches verified makers and real stores. Every result is checked for authenticity, the seller and delivery before you see it.")
                .foregroundStyle(Theme.inkSoft)
            FlowChips(options: examples) { example in Task { await model.send(example) } }
                .padding(.top, 4)
        }
    }

    private func results(_ items: [ShopItem]) -> some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 16) {
            ForEach(items) { item in
                Button { selected = item } label: { ItemTile(item: item) }
                    .buttonStyle(.plain)
            }
        }
    }

    private var composer: some View {
        HStack(spacing: 10) {
            TextField(model.result?.question == nil ? "What are you looking for?" : "Answer the agent…", text: $model.input, axis: .vertical)
                .lineLimit(1...4)
                .focused($typing)
                .submitLabel(.send)
                .onSubmit { Task { await model.send() } }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(Theme.sheet, in: RoundedRectangle(cornerRadius: 22))
                .overlay(RoundedRectangle(cornerRadius: 22).stroke(Theme.rule))
            Button {
                typing = false
                Task { await model.send() }
            } label: {
                Image(systemName: "arrow.up.circle.fill").font(.system(size: 34))
            }
            .tint(Theme.ink)
            .disabled(model.busy || model.input.trimmingCharacters(in: .whitespaces).count < 2)
            .accessibilityLabel("Send")
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(.bar)
    }
}

private struct Bubble: View {
    let turn: Turn
    private var mine: Bool { turn.role == "shopper" }

    var body: some View {
        HStack {
            if mine { Spacer(minLength: 48) }
            Text(turn.text)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .foregroundStyle(mine ? Theme.sheet : Theme.ink)
                .background(mine ? Theme.ink : Theme.sheet, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            if !mine { Spacer(minLength: 48) }
        }
    }
}

private struct FlowChips: View {
    let options: [String]
    let tap: (String) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(options, id: \.self) { option in
                    Button(option) { tap(option) }
                        .font(.subheadline)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(Theme.sheet, in: Capsule())
                        .overlay(Capsule().stroke(Theme.rule))
                        .foregroundStyle(Theme.ink)
                }
            }
        }
    }
}

struct ScoreSeal: View {
    let score: Int
    let color: Color
    var size: CGFloat = 44

    var body: some View {
        ZStack {
            Circle().fill(Theme.sheet)
            Circle().stroke(Theme.rule, lineWidth: 3).padding(4)
            Circle()
                .trim(from: 0, to: CGFloat(score) / 100)
                .stroke(color, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .padding(4)
            Text("\(score)").font(.system(size: size * 0.38, weight: .bold, design: .rounded)).monospacedDigit()
        }
        .frame(width: size, height: size)
        .accessibilityLabel("Score \(score) of 100")
    }
}

private struct ItemTile: View {
    let item: ShopItem

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Color.clear
                .aspectRatio(4 / 5, contentMode: .fit)
                .overlay {
                    AsyncImage(url: item.photo) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Theme.rule
                    }
                    .saturation(item.recommendation == .avoid ? 0.15 : 1)
                }
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(alignment: .topTrailing) {
                    ScoreSeal(score: item.scorecard.overall, color: item.recommendation.color).padding(8)
                }
                .overlay(alignment: .topLeading) {
                    if item.source == .maker {
                        Text("NFT")
                            .font(.caption2.weight(.bold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 3)
                            .background(Theme.brass, in: Capsule())
                            .foregroundStyle(.white)
                            .padding(8)
                    }
                }
            Text(item.recommendation.title.uppercased())
                .font(.caption2.weight(.bold))
                .tracking(1)
                .foregroundStyle(item.recommendation.color)
            Text(item.title).font(.subheadline.weight(.semibold)).lineLimit(2)
            Text(item.price).font(.subheadline).monospacedDigit()
            Text(item.seller).font(.caption).foregroundStyle(Theme.inkSoft).lineLimit(1)
        }
        .accessibilityElement(children: .combine)
    }
}

struct ItemDetailView: View {
    let item: ShopItem
    @Environment(\.openURL) private var openURL
    @Environment(\.dismiss) private var dismiss
    @State private var checkout: CheckoutLink?
    @State private var orderPlaced = false
    @State private var cardQuote: CardQuote?
    @State private var paying: CardCheckout?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if orderPlaced {
                        Label("Order placed. The store will email your receipt.", systemImage: "checkmark.seal.fill")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.pass)
                    }
                    AsyncImage(url: item.photo) { $0.resizable().scaledToFit() } placeholder: { Theme.rule.frame(height: 240) }
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(item.title).font(.title2.weight(.bold))
                        Text("\(item.price) · \(item.seller)").foregroundStyle(Theme.inkSoft)
                    }
                    Card {
                        HStack(spacing: 12) {
                            ScoreSeal(score: item.scorecard.overall, color: item.recommendation.color, size: 56)
                            VStack(alignment: .leading) {
                                Text(item.recommendation.title).font(.headline).foregroundStyle(item.recommendation.color)
                                Text(item.scorecard.grade).font(.subheadline).foregroundStyle(Theme.inkSoft)
                            }
                        }
                        Text(item.reason).font(.subheadline)
                    }
                    Card {
                        Text("Scorecard").font(.headline)
                        ForEach(item.scorecard.rows, id: \.key) { row in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(row.label).font(.subheadline.weight(.semibold))
                                    Spacer()
                                    Text(row.score.map(String.init) ?? "–").monospacedDigit()
                                }
                                ProgressView(value: Double(row.score ?? 0), total: 100)
                                    .tint(item.recommendation.color)
                                Text(row.note).font(.caption).foregroundStyle(Theme.inkSoft)
                            }
                            .padding(.vertical, 4)
                        }
                    }
                    if item.recommendation != .avoid, let quote = cardQuote, quote.available, let offerID = item.offerID {
                        Button {
                            paying = CardCheckout(offerID: offerID, title: item.title)
                        } label: {
                            Label("Pay by card · \(CardMoney.format(quote.amount_cents, quote.currency))", systemImage: "creditcard")
                                .frame(maxWidth: .infinity, minHeight: 48)
                        }
                        .buttonStyle(.borderedProminent)
                        .buttonBorderShape(.capsule)
                        .tint(Theme.ink)
                        Text("Card payments go straight to the maker through Stripe. The item's ownership record is kept for your email.")
                            .font(.caption)
                            .foregroundStyle(Theme.inkSoft)
                    }
                    if item.recommendation != .avoid, let buy = item.buyURL {
                        Button {
                            // Store items are paid at the store's own checkout, shown here in the app.
                            // USDC payments for maker items stay on the VeriChainX website.
                            if item.source == .maker { openURL(buy) } else { checkout = CheckoutLink(url: buy) }
                        } label: {
                            Text(item.source == .maker ? "Buy with USDC" : "Buy on \(item.seller)")
                                .frame(maxWidth: .infinity, minHeight: 48)
                        }
                        .buttonStyle(.borderedProminent)
                        .buttonBorderShape(.capsule)
                        .tint(Theme.ink)
                        Text(item.source == .maker
                             ? "Opens the VeriChainX checkout. The ownership NFT is registered to you."
                             : "Pay at \(item.seller)'s own checkout, right here: Apple Pay, Shop Pay or a card. The store takes the payment, not HeyBuddy.")
                            .font(.caption)
                            .foregroundStyle(Theme.inkSoft)
                    }
                    if let page = item.pageURL {
                        Button(item.source == .maker ? "View the item record" : "View on the store") { openURL(page) }
                            .frame(maxWidth: .infinity)
                    }
                }
                .padding()
            }
            .background(Theme.vellum)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
            .task {
                if item.source == .maker, let id = item.offerID { cardQuote = try? await API.cardQuote(offerID: id) }
            }
            .sheet(item: $paying) { CardCheckoutView(model: $0) }
            .sheet(item: $checkout) { link in
                StoreCheckoutView(link: link, onComplete: { _ in orderPlaced = true }) { checkout = nil }
            }
        }
    }
}
