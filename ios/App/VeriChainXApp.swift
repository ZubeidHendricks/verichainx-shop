import StripePaymentSheet
import SwiftUI

@main
struct VeriChainXApp: App {
    // Debug runs can open on a tab with `-tab check`.
    @State private var tab = UserDefaults.standard.string(forKey: "tab") ?? "shop"
    @State private var subscription = Subscription()

    var body: some Scene {
        WindowGroup {
            Group {
                switch subscription.state {
                case .checking:
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.vellum)
                case .notSubscribed:
                    PaywallView(subscription: subscription)
                case .subscribed:
                    tabs
                }
            }
            // A bank's card check (3-D Secure) in another app comes back here to finish the payment.
            .onOpenURL { url in _ = StripeAPI.handleURLCallback(with: url) }
        }
    }

    private var tabs: some View {
        TabView(selection: $tab) {
            Tab("Shop", systemImage: "bag", value: "shop") { ShopView() }
            Tab("Shop together", systemImage: "person.2", value: "together") { TogetherView() }
            Tab("Scam check", systemImage: "checkmark.shield", value: "check") { CheckView() }
        }
        .tint(Theme.ink)
    }
}
