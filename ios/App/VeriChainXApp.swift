import StripePaymentSheet
import SwiftUI

@main
struct VeriChainXApp: App {
    // Debug runs can open on a tab with `-tab check`.
    @State private var tab = UserDefaults.standard.string(forKey: "tab") ?? "shop"
    @State private var subscription = Subscription()
    @Environment(\.scenePhase) private var scenePhase
    @State private var paywall: PaywallRequest?

    var body: some Scene {
        WindowGroup {
            // No paywall up front: the free limits let anyone try it. HeyBuddy Plus opens when a limit is
            // reached (the server says so), when starting a party, or from the Plus button.
            tabs
                .environment(subscription)
                .sheet(item: $paywall) { p in PaywallView(subscription: subscription, reason: p.reason) }
                .onReceive(NotificationCenter.default.publisher(for: .hbLimitReached)) { note in
                    if subscription.state != .subscribed { paywall = PaywallRequest(reason: note.object as? String) }
                }
                .onReceive(NotificationCenter.default.publisher(for: .hbShowPlus)) { note in
                    paywall = PaywallRequest(reason: note.object as? String)
                }
                .onChange(of: subscription.state) { _, s in if s == .subscribed { paywall = nil } }
            // A bank's card check (3-D Secure) in another app comes back here to finish the payment.
            .onOpenURL { url in _ = StripeAPI.handleURLCallback(with: url) }
            // Coming back to the app (after a purchase sheet, a restore or a renewal) re-checks the subscription
            // and keeps the proof sent to the server current.
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { Task { await subscription.refresh() } }
            }
        }
    }

    private var tabs: some View {
        TabView(selection: $tab) {
            Tab("Shop", systemImage: "bag", value: "shop") { ShopView(openTab: { tab = $0 }) }
            Tab("Shop together", systemImage: "person.2", value: "together") { TogetherView() }
            Tab("Scam check", systemImage: "checkmark.shield", value: "check") { CheckView() }
        }
        .tint(Theme.ink)
    }
}

struct PaywallRequest: Identifiable {
    let id = UUID()
    var reason: String?
}

extension Notification.Name {
    // Opens HeyBuddy Plus, optionally with a reason (e.g. "Hosting a party is part of HeyBuddy Plus").
    static let hbShowPlus = Notification.Name("hbShowPlus")
}
