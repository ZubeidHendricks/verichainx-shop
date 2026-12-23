import StoreKit
import SwiftUI

// HeyBuddy Plus: the App Store subscription for more AI searches and screenshot checks and for hosting
// parties. The app works without it within the free limits. Apple takes the payment and handles renewals,
// cancellations and refunds; the server counts use (and checks Apple's signature), the app only shows it.

enum Plus {
    static let weekly = "com.verichainx.app.plus.weekly"
    static let monthly = "com.verichainx.app.plus.monthly"
    static let yearly = "com.verichainx.app.plus.yearly"
    static let productIDs = [weekly, monthly, yearly]

    static let privacyURL = URL(string: "https://verichainx-shop.vercel.app/privacy")!
    // Apple's standard licence agreement for apps that don't have their own.
    static let termsURL = URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!
}

@MainActor
@Observable
final class Subscription {
    enum State { case checking, subscribed, notSubscribed }
    var state: State = .checking

    private var updates: Task<Void, Never>?
    // The purchase just made on this device. StoreKit's entitlement list can lag a moment behind a
    // purchase (seen on TestFlight), so this one counts too until it expires or is refunded.
    private var justBought: StoreKit.Transaction?
    private var justBoughtToken: String?

    init() {
        #if DEBUG
        // Tests and App Store screenshot runs act as subscribed without buying: `-hbUnlocked YES`.
        // (The server still applies the free limits: there's no App Store proof to send.)
        if UserDefaults.standard.bool(forKey: "hbUnlocked") {
            state = .subscribed
            return
        }
        #endif
        // Renewals, purchases on another device, refunds and expiry all arrive here.
        updates = Task { [weak self] in
            for await update in Transaction.updates {
                if case .verified(let t) = update { await t.finish() }
                await self?.refresh()
            }
        }
        Task { await refresh() }
    }

    func refresh() async {
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "hbUnlocked") { return }
        #endif
        var active = justBought.map(Self.isActive) ?? false
        var token = active ? justBoughtToken : nil
        for await result in Transaction.currentEntitlements {
            // Only transactions Apple has signed for this app and device count.
            guard case .verified(let t) = result, Plus.productIDs.contains(t.productID) else { continue }
            if Self.isActive(t) {
                active = true
                token = result.jwsRepresentation
            }
        }
        // The server checks Apple's signature on this to give Plus limits (see Shared/Plan.swift).
        Plan.plusToken = active ? token : nil
        state = active ? .subscribed : .notSubscribed
    }

    // Called by the paywall with the App Store's answer to a purchase. Returns a message to show, or nil.
    func handlePurchase(_ result: Result<Product.PurchaseResult, Error>) async -> String? {
        switch result {
        case .success(.success(let verification)):
            guard case .verified(let t) = verification else {
                return "The App Store couldn't confirm this purchase. Try Restore Purchases, or try again in a minute."
            }
            await t.finish()
            if Plus.productIDs.contains(t.productID), Self.isActive(t) {
                justBought = t
                justBoughtToken = verification.jwsRepresentation
                Plan.plusToken = verification.jwsRepresentation
                state = .subscribed
                return nil
            }
            await refresh()
            return nil
        case .success(.pending):
            return "Your purchase is waiting for approval. HeyBuddy will open as soon as it's approved."
        case .success(.userCancelled):
            return nil
        case .success:
            await refresh()
            return nil
        case .failure(let error):
            return "The purchase didn't go through: \(error.localizedDescription)"
        }
    }

    private static func isActive(_ t: StoreKit.Transaction) -> Bool {
        t.revocationDate == nil && (t.expirationDate ?? .distantFuture) > .now
    }
}

struct PaywallView: View {
    let subscription: Subscription
    // Why it opened, e.g. the server's "You've used your 3 free searches" message.
    var reason: String?
    @State private var message: String?

    var body: some View {
        SubscriptionStoreView(productIDs: Plus.productIDs) {
            VStack(spacing: 14) {
                HBLogo(size: 84)
                Text("HeyBuddy Plus")
                    .font(.largeTitle.weight(.bold))
                    .foregroundStyle(Theme.ink)
                if let reason {
                    Text(reason)
                        .font(.subheadline.weight(.medium))
                        .multilineTextAlignment(.center)
                        .foregroundStyle(Theme.ink)
                        .padding(10)
                        .frame(maxWidth: .infinity)
                        .background(Theme.brass.opacity(0.15), in: RoundedRectangle(cornerRadius: 10))
                }
                VStack(alignment: .leading, spacing: 10) {
                    perk("bag", "25 AI shopping searches a month: tell it what you need, it finds and checks the options")
                    perk("checkmark.shield", "25 screenshot scam checks a month (pasted messages are always free)")
                    perk("person.2", "Host Shop together parties: a live shared cart and chat, and split the bill")
                    Text("The weekly plan includes 7 searches and 7 screenshot checks a week. Without Plus you get 3 searches to try and 5 screenshot checks a month.")
                        .font(.caption)
                        .foregroundStyle(Theme.inkSoft)
                }
                .padding(.horizontal, 8)
            }
            .padding(.top, 24)
            .padding(.horizontal)
        }
        .subscriptionStoreControlStyle(.prominentPicker)
        .subscriptionStoreButtonLabel(.multiline)
        .storeButton(.visible, for: .restorePurchases)
        .storeButton(.visible, for: .cancellation)
        .subscriptionStorePolicyDestination(url: Plus.privacyURL, for: .privacyPolicy)
        .subscriptionStorePolicyDestination(url: Plus.termsURL, for: .termsOfService)
        .tint(Theme.ink)
        .background(Theme.vellum)
        .onInAppPurchaseCompletion { _, result in
            message = await subscription.handlePurchase(result)
        }
        .alert("HeyBuddy Plus", isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(message ?? "")
        }
    }

    private func perk(_ icon: String, _ text: String) -> some View {
        Label {
            Text(text).foregroundStyle(Theme.ink)
        } icon: {
            Image(systemName: icon).foregroundStyle(Theme.brass)
        }
        .font(.subheadline)
    }
}
