import XCTest

// The Shop tab's first screen: the greeting, and cards that lead somewhere without spending a search.
final class ShopHomeTests: XCTestCase {
    @MainActor func testCardsFillTheSearchBoxAndOpenTabs() throws {
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        let greeting = app.staticTexts["Hey Buddy, how can I assist you?"]
        XCTAssertTrue(greeting.waitForExistence(timeout: 20))

        app.buttons.containing(NSPredicate(format: "label CONTAINS 'Best air fryer'")).firstMatch.tap()
        let box = app.descendants(matching: .any).matching(NSPredicate(format: "value == 'Best air fryer for a small kitchen'")).firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 5), "the card fills in the search box")
        XCTAssertTrue(greeting.exists, "nothing was sent")
        XCTAssertTrue(app.buttons["sendSearch"].isEnabled)

        app.terminate()
        app.launch()
        XCTAssertTrue(greeting.waitForExistence(timeout: 20))
        app.buttons.containing(NSPredicate(format: "label CONTAINS 'Is this a scam?'")).firstMatch.tap()
        XCTAssertTrue(app.tabBars.buttons["Scam check"].isSelected)
        app.tabBars.buttons["Shop"].tap()
        app.buttons.containing(NSPredicate(format: "label CONTAINS 'Shop with friends'")).firstMatch.tap()
        XCTAssertTrue(app.tabBars.buttons["Shop together"].isSelected)
    }
}
