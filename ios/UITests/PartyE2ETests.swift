import XCTest

// End to end: Shop together against a real HeyBuddy server.
//
// The app on the simulator is the host. The test itself is a second person (a friend) who uses the
// same REST API and WebSocket as the app. Together they check the live cart, the party chat in both
// directions, and splitting the bill until everyone has paid.
//
// Point it at a local server, never production, since it creates accounts:
//   HB_E2E_URL=http://127.0.0.1:8787 (the default)
final class PartyE2ETests: XCTestCase {
    private var server: URL {
        URL(string: ProcessInfo.processInfo.environment["HB_E2E_URL"] ?? "http://127.0.0.1:8787")!
    }

    override func setUp() {
        continueAfterFailure = false
    }

    func testPartyCartChatAndSplitBill() async throws {
        let run = String(UUID().uuidString.prefix(8)).lowercased()
        let friend = try await Friend.register(server: server, name: "Lerato", email: "lerato-\(run)@example.test",
                                               password: "e2e-\(run)-pass")

        // The host signs up in the app.
        let app = await XCUIApplication()
        await MainActor.run {
            app.launchEnvironment["HB_BASE_URL"] = server.absoluteString
            app.launchArguments += ["-hbUnlocked", "YES", "-hbReset", "YES", "-partyPane", "0", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
            app.launch()
            app.tabBars.buttons["Shop together"].tap()
            XCTAssertTrue(app.staticTexts["HeyBuddy"].firstMatch.waitForExistence(timeout: 5) || app.otherElements["HeyBuddy"].exists,
                          "The HeyBuddy logo shows on the sign-in screen")
            snap(app, "1 Sign up")

            type(app.textFields["Your name"], "Sam")
            type(app.textFields["Email"], "sam-\(run)@example.test")
            typePassword(app, app.secureTextFields["Password (8 characters or more)"], "e2e-\(run)-pass")
            app.buttons["Create account"].tap()
            dismissSavePassword(app)

            // Lobby: start a party.
            let partyName = app.textFields["What are you shopping for?"]
            XCTAssertTrue(partyName.waitForExistence(timeout: 10), "Signed up and reached the lobby")
            type(partyName, "Road trip gear")
            app.buttons["Start"].tap()
            XCTAssertTrue(app.staticTexts["partyCode"].waitForExistence(timeout: 10), "The party started with a code")
            XCTAssertTrue(app.staticTexts["Live"].waitForExistence(timeout: 10), "The party's live connection is up")
        }

        // The friend joins with the code shown in the app.
        let code = await MainActor.run { app.staticTexts["partyCode"].label }
        XCTAssertEqual(code.count, 8, "Invite code is 8 characters")
        try await friend.join(code: code)
        try await friend.connect()

        await MainActor.run {
            XCTAssertTrue(app.descendants(matching: .any)["Lerato"].firstMatch.waitForExistence(timeout: 10),
                          "Lerato shows in the host's party header")
            snap(app, "2 Friend joined")

            // The host adds a product; the friend should see it live.
            app.buttons["Add products"].tap()
            let add = app.buttons.matching(NSPredicate(format: "label == 'Add to cart'")).firstMatch
            XCTAssertTrue(add.waitForExistence(timeout: 10), "The store's products loaded")
            add.tap()
            app.buttons["Done"].tap()
        }
        let hostAdded = try await friend.waitFor("item_added")
        XCTAssertNotNil(hostAdded["item"], "The friend saw the host's item arrive over the WebSocket")

        // The friend adds the backpack; the host's cart updates.
        let backpack = try await friend.product(titled: "Weekender Backpack")
        try await friend.add(productID: backpack.id)
        await MainActor.run {
            XCTAssertTrue(app.staticTexts["Weekender Backpack"].waitForExistence(timeout: 10), "The friend's item appears in the host's cart")
            XCTAssertTrue(app.buttons["Cart (2)"].waitForExistence(timeout: 5))
            snap(app, "3 Shared cart")

            // Chat, host to friend.
            app.buttons["Chat"].tap()
            let box = app.textFields["Message the party…"]
            XCTAssertTrue(box.waitForExistence(timeout: 5))
            type(box, "Who's driving? 🚗")
            app.buttons["Send"].tap()
        }
        let heard = try await friend.waitFor("chat_message")
        let heardText = (heard["message"] as? [String: Any])?["content"] as? String
        XCTAssertEqual(heardText, "Who's driving? 🚗", "The friend received the host's chat message")

        // Chat, friend to host, including a shared product.
        try await friend.say("I'll drive! Packed the backpack 🎒")
        try await friend.say("This for the car?", product: backpack)
        await MainActor.run {
            XCTAssertTrue(app.staticTexts["I'll drive! Packed the backpack 🎒"].waitForExistence(timeout: 10), "The host received the friend's message")
            XCTAssertTrue(app.staticTexts["This for the car?"].waitForExistence(timeout: 10), "The host received the shared product")
            snap(app, "4 Chat")

            // Split the bill.
            app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Cart ('")).firstMatch.tap()
            app.buttons["Split the bill"].tap()
            XCTAssertTrue(app.staticTexts["Split 2 ways: $130.00 each"].waitForExistence(timeout: 5)
                          || app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Split 2 ways'")).firstMatch.exists)
            XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'no money changes hands'")).firstMatch.exists,
                          "The demo store says plainly that no money moves")
            snap(app, "5 Split the bill")
            app.buttons["Split it 2 ways"].tap()
            XCTAssertTrue(app.staticTexts["0 of 2 paid"].waitForExistence(timeout: 10), "Shares were created for both people")
            snap(app, "6 Shares")
        }
        _ = try await friend.waitFor("checkout_started")
        let shares = try await friend.checkoutShares()
        XCTAssertEqual(shares.count, 2)
        let cartTotal = try await friend.cartTotalCents()
        XCTAssertEqual(shares.reduce(0) { $0 + $1 }, cartTotal, "The shares add up to the cart total")

        // The friend pays first; the host sees it, then pays and the order completes for both.
        try await friend.payShare()
        await MainActor.run {
            XCTAssertTrue(app.staticTexts["1 of 2 paid"].waitForExistence(timeout: 10), "The host saw the friend pay")
            snap(app, "7 Friend paid")
            app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Mark my share paid'")).firstMatch.tap()
            XCTAssertTrue(app.staticTexts["Everyone has paid 🎉"].waitForExistence(timeout: 10))
            snap(app, "8 All paid")
        }
        _ = try await friend.waitFor("checkout_completed")
        friend.disconnect()
    }
}

// Shared by the end-to-end tests.
extension XCTestCase {

    @MainActor func type(_ field: XCUIElement, _ text: String) {
        XCTAssertTrue(field.waitForExistence(timeout: 10), "\(field) exists")
        field.tap()
        field.typeText(text)
    }

    // iOS offers a strong password over new-password fields; turn it down and type the test's own.
    @MainActor func typePassword(_ app: XCUIApplication, _ field: XCUIElement, _ text: String) {
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        for label in ["Choose My Own Password", "Not Now", "Close"] {
            let b = app.buttons[label].firstMatch
            if b.waitForExistence(timeout: label == "Choose My Own Password" ? 2 : 0.5) {
                b.tap()
                break
            }
        }
        if !(field.value(forKey: "hasKeyboardFocus") as? Bool ?? false) { field.tap() }
        field.typeText(text)
        if app.buttons["Create account"].isHittable == false { app.swipeUp() }
    }

    // After sign-up iOS asks to save the password; the test's throwaway password isn't kept.
    @MainActor func dismissSavePassword(_ app: XCUIApplication) {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for owner in [app, springboard] {
            let notNow = owner.buttons["Not Now"].firstMatch
            if notNow.waitForExistence(timeout: owner == app ? 4 : 1) {
                notNow.tap()
                return
            }
        }
    }

    @MainActor func snap(_ app: XCUIApplication, _ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    // Launches the app against a server, signs up in Shop together, and returns at the lobby.
    @MainActor func launchAndSignUp(server: URL, name: String, email: String, password: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["HB_BASE_URL"] = server.absoluteString
        app.launchArguments += ["-hbUnlocked", "YES", "-hbReset", "YES", "-partyPane", "0", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        app.tabBars.buttons["Shop together"].tap()
        type(app.textFields["Your name"], name)
        type(app.textFields["Email"], email)
        typePassword(app, app.secureTextFields["Password (8 characters or more)"], password)
        app.buttons["Create account"].tap()
        dismissSavePassword(app)
        let lobby = app.textFields["What are you shopping for?"]
        XCTAssertTrue(lobby.waitForExistence(timeout: 10), "Signed up and reached the lobby")
        // iOS's "Save Password?" sheet sometimes arrives late, over the lobby; wait it out.
        let deadline = Date().addingTimeInterval(10)
        while !lobby.isHittable, Date() < deadline {
            let notNow = app.buttons["Not Now"].firstMatch
            if notNow.exists { notNow.tap() } else { _ = notNow.waitForExistence(timeout: 0.5) }
        }
        return app
    }
}

// The second person in the party, using the server directly.
final class Friend: @unchecked Sendable {
    struct Product { let id: String; let title: String; let price: Double; let image: String? }

    let server: URL
    let token: String
    let id: String
    let name: String
    private(set) var cartID = ""
    private var vendorID = ""
    private var socket: URLSessionWebSocketTask?
    private var inbox: [[String: Any]] = []
    private let lock = NSLock()

    private init(server: URL, token: String, id: String, name: String) {
        self.server = server; self.token = token; self.id = id; self.name = name
    }

    static func register(server: URL, name: String, email: String, password: String) async throws -> Friend {
        let r = try await raw(server, "POST", "auth/register", ["email": email, "password": password, "displayName": name], token: nil)
        let user = r["user"] as! [String: Any]
        return Friend(server: server, token: r["token"] as! String, id: user["id"] as! String, name: name)
    }

    func join(code: String) async throws {
        let r = try await call("POST", "invites/\(code)/accept", ["displayName": name])
        cartID = (r["data"] as! [String: Any])["sharedCartId"] as! String
        let cart = try await call("GET", "shared-carts/\(cartID)")
        vendorID = (cart["data"] as! [String: Any])["vendorId"] as! String
    }

    func connect() async throws {
        var c = URLComponents(url: server.appending(path: "ws"), resolvingAgainstBaseURL: false)!
        c.scheme = c.scheme == "https" ? "wss" : "ws"
        c.queryItems = [.init(name: "token", value: token), .init(name: "sessionId", value: cartID), .init(name: "vendorId", value: vendorID)]
        let task = URLSession.shared.webSocketTask(with: c.url!)
        socket = task
        task.resume()
        receive()
        try await Task.sleep(for: .seconds(1))
    }

    private func receive() {
        socket?.receive { [weak self] result in
            guard let self, case .success(let msg) = result else { return }
            let text: String? = switch msg {
            case .string(let s): s
            case .data(let d): String(data: d, encoding: .utf8)
            @unknown default: nil
            }
            // The server may batch several JSON messages into one frame, one per line.
            for line in (text ?? "").split(separator: "\n") {
                if let obj = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] {
                    self.lock.withLock { self.inbox.append(obj) }
                }
            }
            self.receive()
        }
    }

    // Waits for the next message of a type from someone else, and returns its data.
    func waitFor(_ type: String, timeout: TimeInterval = 10, where match: @escaping ([String: Any]) -> Bool = { _ in true }) async throws -> [String: Any] {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end {
            let hit: [String: Any]? = lock.withLock {
                guard let i = inbox.firstIndex(where: { $0["type"] as? String == type && match($0["data"] as? [String: Any] ?? [:]) }) else { return nil }
                return inbox.remove(at: i)
            }
            if let hit { return hit["data"] as? [String: Any] ?? [:] }
            try await Task.sleep(for: .milliseconds(200))
        }
        let seen = lock.withLock { inbox.compactMap { $0["type"] as? String } }
        throw E2EError("No \(type) message within \(Int(timeout))s. Received: \(seen)")
    }

    func product(titled title: String) async throws -> Product {
        let r = try await call("GET", "vendors/\(vendorID)/sync/products?limit=100&offset=0")
        let list = r["products"] as? [[String: Any]] ?? []
        guard let p = list.first(where: { $0["title"] as? String == title }) else { throw E2EError("No product \(title)") }
        return Product(id: p["id"] as! String, title: title, price: p["price"] as? Double ?? 0,
                       image: (p["images"] as? [String])?.first)
    }

    func add(productID: String) async throws {
        _ = try await call("POST", "shared-carts/\(cartID)/items", ["productId": productID, "quantity": 1])
    }

    func say(_ text: String, product: Product? = nil) async throws {
        var meta: [String: Any]?
        if let product {
            meta = ["productId": product.id, "productTitle": product.title, "productPrice": product.price]
            if let image = product.image { meta?["productImage"] = image }
        }
        try await sayRaw(text, meta: meta, type: product == nil ? "text" : "product_share")
    }

    func sayRaw(_ text: String, meta: [String: Any]?, type: String = "text") async throws {
        var message: [String: Any] = ["id": UUID().uuidString, "senderId": id, "senderName": name, "content": text,
                                      "type": type,
                                      "timestamp": ISO8601DateFormatter().string(from: .now), "reactions": [Any]()]
        if let meta { message["metadata"] = meta }
        let frame: [String: Any] = ["type": "chat_message", "data": ["message": message, "sessionId": cartID],
                                    "timestamp": ISO8601DateFormatter().string(from: .now)]
        let s = String(data: try JSONSerialization.data(withJSONObject: frame), encoding: .utf8)!
        try await socket!.send(.string(s))
    }

    func checkoutShares() async throws -> [Int] {
        let r = try await call("GET", "shared-carts/\(cartID)/checkout")
        let shares = (r["data"] as! [String: Any])["shares"] as? [[String: Any]] ?? []
        return shares.map { ($0["amountCents"] as? NSNumber)?.intValue ?? 0 }
    }

    func cartTotalCents() async throws -> Int {
        let r = try await call("GET", "shared-carts/\(cartID)")
        let items = (r["data"] as! [String: Any])["items"] as? [[String: Any]] ?? []
        return items.filter { $0["status"] as? String == "active" }
            .reduce(0) { $0 + Int((((($1["totalPrice"] as? NSNumber)?.doubleValue) ?? 0) * 100).rounded()) }
    }

    func payShare() async throws {
        _ = try await call("POST", "shared-carts/\(cartID)/checkout/confirm")
    }

    // MARK: Hosting and paying for a party (the store-payment tests)

    func hostParty(named name: String) async throws -> String {
        let v = try await call("GET", "vendors?limit=1")
        vendorID = ((v["vendors"] as! [[String: Any]])[0])["id"] as! String
        let c = try await call("POST", "shared-carts?vendorId=\(vendorID)", ["sessionName": name, "hostDisplayName": self.name])
        cartID = (c["data"] as! [String: Any])["id"] as! String
        let i = try await call("POST", "shared-carts/\(cartID)/invites", ["expiresIn": 24])
        return (i["data"] as! [String: Any])["inviteCode"] as? String ?? (i["data"] as! [String: Any])["code"] as! String
    }

    func setAddress() async throws {
        _ = try await call("PUT", "shared-carts/\(cartID)/delivery-address",
                           ["name": "Sam Test", "line1": "1 Test Street", "city": "Cape Town", "country": "South Africa", "postcode": "8001"])
    }

    func startCheckout() async throws {
        _ = try await call("POST", "shared-carts/\(cartID)/checkout/start")
    }

    // "I'll pay": gets the store's checkout and pays it there (the stand-in store's Pay button).
    func payTheStore() async throws {
        let r = try await call("POST", "shared-carts/\(cartID)/checkout/pay")
        let invoice = URL(string: (r["data"] as! [String: Any])["checkoutUrl"] as! String)!
        var req = URLRequest(url: invoice.appending(path: "pay"))
        req.httpMethod = "POST"
        _ = try await URLSession.shared.data(for: req)
        _ = try await call("GET", "shared-carts/\(cartID)/checkout") // the server asks the store and completes the party
    }

    func checkout() async throws -> [String: Any] {
        (try await call("GET", "shared-carts/\(cartID)/checkout"))["data"] as! [String: Any]
    }

    func settle(_ userID: String) async throws {
        _ = try await call("POST", "shared-carts/\(cartID)/checkout/shares/\(userID)/settle")
    }

    func sharePayback(_ handles: [String: String]) async throws {
        try await sayRaw("I paid the store for our order 🎉 Pay me back your share", meta: ["kind": "payback", "handles": handles])
    }

    func disconnect() { socket?.cancel(with: .goingAway, reason: nil) }

    private func call(_ method: String, _ path: String, _ body: [String: Any]? = nil) async throws -> [String: Any] {
        try await Self.raw(server, method, path, body, token: token)
    }

    /// Whether these details still sign in (false once the account is deleted).
    static func canSignIn(server: URL, email: String, password: String) async -> Bool {
        (try? await raw(server, "POST", "auth/login", ["email": email, "password": password], token: nil))?["token"] != nil
    }

    private static func raw(_ server: URL, _ method: String, _ path: String, _ body: [String: Any]?, token: String?) async throws -> [String: Any] {
        var req = URLRequest(url: URL(string: server.absoluteString + "/api/v1/" + path)!)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body { req.httpBody = try JSONSerialization.data(withJSONObject: body) }
        let (data, resp) = try await URLSession.shared.data(for: req)
        let status = (resp as! HTTPURLResponse).statusCode
        guard (200..<300).contains(status) else {
            throw E2EError("\(method) \(path) → \(status): \(String(data: data, encoding: .utf8) ?? "")")
        }
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
}

struct E2EError: Error, CustomStringConvertible {
    let description: String
    init(_ d: String) { description = d }
}
