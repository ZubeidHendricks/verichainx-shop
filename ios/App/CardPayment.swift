import StripePaymentSheet
import SwiftUI

// Paying a maker's item by card, through Stripe. The server opens the payment (the money goes to the
// maker's own Stripe account, less the VeriChainX fee); Stripe's payment sheet takes the card; and the
// order is only complete when Stripe tells the server the charge went through. The ownership record is
// then kept for the buyer's email, so no wallet is needed.

struct CardQuote: Decodable {
    let available: Bool
    let reason: String?
    let amount_cents: Int
    let currency: String
}

struct CardStart: Decodable {
    let order_id: String
    let client_secret: String
    let publishable_key: String
    let amount_cents: Int
    let currency: String
}

private struct OrderStatus: Decodable {
    struct Event: Decodable { let s: String; let note: String? }
    let status: String
    let events: [Event]
}

extension API {
    static func cardQuote(offerID: String) async throws -> CardQuote {
        try await send(URLRequest(url: baseURL.appending(path: "api/card/\(offerID)")))
    }

    static func startCard(offerID: String, email: String) async throws -> CardStart {
        var req = URLRequest(url: baseURL.appending(path: "api/card/\(offerID)"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(["email": email])
        return try await send(req)
    }

    fileprivate static func order(_ id: String) async throws -> OrderStatus {
        try await send(URLRequest(url: baseURL.appending(path: "api/orders/\(id)")))
    }
}

enum CardMoney {
    static func format(_ cents: Int, _ currency: String) -> String {
        (Double(cents) / 100).formatted(.currency(code: currency.uppercased()))
    }
}

@MainActor
@Observable
final class CardCheckout: Identifiable {
    enum Stage: Equatable {
        case email
        case starting
        case paying
        case confirming
        case done
        case refunded(String)
        case failed(String)
    }

    let offerID: String
    let title: String
    nonisolated var id: String { offerID }
    var email = UserDefaults.standard.string(forKey: "card.email") ?? ""
    var stage: Stage = .email
    var sheet: PaymentSheet?
    var showSheet = false
    private var orderID: String?
    var amount = ""

    init(offerID: String, title: String) {
        self.offerID = offerID
        self.title = title
    }

    var emailValid: Bool {
        let e = email.trimmingCharacters(in: .whitespaces)
        return e.contains("@") && e.contains(".") && e.count >= 6
    }

    func start() async {
        stage = .starting
        let e = email.trimmingCharacters(in: .whitespaces)
        UserDefaults.standard.set(e, forKey: "card.email")
        do {
            let s = try await API.startCard(offerID: offerID, email: e)
            orderID = s.order_id
            amount = CardMoney.format(s.amount_cents, s.currency)
            STPAPIClient.shared.publishableKey = s.publishable_key
            var config = PaymentSheet.Configuration()
            config.merchantDisplayName = "VeriChainX"
            config.defaultBillingDetails.email = e
            config.returnURL = "heybuddy://stripe-redirect"
            config.allowsDelayedPaymentMethods = false
            sheet = PaymentSheet(paymentIntentClientSecret: s.client_secret, configuration: config)
            stage = .paying
            showSheet = true
        } catch {
            stage = .failed(error.localizedDescription)
        }
    }

    func finished(_ result: PaymentSheetResult) {
        switch result {
        case .completed:
            stage = .confirming
            Task { await waitForOrder() }
        case .canceled:
            stage = .email
        case .failed(let error):
            stage = .failed(error.localizedDescription)
        }
    }

    // The card went through on Stripe's side; the order completes when Stripe's webhook reaches
    // the server and the item is registered. Usually a few seconds.
    private func waitForOrder() async {
        guard let orderID else { return }
        for _ in 0..<30 {
            if let o = try? await API.order(orderID) {
                if o.status == "paid" || o.status == "shipped" || o.status == "delivered" {
                    stage = .done
                    return
                }
                if o.status == "failed" {
                    stage = .refunded(o.events.last { $0.s == "refunded" }?.note ?? "The order couldn't be completed.")
                    return
                }
            }
            try? await Task.sleep(for: .seconds(2))
        }
        // Still waiting on Stripe: the payment is taken, the receipt and the record follow by email.
        stage = .done
    }
}

struct CardCheckoutView: View {
    @State var model: CardCheckout
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(model.title).font(.title3.weight(.bold))
                    switch model.stage {
                    case .email, .starting, .paying:
                        emailStep
                    case .confirming:
                        HStack(spacing: 10) {
                            ProgressView()
                            Text("Payment received. Registering the item to you…")
                        }
                    case .done:
                        Label("Paid", systemImage: "checkmark.seal.fill").font(.title2.weight(.bold)).foregroundStyle(Theme.pass)
                        Text("It's registered to \(model.email). There's no wallet to set up: see what you own any time by signing in with that email. A receipt is on its way.")
                            .foregroundStyle(Theme.inkSoft)
                        Button("See my items") { openURL(API.baseURL.appending(path: "mine")) }
                            .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(Theme.ink)
                    case .refunded(let why):
                        Label("Refunded", systemImage: "arrow.uturn.backward.circle.fill").font(.title2.weight(.bold)).foregroundStyle(Theme.fail)
                        Text("\(why) Your card has been refunded in full.").foregroundStyle(Theme.inkSoft)
                    case .failed(let why):
                        Text(why).foregroundStyle(Theme.fail)
                        Button("Try again") { model.stage = .email }
                            .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(Theme.ink)
                    }
                }
                .padding()
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Theme.vellum)
            .navigationTitle("Pay by card")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
            .modifier(SheetPresenter(model: model))
        }
    }

    private var emailStep: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Your email")
                .font(.headline)
            TextField("you@example.com", text: $model.email)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .padding(12)
                .background(Theme.sheet, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(Theme.rule))
            Text("The item's ownership record is kept for this email, and your receipt goes to it. No wallet needed.")
                .font(.footnote).foregroundStyle(Theme.inkSoft)
            Button {
                Task { await model.start() }
            } label: {
                HStack {
                    if model.stage == .starting { ProgressView().tint(Theme.sheet) }
                    Text("Continue to payment")
                }
                .frame(maxWidth: .infinity, minHeight: 48)
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .tint(Theme.ink)
            .disabled(!model.emailValid || model.stage == .starting)
            Label("Card details go to Stripe, never to VeriChainX or HeyBuddy. The maker is paid through Stripe.", systemImage: "lock.fill")
                .font(.caption).foregroundStyle(Theme.muted)
        }
    }
}

// Presents Stripe's payment sheet once the server has opened the payment.
private struct SheetPresenter: ViewModifier {
    @Bindable var model: CardCheckout

    func body(content: Content) -> some View {
        if let sheet = model.sheet {
            content.paymentSheet(isPresented: $model.showSheet, paymentSheet: sheet) { model.finished($0) }
        } else {
            content
        }
    }
}
