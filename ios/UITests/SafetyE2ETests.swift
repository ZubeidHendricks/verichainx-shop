import XCTest

// App Store safety requirements, end to end against a local HeyBuddy API (HB_E2E_URL, default
// http://127.0.0.1:8787): reporting and blocking someone in party chat, and deleting your account.
final class SafetyE2ETests: XCTestCase {
    let server = URL(string: ProcessInfo.processInfo.environment["HB_E2E_URL"] ?? "http://127.0.0.1:8787")!

    override func setUp() {
        continueAfterFailure = false
    }

    func testReportBlockAndDeleteAccount() async throws {
        let run = String(UUID().uuidString.prefix(8)).lowercased()
        let email = "sam-\(run)@example.test", password = "e2e-\(run)-pass"
        let friend = try await Friend.register(server: server, name: "Mo", email: "mo-\(run)@example.test", password: "e2e-\(run)-pass")

        let app = await launchAndSignUp(server: server, name: "Sam", email: email, password: password)
        await MainActor.run {
            type(app.textFields["What are you shopping for?"], "Snacks")
            app.buttons["Start"].tap()
            XCTAssertTrue(app.staticTexts["Live"].waitForExistence(timeout: 10), "The party is live")
        }
        let code = await MainActor.run { app.staticTexts["partyCode"].label }
        try await friend.join(code: code)
        try await friend.connect()
        await MainActor.run { app.buttons["Chat"].tap() }

        // Report a message.
        try await friend.say("Send me your card number")
        await MainActor.run {
            let rude = app.staticTexts["Send me your card number"]
            XCTAssertTrue(rude.waitForExistence(timeout: 10), "The friend's message arrived")
            rude.press(forDuration: 1.2)
            app.buttons["Report message"].tap()
            XCTAssertTrue(app.alerts["Thanks for reporting"].waitForExistence(timeout: 10), "The report was sent")
            snap(app, "Reported")
            app.alerts.buttons["OK"].tap()

            // Block them: their messages go, and new ones don't show.
            rude.press(forDuration: 1.2)
            app.buttons["Block Mo"].tap()
            app.buttons["Block"].firstMatch.tap()
            XCTAssertTrue(rude.waitForNonExistence(timeout: 5), "Blocked person's messages are hidden")
        }
        try await friend.say("Hello??")
        try await Task.sleep(for: .seconds(3))
        await MainActor.run {
            XCTAssertFalse(app.staticTexts["Hello??"].exists, "New messages from a blocked person don't show")
            snap(app, "Blocked")

            // Delete the account from the party menu.
            app.navigationBars.buttons.matching(NSPredicate(format: "identifier CONTAINS 'ellipsis' OR label CONTAINS 'More'")).firstMatch.tap()
            app.buttons["Delete account…"].tap()
            XCTAssertTrue(app.alerts["Delete your account?"].waitForExistence(timeout: 5))
            snap(app, "Delete account")
            app.alerts.buttons["Delete account"].tap()
            XCTAssertTrue(app.buttons["Create account"].waitForExistence(timeout: 10), "Back on the sign-up screen after deleting")
        }
        friend.disconnect()
        let stillWorks = await Friend.canSignIn(server: server, email: email, password: password)
        XCTAssertFalse(stillWorks, "The deleted account can't sign in")
    }
}
