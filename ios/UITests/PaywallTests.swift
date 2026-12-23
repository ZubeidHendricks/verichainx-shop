import XCTest

// Without a subscription the app opens on its tabs (the free limits let anyone try it), and
// HeyBuddy Plus opens from "Get Plus", from a reached limit or from starting a party.
// (Buying is tested in-process in UnitTests/SubscriptionTests, where StoreKit's test session applies.)
final class PaywallTests: XCTestCase {
    @MainActor func testAppOpensFreeAndOffersPlus() throws {
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["Shop"].waitForExistence(timeout: 20), "no paywall up front")
        app.buttons["Get Plus"].tap()
        XCTAssertTrue(app.staticTexts["HeyBuddy Plus"].waitForExistence(timeout: 20))
        // The three plans, from the App Store (sandbox when run from Xcode).
        XCTAssertTrue(app.staticTexts["HeyBuddy Plus Weekly"].waitForExistence(timeout: 20))
        XCTAssertTrue(app.staticTexts["HeyBuddy Plus Monthly"].exists)
        XCTAssertTrue(app.buttons["Restore Subscription"].exists, "restore is offered")
        snap(app, "paywall")
        app.swipeUp()
        XCTAssertTrue(app.staticTexts["HeyBuddy Plus Yearly"].waitForExistence(timeout: 10))
        snap(app, "paywall-yearly")
    }
}
