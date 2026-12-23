import Foundation
import Security

// What the server counts AI use against (see /api/usage on the web app): a random id for this
// iPhone, and with HeyBuddy Plus the App Store's signed proof of the subscription. Both live in a
// Keychain group the share extension also reads, so "Check with HeyBuddy" uses the same plan.
enum Plan {
    static let accessGroup = "2AC94ZKC28.com.verichainx.app.shared"

    // Kept in the Keychain, so it survives deleting and reinstalling the app.
    static var deviceID: String {
        if let id = read("deviceID") { return id }
        let id = UUID().uuidString
        write("deviceID", id)
        return id
    }

    // The App Store's signed transaction for the active HeyBuddy Plus subscription, or nil.
    static var plusToken: String? {
        get { read("plusToken") }
        set {
            if let newValue { write("plusToken", newValue) } else { delete("plusToken") }
        }
    }

    static func sign(_ req: inout URLRequest) {
        req.setValue(deviceID, forHTTPHeaderField: "x-hb-device")
        if let plusToken { req.setValue(plusToken, forHTTPHeaderField: "x-hb-plus") }
    }

    // MARK: Keychain

    private static func query(_ key: String, group: Bool) -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.verichainx.app.plan",
            kSecAttrAccount as String: key,
        ]
        if group { q[kSecAttrAccessGroup as String] = accessGroup }
        return q
    }

    private static func read(_ key: String) -> String? {
        // The shared group first; builds without the Keychain entitlement (the simulator, some tests) fall back.
        for group in [true, false] {
            var q = query(key, group: group)
            q[kSecReturnData as String] = true
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            var out: AnyObject?
            if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data {
                return String(data: data, encoding: .utf8)
            }
        }
        return nil
    }

    private static func write(_ key: String, _ value: String) {
        delete(key)
        for group in [true, false] {
            var q = query(key, group: group)
            q[kSecValueData as String] = Data(value.utf8)
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            if SecItemAdd(q as CFDictionary, nil) == errSecSuccess { return }
        }
    }

    private static func delete(_ key: String) {
        for group in [true, false] { SecItemDelete(query(key, group: group) as CFDictionary) }
    }
}

extension Notification.Name {
    // Posted with the server's message when a usage limit is reached; the app shows HeyBuddy Plus.
    static let hbLimitReached = Notification.Name("hbLimitReached")
}
