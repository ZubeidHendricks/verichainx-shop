import StoreKit
import SwiftUI

// HeyBuddy Plus: the App Store subscription that unlocks the app. Apple takes the payment, handles
// renewals, cancellations and refunds; the app only asks StoreKit whether there's an active entitlement.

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

    init() {
        #if DEBUG
        // Tests and App Store screenshot runs open the app without buying: `-hbUnlocked YES`.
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
        var active = false
        for await result in Transaction.currentEntitlements {
            // Only transactions Apple has signed for this app and device count.
            guard case .verified(let t) = result, Plus.productIDs.contains(t.productID) else { continue }
            if t.revocationDate == nil, (t.expirationDate ?? .distantFuture) > .now { active = true }
        }
        state = active ? .subscribed : .notSubscribed
    }
}

struct PaywallView: View {
    let subscription: Subscription

    var body: some View {
        SubscriptionStoreView(productIDs: Plus.productIDs) {
            VStack(spacing: 14) {
                HBLogo(size: 84)
                Text("HeyBuddy Plus")
                    .font(.largeTitle.weight(.bold))
                    .foregroundStyle(Theme.ink)
                VStack(alignment: .leading, spacing: 10) {
                    perk("bag", "AI shopping: tell it what you need, it finds and checks the options")
                    perk("person.2", "Shop together: a live shared cart and chat with friends, and split the bill")
                    perk("checkmark.shield", "Scam check: paste a message or screenshot before you pay anyone")
                }
                .padding(.horizontal, 8)
            }
            .padding(.top, 24)
            .padding(.horizontal)
        }
        .subscriptionStoreControlStyle(.prominentPicker)
        .subscriptionStoreButtonLabel(.multiline)
        .storeButton(.visible, for: .restorePurchases)
        .subscriptionStorePolicyDestination(url: Plus.privacyURL, for: .privacyPolicy)
        .subscriptionStorePolicyDestination(url: Plus.termsURL, for: .termsOfService)
        .tint(Theme.ink)
        .background(Theme.vellum)
        .onInAppPurchaseCompletion { _, _ in await subscription.refresh() }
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
