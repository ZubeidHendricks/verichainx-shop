import SwiftUI

@main
struct VeriChainXApp: App {
    // Debug runs can open on a tab with `-tab check`.
    @State private var tab = UserDefaults.standard.string(forKey: "tab") ?? "shop"

    var body: some Scene {
        WindowGroup {
            TabView(selection: $tab) {
                Tab("Shop", systemImage: "bag", value: "shop") { ShopView() }
                Tab("Scam check", systemImage: "checkmark.shield", value: "check") { CheckView() }
            }
            .tint(Theme.ink)
        }
    }
}
