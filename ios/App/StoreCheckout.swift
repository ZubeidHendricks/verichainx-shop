import ShopifyCheckoutSheetKit
import SwiftUI

// A store checkout to show in the app.
struct CheckoutLink: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}

// The store's own Shopify checkout, inside HeyBuddy. Shopify takes the payment (Apple Pay, Shop Pay
// or a card) and HeyBuddy never sees card details. After an order the buyer sees the store's thank-you
// page and closes the sheet, which calls onClose. onComplete fires first if an order was placed.
struct StoreCheckoutView: View {
    let link: CheckoutLink
    var onComplete: (_ orderID: String) -> Void = { _ in }
    let onClose: () -> Void

    var body: some View {
        CheckoutSheet(checkout: link.url)
            .title("Checkout")
            .colorScheme(.automatic)
            .tintColor(UIColor(Theme.ink))
            .onComplete { event in onComplete(event.orderDetails.id) }
            .onCancel { onClose() }
            .onFail { _ in onClose() }
            .ignoresSafeArea()
    }
}
