import StripePaymentSheet
import SwiftUI

@main
struct VeriChainXApp: App {
    // Debug runs can open on a tab with `-tab check`.
    @State private var tab = UserDefaults.standard.string(forKey: "tab") ?? "shop"

    var body: some Scene {
        WindowGroup {
            TabView(selection: $tab) {
                Tab("Shop", systemImage: "bag", value: "shop") { ShopView() }
                Tab("Shop together", systemImage: "person.2", value: "together") { TogetherView() }
                Tab("Scam check", systemImage: "checkmark.shield", value: "check") { CheckView() }
            }
            .tint(Theme.ink)
            // A bank's card check (3-D Secure) in another app comes back here to finish the payment.
            .onOpenURL { url in _ = StripeAPI.handleURLCallback(with: url) }
        }
    }
}
