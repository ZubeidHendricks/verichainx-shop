import XCTest

// End to end: paying a Shopify store for the party's order, and friends paying the payer back.
//
// Needs a HeyBuddy API whose store is Shopify-backed through the stand-in store in fake-shopify.mjs:
//   node UITests/fake-shopify.mjs 8790 prices.json
//   SHOPIFY_API_BASE_OVERRIDE=http://127.0.0.1:8790 PORT=8788 ./hbserver   (vendor set to platform shopify)
// HB_STORE_E2E_URL picks the API (default http://127.0.0.1:8788). Nothing is charged.
final class StorePaymentE2ETests: XCTestCase {
    private var server: URL {
        URL(string: ProcessInfo.processInfo.environment["HB_STORE_E2E_URL"] ?? "http://127.0.0.1:8788")!
    }

    override func setUp() {
        continueAfterFailure = false
    }

    // The app's user pays the store inside the app and gets paid back.
    func testAppPaysTheStoreAndFriendPaysBack() async throws {
        let run = String(UUID().uuidString.prefix(8)).lowercased()
        let friend = try await Friend.register(server: server, name: "Lerato", email: "lerato-\(run)@example.test",
                                               password: "e2e-\(run)-pass")
        let app = await launchAndSignUp(server: server, name: "Sam", email: "sam-\(run)@example.test", password: "e2e-\(run)-pass")

        await MainActor.run {
            type(app.textFields["What are you shopping for?"], "Road trip gear")
            app.buttons["Start"].tap()
            XCTAssertTrue(app.staticTexts["Live"].waitForExistence(timeout: 10))
        }
        let code = await MainActor.run { app.staticTexts["partyCode"].label }
        try await friend.join(code: code)
        try await friend.connect()
        let backpack = try await friend.product(titled: "Weekender Backpack")
        try await friend.add(productID: backpack.id)

        await MainActor.run {
            app.buttons["Add products"].tap()
            app.buttons.matching(NSPredicate(format: "label == 'Add to cart'")).firstMatch.tap()
            app.buttons["Done"].tap()
            XCTAssertTrue(app.buttons["Cart (2)"].waitForExistence(timeout: 10))

            // Split it: the store needs a delivery address first.
            app.buttons["Split the bill"].tap()
            app.buttons["Split it 2 ways"].tap()
            XCTAssertTrue(app.navigationBars["Delivery address"].waitForExistence(timeout: 10), "Asked where the order goes")
            type(app.textFields["Name"], "Sam Test")
            type(app.textFields["Street address"], "1 Test Street")
            type(app.textFields["City"], "Cape Town")
            type(app.textFields["Country"], "South Africa")
            snap(app, "1 Delivery address")
            app.navigationBars["Delivery address"].buttons["Save"].tap()
            XCTAssertTrue(app.staticTexts["Not paid yet"].waitForExistence(timeout: 10), "The store priced the order and it was split")
            XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'HeyBuddy never holds your money'")).firstMatch.exists)
            snap(app, "2 Pay for the order")

            // "I'll pay the store": first say how friends pay you back.
            app.buttons["I'll pay the store"].tap()
            XCTAssertTrue(app.navigationBars["How friends pay you back"].waitForExistence(timeout: 5))
            type(app.textFields["PayPal.Me name"], "samtravels")
            type(app.textFields["Cash App $cashtag"], "samtravels")
            snap(app, "3 Pay-back details")
            app.navigationBars["How friends pay you back"].buttons["Save"].tap()

            // The store's checkout, inside the app.
            let pay = app.webViews.buttons["Pay now"]
            XCTAssertTrue(pay.waitForExistence(timeout: 15), "The store's checkout opened in the app")
            snap(app, "4 Store checkout")
            pay.tap()
            XCTAssertTrue(app.webViews.staticTexts["Thank you!"].waitForExistence(timeout: 10), "The store took the payment")
            snap(app, "5 Paid at the store")
            closeCheckout(app)
            XCTAssertTrue(app.buttons["Paid me"].waitForExistence(timeout: 15), "The app saw the store was paid")
            snap(app, "6 Friends owe you")
        }

        // The friend gets the pay-back details in the party chat, and owes their share.
        let payback = try await friend.waitFor("chat_message", timeout: 15) {
            (($0["message"] as? [String: Any])?["metadata"] as? [String: Any])?["kind"] as? String == "payback"
        }
        let handles = (((payback["message"] as? [String: Any])?["metadata"] as? [String: Any])?["handles"] as? [String: Any]) ?? [:]
        XCTAssertEqual(handles["paypal"] as? String, "samtravels")
        XCTAssertEqual(handles["cashApp"] as? String, "samtravels")
        let shares = try await friend.checkout()["shares"] as? [[String: Any]] ?? []
        XCTAssertEqual(shares.first { $0["userId"] as? String == friend.id }?["status"] as? String, "owed")

        // The friend pays back (outside HeyBuddy) and says so; the payer marks it.
        try await friend.say("I've paid you back with PayPal 👍")
        await MainActor.run {
            app.buttons["Paid me"].tap()
            XCTAssertTrue(app.staticTexts["Order paid and everyone's settled up 🎉"].waitForExistence(timeout: 10))
            snap(app, "7 Settled up")
        }
        _ = try await friend.waitFor("checkout_share_settled")
        friend.disconnect()
    }

    // The app's user owes the payer, sees how to pay them back, and tells them.
    func testFriendPaysThePayerBack() async throws {
        let run = String(UUID().uuidString.prefix(8)).lowercased()
        let host = try await Friend.register(server: server, name: "Sam", email: "sam-\(run)@example.test", password: "e2e-\(run)-pass")
        let code = try await host.hostParty(named: "Road trip gear")
        try await host.connect()
        let app = await launchAndSignUp(server: server, name: "Lerato", email: "lerato-\(run)@example.test", password: "e2e-\(run)-pass")

        await MainActor.run {
            type(app.textFields["Party code"], code)
            app.buttons["Join"].tap()
            XCTAssertTrue(app.staticTexts["Live"].waitForExistence(timeout: 10), "Joined the party")
        }
        _ = try await host.waitFor("user_joined")
        try await host.add(productID: try await host.product(titled: "Weekender Backpack").id)
        try await host.add(productID: try await host.product(titled: "Portable Party Speaker").id)
        try await host.setAddress()
        try await host.startCheckout()
        try await host.payTheStore()
        try await host.sharePayback(["paypal": "samtravels", "cashApp": "samtravels"])

        await MainActor.run {
            let payBack = app.buttons["Pay Sam back"]
            XCTAssertTrue(payBack.waitForExistence(timeout: 15), "The cart says you owe Sam")
            payBack.tap()
            XCTAssertTrue(app.staticTexts["Pay Sam back $130.00"].waitForExistence(timeout: 10))
            XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'PayPal'")).firstMatch.exists, "PayPal button with Sam's details")
            XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Cash App'")).firstMatch.exists, "Cash App button")
            snap(app, "8 Pay Sam back")
            app.buttons["I've paid Sam back"].tap()
            app.buttons["PayPal"].tap()
        }
        let told = try await host.waitFor("chat_message", timeout: 10) {
            (($0["message"] as? [String: Any])?["content"] as? String)?.contains("I've paid you back $130.00 with PayPal") == true
        }
        XCTAssertNotNil(told)
        let shares = try await host.checkout()["shares"] as? [[String: Any]] ?? []
        let lerato = try XCTUnwrap(shares.first { $0["userId"] as? String != host.id }?["userId"] as? String)
        try await host.settle(lerato)
        await MainActor.run {
            XCTAssertTrue(app.staticTexts["Paid back"].waitForExistence(timeout: 10), "Sam marked the share paid back")
            snap(app, "9 Settled")
        }
        host.disconnect()
    }

    // Shopify's checkout sheet has a close button in its navigation bar.
    @MainActor private func closeCheckout(_ app: XCUIApplication) {
        let bar = app.navigationBars["Checkout"]
        XCTAssertTrue(bar.waitForExistence(timeout: 5))
        bar.buttons.element(boundBy: bar.buttons.count - 1).tap()
    }
}
