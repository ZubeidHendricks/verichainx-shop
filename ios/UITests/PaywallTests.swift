import XCTest

// Without a subscription, the app opens on the paywall and nothing else is reachable.
// (Buying is tested in-process in UnitTests/SubscriptionTests, where StoreKit's test session applies.)
final class PaywallTests: XCTestCase {
    @MainActor func testAppIsLockedBehindThePaywall() throws {
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        XCTAssertTrue(app.staticTexts["HeyBuddy Plus"].waitForExistence(timeout: 20))
        // The three plans, from the App Store (sandbox when run from Xcode).
        XCTAssertTrue(app.staticTexts["HeyBuddy Plus Weekly"].waitForExistence(timeout: 20))
        XCTAssertTrue(app.staticTexts["HeyBuddy Plus Monthly"].exists)
        XCTAssertTrue(app.buttons["Restore Subscription"].exists, "restore is offered")
        XCTAssertFalse(app.tabBars.buttons["Shop"].exists, "the app stays locked until subscribed")
        snap(app, "paywall")
        app.swipeUp()
        XCTAssertTrue(app.staticTexts["HeyBuddy Plus Yearly"].waitForExistence(timeout: 10))
        snap(app, "paywall-yearly")
    }
}
