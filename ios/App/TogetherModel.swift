import Foundation
import Observation

// The signed-in HeyBuddy account and which party you're in.
@MainActor
@Observable
final class TogetherSession {
    private(set) var token: String? = HBTokenStore.load()
    private(set) var user: HBUser?
    var busy = false
    var error: String?
    // The party to reopen when the app comes back.
    var cartID: String? = UserDefaults.standard.string(forKey: "hb.cartID") {
        didSet { UserDefaults.standard.set(cartID, forKey: "hb.cartID") }
    }

    var signedIn: Bool { token != nil }

    init() {
        #if DEBUG
        // `-hbReset YES` starts signed out with no party, for UI tests.
        if UserDefaults.standard.bool(forKey: "hbReset") {
            HBTokenStore.save(nil)
            UserDefaults.standard.removeObject(forKey: "hb.payback")
            token = nil
            cartID = nil
        }
        #endif
    }

    func restore() async {
        guard let token, user == nil else { return }
        do {
            user = try await HBClient.me(token: token)
        } catch is HBUnauthorized {
            signOut()
        } catch let e as APIError where e.message.localizedCaseInsensitiveContains("token") {
            signOut()
        } catch {
            // Offline: keep the token and try again later.
        }
    }

    func signIn(email: String, password: String, name: String?) async {
        await run {
            let auth = if let name {
                try await HBClient.register(email: email, password: password, name: name)
            } else {
                try await HBClient.login(email: email, password: password)
            }
            HBTokenStore.save(auth.token)
            self.token = auth.token
            self.user = auth.user
        }
    }

    /// Deletes the account on the server, then signs out. Returns false and sets `error` if it failed.
    func deleteAccount() async -> Bool {
        guard let token else { return false }
        busy = true
        defer { busy = false }
        do {
            try await HBClient.deleteAccount(token: token)
        } catch let e as APIError {
            error = e.message
            return false
        } catch is HBUnauthorized {
            // The account is already gone or the session expired: nothing left to delete here.
        } catch {
            self.error = "The account couldn't be deleted. Please try again."
            return false
        }
        Blocked.clear()
        signOut()
        return true
    }

    func signOut() {
        HBTokenStore.save(nil)
        token = nil
        user = nil
        cartID = nil
    }

    func startParty(named name: String) async {
        guard let token, let user else { return }
        await run {
            let vendor = try await HBClient.firstVendor(token: token)
            let cart = try await HBClient.createCart(name: name, host: user.displayName, vendorID: vendor.id, token: token)
            self.cartID = cart.id
        }
    }

    func join(code: String) async {
        guard let token, let user else { return }
        let code = code.uppercased().filter { $0.isLetter || $0.isNumber }
        guard code.count >= 6 else {
            error = "Party codes are 8 letters and numbers."
            return
        }
        await run { self.cartID = try await HBClient.accept(code: code, name: user.displayName, token: token) }
    }

    private func run(_ work: () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await work()
        } catch is HBUnauthorized {
            signOut()
            error = HBUnauthorized().errorDescription
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct ChatLine: Identifiable, Equatable {
    let id: String
    let sender: String
    let senderID: String?
    let text: String
    var product: HBProduct?
    var mine: Bool
}

// One open party: the cart, who's in it, the chat, and the live connection.
@MainActor
@Observable
final class PartyModel {
    let cartID: String
    private let token: String
    let me: HBUser

    var cart: HBCart?
    var items: [HBItem] = []
    var participants: [HBParticipant] = []
    var chat: [ChatLine] = []
    var inviteCode: String?
    var live = false
    var error: String?
    var unauthorized = false
    var catalog: [HBProduct] = []
    var catalogLoading = false
    var checkout: HBCheckout?
    var paying = false
    var needsAddress = false
    // Pay-back details people in the party have shared, by user id. Kept per party on this phone,
    // since chat isn't saved on the server.
    var paybacks: [String: PaybackHandles] = [:] {
        didSet { UserDefaults.standard.set(try? JSONEncoder().encode(paybacks), forKey: "hb.paybacks.\(cartID)") }
    }

    @ObservationIgnored private var socket: HBPartySocket?
    @ObservationIgnored private var isDemo = false

    init(cartID: String, token: String, me: HBUser) {
        self.cartID = cartID
        self.token = token
        self.me = me
        if let d = UserDefaults.standard.data(forKey: "hb.paybacks.\(cartID)"),
           let p = try? JSONDecoder().decode([String: PaybackHandles].self, from: d) { paybacks = p }
    }

    var isHost: Bool { cart?.hostUserId == me.id }
    var activeItems: [HBItem] { items.filter(\.isActive) }
    var activePeople: [HBParticipant] { participants.filter(\.isActive) }
    var total: Double { activeItems.reduce(0) { $0 + $1.totalPrice } }
    var currency: String? { activeItems.first?.currency }
    var completed: Bool { cart?.status == "completed" }
    var myShare: HBShare? { checkout?.shares?.first { $0.userId == me.id } }
    var paidCount: Int { checkout?.shares?.filter(\.paid).count ?? 0 }
    var payer: HBShare? { checkout?.shares?.first { $0.userId == checkout?.payerId } }
    var iAmPayer: Bool { checkout?.payerId == me.id }
    // A store order that has been paid: everyone but the payer now owes them.
    var storePaid: Bool { checkout?.atStore == true && checkout?.paid == true }

    func open() async {
        guard !isDemo else { return }
        await attempt {
            let cart = try await HBClient.cart(self.cartID, token: self.token)
            self.cart = cart
            self.items = cart.items ?? []
            self.participants = cart.participants ?? []
            if self.socket == nil { self.connect(vendorID: cart.vendorId) }
            await self.loadCheckout()
            await self.loadInvite()
        }
    }

    func close() {
        socket?.close()
        socket = nil
    }

    private func connect(vendorID: String) {
        let s = HBPartySocket(
            onMessage: { [weak self] type, userID, data in
                Task { @MainActor in self?.handle(type, userID, data) }
            },
            onState: { [weak self] up in
                Task { @MainActor in self?.live = up }
            })
        socket = s
        s.connect(token: token, cartID: cartID, vendorID: vendorID)
    }

    private func loadInvite() async {
        guard let invites = try? await HBClient.invites(cartID, token: token) else { return }
        if let open = invites.first(where: { $0.status == "pending" || $0.status == "accepted" }) {
            inviteCode = open.inviteCode
        } else if isHost, let fresh = try? await HBClient.createInvite(cartID, token: token) {
            inviteCode = fresh.inviteCode
        }
    }

    // MARK: Live updates

    private func handle(_ type: String, _ userID: String?, _ data: [String: Any]) {
        switch type {
        case "item_added", "item_updated", "quantity_changed", "item_voted":
            if let item = decode(HBItem.self, data["item"]) { upsert(item) }
        case "item_removed":
            if let item = decode(HBItem.self, data["item"]) {
                items.removeAll { $0.id == item.id }
            } else if let id = data["itemId"] as? String {
                items.removeAll { $0.id == id }
            }
        case "user_joined", "user_left":
            Task { await refreshPeople() }
        case "session_completed":
            cart?.status = "completed"
        case "chat_message":
            guard let m = data["message"] as? [String: Any], let text = m["content"] as? String else { return }
            let meta = m["metadata"] as? [String: Any]
            let sender = m["senderId"] as? String ?? userID
            switch meta?["kind"] as? String {
            case "payback":
                if let sender, let h = meta?["handles"] as? [String: Any] { paybacks[sender] = PaybackHandles(h) }
            case "payback_request":
                // Someone missed the payer's details; the payer's app answers for them.
                if iAmPayer, storePaid, !PaybackHandles.mine.isEmpty { sharePaybackDetails() }
            default:
                break
            }
            var product: HBProduct?
            if let pid = meta?["productId"] as? String, let title = meta?["productTitle"] as? String {
                product = HBProduct(id: pid, title: title, price: meta?["productPrice"] as? Double ?? 0,
                                    currency: nil, images: (meta?["productImage"] as? String).map { [$0] })
            }
            if let sender, Blocked.contains(sender) { return }
            let line = ChatLine(id: m["id"] as? String ?? UUID().uuidString, sender: m["senderName"] as? String ?? "Someone",
                                senderID: m["senderId"] as? String ?? userID, text: text, product: product, mine: false)
            if !chat.contains(where: { $0.id == line.id }) { chat.append(line) }
        case "checkout_completed":
            cart?.status = "completed"
            Task { await loadCheckout() }
        case "checkout_started", "checkout_voided", "checkout_share_paid", "checkout_share_settled", "checkout_paying":
            Task { await loadCheckout() }
        default:
            break
        }
    }

    private func upsert(_ item: HBItem) {
        guard item.isActive else {
            items.removeAll { $0.id == item.id }
            return
        }
        var item = item
        if let i = items.firstIndex(where: { $0.id == item.id }) {
            // Keep the product we already have if the update didn't carry one.
            if item.shownProduct == nil { item.product = items[i].product }
            items[i] = item
        } else {
            if item.shownProduct == nil { item.product = catalog.first { $0.id == item.productId } }
            items.append(item)
        }
    }

    private func decode<T: Decodable>(_: T.Type, _ value: Any?) -> T? {
        guard let value, JSONSerialization.isValidJSONObject(value),
              let d = try? JSONSerialization.data(withJSONObject: value) else { return nil }
        return try? JSONDecoder().decode(T.self, from: d)
    }

    private func refreshPeople() async {
        if let p = try? await HBClient.participants(cartID, token: token) { participants = p }
    }

    // MARK: Actions

    func loadCatalog() async {
        guard catalog.isEmpty, let vendor = cart?.vendorId else { return }
        catalogLoading = true
        defer { catalogLoading = false }
        await attempt { self.catalog = try await HBClient.products(vendorID: vendor, token: self.token) }
    }

    func add(_ product: HBProduct) async {
        if isDemo {
            items.append(HBItem(id: UUID().uuidString, productId: product.id, quantity: 1, unitPrice: product.price,
                                totalPrice: product.price, currency: "USD", addedByUserId: me.id, product: product))
            return
        }
        await attempt {
            var item = try await HBClient.addItem(cart: self.cartID, productID: product.id, token: self.token)
            if item.shownProduct == nil { item.product = product }
            self.upsert(item)
        }
    }

    func setQuantity(_ item: HBItem, _ quantity: Int) async {
        guard quantity >= 1 else { return await remove(item) }
        if let i = items.firstIndex(where: { $0.id == item.id }) {
            items[i].quantity = quantity
            items[i].totalPrice = items[i].unitPrice * Double(quantity)
        }
        await attempt { try await HBClient.setQuantity(cart: self.cartID, item: item.id, quantity: quantity, token: self.token) }
    }

    func remove(_ item: HBItem) async {
        items.removeAll { $0.id == item.id }
        await attempt { try await HBClient.removeItem(cart: self.cartID, item: item.id, token: self.token) }
    }

    func send(_ text: String, product: HBProduct? = nil, meta extra: [String: Any]? = nil) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || product != nil else { return }
        let id = UUID().uuidString
        var message: [String: Any] = [
            "id": id, "senderId": me.id, "senderName": me.displayName,
            "content": text.isEmpty ? "Look at this" : text,
            "type": product == nil ? "text" : "product_share",
            "timestamp": ISO8601DateFormatter().string(from: .now), "reactions": [Any](),
        ]
        if let product {
            var meta: [String: Any] = ["productId": product.id, "productTitle": product.title, "productPrice": product.price]
            if let img = product.images?.first { meta["productImage"] = img }
            message["metadata"] = meta
        }
        if let extra { message["metadata"] = extra }
        socket?.send("chat_message", ["message": message, "sessionId": cartID])
        chat.append(ChatLine(id: id, sender: me.displayName, senderID: me.id, text: message["content"] as! String,
                             product: product, mine: true))
    }

    // MARK: Report and block

    /// Sends a message to HeyBuddy for review.
    func report(_ line: ChatLine) async -> Bool {
        guard !isDemo else { return true }
        do {
            try await HBClient.report(user: line.senderID, cart: cartID, messageID: line.id, content: line.text, blocked: false, token: token)
            return true
        } catch {
            self.error = "The report couldn't be sent. Check your connection and try again."
            return false
        }
    }

    /// Hides everything from this person on this phone, and tells HeyBuddy they were blocked.
    func block(_ line: ChatLine) async {
        guard let id = line.senderID else { return }
        Blocked.add(id)
        chat.removeAll { $0.senderID == id }
        guard !isDemo else { return }
        try? await HBClient.report(user: id, cart: cartID, messageID: line.id, content: line.text, blocked: true, token: token)
    }

    // MARK: Split the bill

    func loadCheckout() async {
        guard !isDemo else { return }
        if let c = try? await HBClient.checkout(cartID, token: token) { checkout = c }
        if storePaid { cart?.status = "completed" }
        // The first time the payer's app sees the store has been paid, it tells the party how to pay them back.
        let key = "hb.paybackShared.\(cartID)"
        if storePaid, iAmPayer, !PaybackHandles.mine.isEmpty, !UserDefaults.standard.bool(forKey: key) {
            UserDefaults.standard.set(true, forKey: key)
            sharePaybackDetails()
        }
    }

    // MARK: Paying the store, and paying the payer back

    func sharePaybackDetails() {
        let mine = PaybackHandles.mine
        guard !mine.isEmpty, live else { return }
        paybacks[me.id] = mine
        send("I paid the store for our order 🎉 Pay me back your share: \(mine.summary)",
             meta: ["kind": "payback", "handles": mine.dictionary])
    }

    func askForPaybackDetails() {
        guard let payer else { return }
        send("\(payer.displayName), how do I pay you back?", meta: ["kind": "payback_request"])
    }

    func toldPaidBack(with method: String) {
        guard let share = myShare, let payer else { return }
        send("I've paid you back \(HBMoney.format(share.amount, share.currency.uppercased())) with \(method), \(payer.displayName) 👍")
    }

    func loadAddress() async -> HBAddress? {
        (try? await HBClient.deliveryAddress(cartID, token: token))?.address
    }

    func saveAddress(_ a: HBAddress) async -> Bool {
        var ok = false
        await attempt {
            try await HBClient.saveDeliveryAddress(self.cartID, a, token: self.token)
            ok = true
        }
        if ok {
            needsAddress = false
            await startCheckout()
        }
        return ok
    }

    func startCheckout() async {
        if isDemo {
            demoSplit()
            return
        }
        error = nil
        do {
            checkout = try await HBClient.startCheckout(cartID, token: token)
        } catch is HBNeedsAddress {
            needsAddress = true
        } catch is HBUnauthorized {
            unauthorized = true
        } catch {
            self.error = error.localizedDescription
        }
    }

    func payMyShare() async {
        paying = true
        defer { paying = false }
        if isDemo {
            demoPay(me.id)
            return
        }
        await attempt {
            try await HBClient.payShare(self.cartID, token: self.token)
            self.checkout = try await HBClient.checkout(self.cartID, token: self.token)
            if self.checkout?.paid == true { self.cart?.status = "completed" }
        }
    }

    // A Shopify store: you pay the whole order at its checkout.
    func payAtStore() async -> URL? {
        var url: URL?
        paying = true
        defer { paying = false }
        await attempt { url = try await HBClient.payAtStore(self.cartID, token: self.token) }
        await loadCheckout()
        return url
    }

    func settle(_ share: HBShare) async {
        await attempt { self.checkout = try await HBClient.settleShare(self.cartID, user: share.userId, token: self.token) }
    }

    func cancelCheckout() async {
        if isDemo {
            checkout?.shares = []
            return
        }
        await attempt {
            try await HBClient.cancelCheckout(self.cartID, token: self.token)
            self.checkout = try await HBClient.checkout(self.cartID, token: self.token)
        }
    }

    func leave() async {
        close()
        try? await HBClient.leave(cartID, token: token)
    }

    private func attempt(_ work: () async throws -> Void) async {
        error = nil
        do {
            try await work()
        } catch is HBUnauthorized {
            unauthorized = true
        } catch {
            self.error = error.localizedDescription
        }
    }
}

extension PartyModel {
    static var demoMode: Bool {
        #if DEBUG
        UserDefaults.standard.bool(forKey: "demoParty")
        #else
        false
        #endif
    }
}

extension PartyModel {
    // The demo party's split, worked out here the way the server does it: equal shares, the remainder to the first.
    fileprivate func demoSplit() {
        let people = activePeople
        let cents = Int((total * 100).rounded())
        guard !people.isEmpty, cents > 0 else { return }
        let each = cents / people.count
        checkout = HBCheckout(mode: "demo", shares: people.enumerated().map { i, p in
            HBShare(id: p.id, userId: p.userId ?? p.id, displayName: p.displayName,
                    amountCents: each + (i == 0 ? cents - each * people.count : 0), currency: currency ?? "USD", status: "pending")
        }, paid: false)
    }

    fileprivate func demoPay(_ user: String) {
        guard var c = checkout, var shares = c.shares, let i = shares.firstIndex(where: { $0.userId == user }) else { return }
        let s = shares[i]
        shares[i] = HBShare(id: s.id, userId: s.userId, displayName: s.displayName, amountCents: s.amountCents, currency: s.currency, status: "paid")
        c.shares = shares
        c.paid = shares.allSatisfy(\.paid)
        checkout = c
        if c.paid == true { cart?.status = "completed" }
    }
}

#if DEBUG
// `-demoParty YES` shows a filled-in party without a server, for App Store screenshots and the preview video.
// It uses HeyBuddy's own demo catalog (services/seed.go in heybuddy-shoptogether).
extension PartyModel {

    static func demo() -> PartyModel {
        func img(_ id: String) -> [String] { ["https://images.unsplash.com/\(id)?w=800&q=80"] }
        let catalog = [
            HBProduct(id: "p1", title: "Studio Wireless Headphones", price: 249, currency: "USD", images: img("photo-1505740420928-5e560c06d30e")),
            HBProduct(id: "p2", title: "Everyday Runner Sneakers", price: 120, currency: "USD", images: img("photo-1542291026-7eec264c27ff")),
            HBProduct(id: "p3", title: "Compact Espresso Machine", price: 389, currency: "USD", images: img("photo-1517668808822-9ebb02f2a0e6")),
            HBProduct(id: "p4", title: "Weekender Backpack", price: 165, currency: "USD", images: img("photo-1553062407-98eeb64c6a62")),
            HBProduct(id: "p5", title: "Field Watch, Sand", price: 310, currency: "USD", images: img("photo-1524592094714-0f0654e20314")),
            HBProduct(id: "p6", title: "Portable Party Speaker", price: 95, currency: "USD", images: img("photo-1608043152269-423dbba4e7e1")),
        ]
        let me = HBUser(id: "u1", email: "you@example.com", displayName: "Sam")
        let m = PartyModel(cartID: "demo", token: "", me: me)
        m.isDemo = true
        m.live = true
        m.inviteCode = "K7QM4RTX"
        m.catalog = catalog
        m.cart = HBCart(id: "demo", vendorId: "v1", hostUserId: "u1", sessionName: "Road trip gear", status: "active")
        m.participants = [
            HBParticipant(id: "a", userId: "u1", displayName: "Sam", role: "host", status: "active"),
            HBParticipant(id: "b", userId: "u2", displayName: "Lerato", role: "participant", status: "active"),
            HBParticipant(id: "c", userId: "u3", displayName: "Josh", role: "participant", status: "active"),
            HBParticipant(id: "d", userId: "u4", displayName: "Aisha", role: "participant", status: "active"),
        ]
        func item(_ p: HBProduct, _ q: Int, by: String) -> HBItem {
            HBItem(id: "i" + p.id, productId: p.id, quantity: q, unitPrice: p.price, totalPrice: p.price * Double(q),
                   currency: "USD", addedByUserId: by, product: p)
        }
        m.items = [item(catalog[5], 1, by: "u2"), item(catalog[3], 2, by: "u1"), item(catalog[1], 1, by: "u3")]
        m.chat = [
            ChatLine(id: "c1", sender: "Lerato", senderID: "u2", text: "Found a speaker for the car 🎶", product: catalog[5], mine: false),
            ChatLine(id: "c2", sender: "Sam", senderID: "u1", text: "Yes! Added two backpacks too", mine: true),
            ChatLine(id: "c3", sender: "Josh", senderID: "u3", text: "Can we split the bill four ways?", mine: false),
            ChatLine(id: "c4", sender: "Aisha", senderID: "u4", text: "Already on it, checkout splits it for us", mine: false),
        ]
        return m
    }
}
#endif

/// People this shopper has blocked in party chat, kept on the phone.
enum Blocked {
    private static let key = "hb.blocked"
    static func contains(_ id: String) -> Bool { all.contains(id) }
    static func add(_ id: String) { UserDefaults.standard.set(Array(all.union([id])), forKey: key) }
    static func clear() { UserDefaults.standard.removeObject(forKey: key) }
    private static var all: Set<String> { Set(UserDefaults.standard.stringArray(forKey: key) ?? []) }
}
