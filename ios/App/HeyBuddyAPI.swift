import Foundation
import Security

// Talks to the HeyBuddy Shop Together server (Go, on DigitalOcean): accounts, party carts, invites
// and the party WebSocket. The base URL comes from HB_BASE_URL (environment, then Info.plist).
enum HeyBuddy {
    static var baseURL: URL {
        if let env = ProcessInfo.processInfo.environment["HB_BASE_URL"], let url = URL(string: env) { return url }
        if let s = Bundle.main.object(forInfoDictionaryKey: "HBBaseURL") as? String, !s.isEmpty, let url = URL(string: s) { return url }
        return URL(string: "https://heybuddy-shoptogether-34xkz.ondigitalocean.app")!
    }

    static var api: URL { baseURL.appending(path: "api/v1") }
}

// MARK: Models

struct HBUser: Codable, Equatable {
    let id: String
    let email: String
    let displayName: String
    var isGuest: Bool?
}

struct HBAuth: Decodable {
    let token: String
    let user: HBUser
}

struct HBProduct: Codable, Identifiable, Hashable {
    let id: String
    let title: String
    let price: Double
    var currency: String?
    var images: [String]?
    var description: String?

    var photo: URL? { images?.first.flatMap(URL.init(string:)) }
    var priceText: String { HBMoney.format(price, currency) }
}

struct HBItem: Codable, Identifiable, Equatable {
    let id: String
    let productId: String
    var quantity: Int
    var unitPrice: Double
    var totalPrice: Double
    var currency: String?
    var status: String?
    var addedByUserId: String?
    var product: HBProduct?

    static func == (a: HBItem, b: HBItem) -> Bool {
        a.id == b.id && a.quantity == b.quantity && a.status == b.status && a.totalPrice == b.totalPrice
    }

    var isActive: Bool { status == nil || status == "active" }
    // Go sends an empty product when it wasn't loaded.
    var shownProduct: HBProduct? { (product?.id.isEmpty ?? true) ? nil : product }
}

struct HBParticipant: Codable, Identifiable, Equatable {
    let id: String
    var userId: String?
    let displayName: String
    var role: String?
    var status: String?

    var isHost: Bool { role == "host" }
    var isActive: Bool { status == nil || status == "active" }
}

// One person's part of the bill.
struct HBShare: Codable, Identifiable, Equatable {
    let id: String
    let userId: String
    let displayName: String
    let amountCents: Int
    let currency: String
    let status: String

    var paid: Bool { status == "paid" || status == "settled" }
    var amount: Double { Double(amountCents) / 100 }
}

// The party's checkout: "demo" splits it and everyone pays their share in the app;
// "shopify" has one person pay at the store and the others pay them back.
struct HBCheckout: Codable, Equatable {
    var mode: String
    var shares: [HBShare]?
    var payerId: String?
    var paid: Bool?

    init(mode: String, shares: [HBShare]?, payerId: String? = nil, paid: Bool?) {
        self.mode = mode; self.shares = shares; self.payerId = payerId; self.paid = paid
    }

    // The server sends payerId "" until someone has said they'll pay.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        mode = try c.decode(String.self, forKey: .mode)
        shares = try c.decodeIfPresent([HBShare].self, forKey: .shares)
        let payer = try c.decodeIfPresent(String.self, forKey: .payerId)
        payerId = payer?.isEmpty == false ? payer : nil
        paid = try c.decodeIfPresent(Bool.self, forKey: .paid)
    }

    var started: Bool { !(shares ?? []).isEmpty }
    var atStore: Bool { mode == "shopify" }
}

struct HBCart: Codable {
    let id: String
    let vendorId: String
    var hostUserId: String?
    var sessionName: String?
    var status: String?
    var participants: [HBParticipant]?
    var items: [HBItem]?
}

struct HBInvite: Codable {
    let id: String
    let inviteCode: String
    var status: String?
}

struct HBVendor: Decodable {
    let id: String
    var name: String?
}

enum HBMoney {
    static func format(_ amount: Double, _ currency: String?) -> String {
        amount.formatted(.currency(code: (currency?.isEmpty == false ? currency! : "USD")))
    }
}

// MARK: Token

// The HeyBuddy sign-in token lives in the Keychain, not UserDefaults.
enum HBTokenStore {
    private static let service = "com.verichainx.app.heybuddy"
    private static let account = "token"

    static func load() -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: account, kSecReturnData as String: true]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func save(_ token: String?) {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: account]
        SecItemDelete(q as CFDictionary)
        guard let token else { return }
        var add = q
        add[kSecValueData as String] = Data(token.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(add as CFDictionary, nil)
    }
}

// MARK: REST

// The store ships physical goods, so the party has to say where the order goes before it can pay.
struct HBNeedsAddress: LocalizedError {
    var errorDescription: String? { "Add a delivery address first." }
}

struct HBAddress: Codable, Equatable {
    var name = ""
    var line1 = ""
    var line2 = ""
    var city = ""
    var province = ""
    var country = ""
    var postcode = ""
    var phone = ""

    var complete: Bool { [name, line1, city, country].allSatisfy { !$0.trimmingCharacters(in: .whitespaces).isEmpty } }
}

struct HBUnauthorized: LocalizedError {
    var errorDescription: String? { "Your HeyBuddy sign-in has expired. Sign in again." }
}

enum HBClient {
    private static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 30
        return URLSession(configuration: c)
    }()

    // Shared-cart answers come as {"success":true,"data":...}; auth and vendor answers are bare.
    private struct Envelope<T: Decodable>: Decodable { let data: T }

    static func call<T: Decodable>(
        _ method: String, _ path: String, query: [URLQueryItem] = [], body: [String: Any]? = nil,
        token: String?, wrapped: Bool = true, as: T.Type = T.self
    ) async throws -> T {
        var url = HeyBuddy.api.appending(path: path)
        if !query.isEmpty { url.append(queryItems: query) }
        var req = URLRequest(url: url)
        req.httpMethod = method
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: req)
        } catch {
            throw APIError(message: "Couldn't reach HeyBuddy. Check your connection and try again.")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401, token != nil, !path.hasPrefix("auth/") { throw HBUnauthorized() }
        guard (200..<300).contains(status) else {
            if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               obj["code"] as? String == "delivery_address_required" { throw HBNeedsAddress() }
            throw APIError(message: message(from: data, status: status))
        }
        do {
            if wrapped { return try JSONDecoder().decode(Envelope<T>.self, from: data).data }
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIError(message: "HeyBuddy sent an answer this version of the app can't read. Update the app and try again.")
        }
    }

    // Errors come as {"error":"...","details":"..."} or {"error":{"code","message"}}.
    private static func message(from data: Data, status: Int) -> String {
        if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let d = obj["details"] as? String, !d.isEmpty { return d }
            if let e = obj["error"] as? String, !e.isEmpty { return e }
            if let e = obj["error"] as? [String: Any], let m = e["message"] as? String { return m }
            if let m = obj["message"] as? String { return m }
        }
        return "Something went wrong (\(status)). Try again."
    }

    // MARK: Calls

    static func login(email: String, password: String) async throws -> HBAuth {
        try await call("POST", "auth/login", body: ["email": email, "password": password], token: nil, wrapped: false)
    }

    static func register(email: String, password: String, name: String) async throws -> HBAuth {
        try await call("POST", "auth/register", body: ["email": email, "password": password, "displayName": name], token: nil, wrapped: false)
    }

    static func me(token: String) async throws -> HBUser {
        try await call("GET", "auth/me", token: token, wrapped: false)
    }

    private struct Deleted: Decodable { let deleted: Bool }
    private struct Created: Decodable { let id: String }

    // Deletes the account and the personal data tied to it (App Store guideline 5.1.1(v)).
    static func deleteAccount(token: String) async throws {
        let _: Deleted = try await call("DELETE", "users/me", token: token, wrapped: false)
    }

    // Sends a chat message, or the fact someone was blocked, to HeyBuddy for review. Chat isn't
    // stored on the server, so the report carries its own copy of the message.
    static func report(user: String?, cart: String, messageID: String?, content: String?, blocked: Bool, token: String) async throws {
        var body: [String: Any] = ["sharedCartId": cart, "reason": blocked ? "blocked" : "reported", "blocked": blocked]
        if let user { body["reportedUserId"] = user }
        if let messageID { body["messageId"] = messageID }
        if let content { body["content"] = content }
        let _: Created = try await call("POST", "reports", body: body, token: token, wrapped: false)
    }

    private struct VendorList: Decodable { let vendors: [HBVendor] }

    static func firstVendor(token: String) async throws -> HBVendor {
        let list: VendorList = try await call("GET", "vendors", query: [.init(name: "limit", value: "1")], token: token, wrapped: false)
        guard let v = list.vendors.first else { throw APIError(message: "No store is connected to HeyBuddy yet.") }
        return v
    }

    static func createCart(name: String, host: String, vendorID: String, token: String) async throws -> HBCart {
        try await call("POST", "shared-carts", query: [.init(name: "vendorId", value: vendorID)],
                       body: ["sessionName": name, "hostDisplayName": host], token: token)
    }

    static func cart(_ id: String, token: String) async throws -> HBCart {
        try await call("GET", "shared-carts/\(id)", token: token)
    }

    static func participants(_ id: String, token: String) async throws -> [HBParticipant] {
        try await call("GET", "shared-carts/\(id)/participants", token: token, as: [HBParticipant]?.self) ?? []
    }

    static func invites(_ id: String, token: String) async throws -> [HBInvite] {
        try await call("GET", "shared-carts/\(id)/invites", token: token, as: [HBInvite]?.self) ?? []
    }

    static func createInvite(_ id: String, token: String) async throws -> HBInvite {
        try await call("POST", "shared-carts/\(id)/invites", body: ["expiresIn": 24], token: token)
    }

    private struct Joined: Decodable { let sharedCartId: String }

    // Returns the cart id the code belongs to.
    static func accept(code: String, name: String, token: String) async throws -> String {
        let p: Joined = try await call("POST", "invites/\(code)/accept", body: ["displayName": name], token: token)
        return p.sharedCartId
    }

    static func leave(_ id: String, token: String) async throws {
        let _: EmptyData? = try? await call("POST", "shared-carts/\(id)/leave", token: token, as: EmptyData?.self)
    }

    private struct ProductList: Decodable { let products: [HBProduct]? }

    static func products(vendorID: String, token: String) async throws -> [HBProduct] {
        let list: ProductList = try await call("GET", "vendors/\(vendorID)/sync/products",
                                               query: [.init(name: "limit", value: "100"), .init(name: "offset", value: "0")],
                                               token: token, wrapped: false)
        return list.products ?? []
    }

    static func addItem(cart: String, productID: String, token: String) async throws -> HBItem {
        try await call("POST", "shared-carts/\(cart)/items", body: ["productId": productID, "quantity": 1], token: token)
    }

    static func setQuantity(cart: String, item: String, quantity: Int, token: String) async throws {
        let _: EmptyData? = try await call("PUT", "shared-carts/\(cart)/items/\(item)/quantity", body: ["quantity": quantity], token: token, as: EmptyData?.self)
    }

    static func removeItem(cart: String, item: String, token: String) async throws {
        let _: EmptyData? = try await call("DELETE", "shared-carts/\(cart)/items/\(item)", token: token, as: EmptyData?.self)
    }

    // MARK: Split the bill (shared-carts/:id/checkout)

    static func checkout(_ cart: String, token: String) async throws -> HBCheckout {
        try await call("GET", "shared-carts/\(cart)/checkout", token: token)
    }

    static func startCheckout(_ cart: String, token: String) async throws -> HBCheckout {
        try await call("POST", "shared-carts/\(cart)/checkout/start", token: token)
    }

    // Demo store: marks your share paid. A Shopify store is paid at its own checkout instead.
    static func payShare(_ cart: String, token: String) async throws {
        let _: EmptyData? = try await call("POST", "shared-carts/\(cart)/checkout/confirm", token: token, as: EmptyData?.self)
    }

    static func cancelCheckout(_ cart: String, token: String) async throws {
        let _: EmptyData? = try await call("POST", "shared-carts/\(cart)/checkout/cancel", token: token, as: EmptyData?.self)
    }

    private struct StoreCheckout: Decodable { let checkoutUrl: String }

    // Shopify store: you pay the whole order at the store, and friends pay you back their share.
    static func payAtStore(_ cart: String, token: String) async throws -> URL? {
        let r: StoreCheckout = try await call("POST", "shared-carts/\(cart)/checkout/pay", token: token)
        return URL(string: r.checkoutUrl)
    }

    static func settleShare(_ cart: String, user: String, token: String) async throws -> HBCheckout {
        try await call("POST", "shared-carts/\(cart)/checkout/shares/\(user)/settle", token: token)
    }

    private struct AddressState: Decodable { let required: Bool; let address: HBAddress? }

    static func deliveryAddress(_ cart: String, token: String) async throws -> (required: Bool, address: HBAddress?) {
        let r: AddressState = try await call("GET", "shared-carts/\(cart)/delivery-address", token: token)
        return (r.required, r.address)
    }

    static func saveDeliveryAddress(_ cart: String, _ a: HBAddress, token: String) async throws {
        let body: [String: Any] = ["name": a.name, "line1": a.line1, "line2": a.line2, "city": a.city,
                                   "province": a.province, "country": a.country, "postcode": a.postcode, "phone": a.phone]
        let _: EmptyData? = try await call("PUT", "shared-carts/\(cart)/delivery-address", body: body, token: token, as: EmptyData?.self)
    }

    // Anything we don't need to read back.
    struct EmptyData: Decodable {}
}

// MARK: WebSocket

// The party's live channel: wss://<host>/ws?token=&sessionId=<cartId>&vendorId=.
// Every message is {"type","userId"?,"data":{...}}. No Origin header is sent, which the server allows.
final class HBPartySocket: @unchecked Sendable {
    private var task: URLSessionWebSocketTask?
    private var closed = false
    private let onMessage: @Sendable (String, String?, [String: Any]) -> Void
    private let onState: @Sendable (Bool) -> Void

    init(onMessage: @escaping @Sendable (String, String?, [String: Any]) -> Void, onState: @escaping @Sendable (Bool) -> Void) {
        self.onMessage = onMessage
        self.onState = onState
    }

    func connect(token: String, cartID: String, vendorID: String) {
        closed = false
        var c = URLComponents(url: HeyBuddy.baseURL.appending(path: "ws"), resolvingAgainstBaseURL: false)!
        c.scheme = c.scheme == "http" ? "ws" : "wss"
        c.queryItems = [.init(name: "token", value: token), .init(name: "sessionId", value: cartID), .init(name: "vendorId", value: vendorID)]
        let t = URLSession.shared.webSocketTask(with: c.url!)
        task = t
        t.resume()
        onState(true)
        receive(t, token: token, cartID: cartID, vendorID: vendorID)
    }

    private func receive(_ t: URLSessionWebSocketTask, token: String, cartID: String, vendorID: String) {
        t.receive { [weak self] result in
            guard let self, t === self.task else { return }
            switch result {
            case .success(let msg):
                var data: Data?
                switch msg {
                case .string(let s): data = Data(s.utf8)
                case .data(let d): data = d
                @unknown default: break
                }
                if let data, let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let type = obj["type"] as? String {
                    self.onMessage(type, obj["userId"] as? String, obj["data"] as? [String: Any] ?? [:])
                }
                self.receive(t, token: token, cartID: cartID, vendorID: vendorID)
            case .failure:
                self.onState(false)
                guard !self.closed else { return }
                // Reconnect after a short pause (network change, server restart).
                DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
                    guard let self, !self.closed else { return }
                    self.connect(token: token, cartID: cartID, vendorID: vendorID)
                }
            }
        }
    }

    func send(_ type: String, _ data: [String: Any]) {
        let msg: [String: Any] = ["type": type, "data": data, "timestamp": ISO8601DateFormatter().string(from: .now)]
        guard let d = try? JSONSerialization.data(withJSONObject: msg), let s = String(data: d, encoding: .utf8) else { return }
        task?.send(.string(s)) { _ in }
    }

    func close() {
        closed = true
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
    }
}
