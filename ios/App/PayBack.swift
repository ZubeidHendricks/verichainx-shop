import Foundation

// How friends pay back the person who paid the store for the party's order.
// HeyBuddy never holds the money: each link opens the payer's own PayPal, Venmo or Cash App
// with the amount filled in, and PayShap (South Africa) is paid from the friend's banking app.
struct PaybackHandles: Codable, Equatable {
    var paypal = ""   // PayPal.Me name
    var venmo = ""    // Venmo username (US)
    var cashApp = ""  // Cash App $cashtag (US and UK)
    var payShap = ""  // PayShap ShapID, usually a phone number (South Africa)

    var isEmpty: Bool { [paypal, venmo, cashApp, payShap].allSatisfy(\.isEmpty) }

    // Accepts what people paste: "@sam", "$sam", "paypal.me/sam", "https://venmo.com/u/sam".
    var cleaned: PaybackHandles {
        func name(_ s: String) -> String {
            var t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if let slash = t.lastIndex(of: "/") { t = String(t[t.index(after: slash)...]) }
            t = t.trimmingCharacters(in: CharacterSet(charactersIn: "@$"))
            return String(t.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) || "._-".unicodeScalars.contains($0) }.map(Character.init))
        }
        let shap = String(payShap.filter { $0.isNumber || $0 == "+" || $0.isLetter || $0 == "@" })
        return PaybackHandles(paypal: name(paypal), venmo: name(venmo), cashApp: name(cashApp), payShap: shap)
    }

    // One line for the party chat.
    var summary: String {
        var parts: [String] = []
        if !paypal.isEmpty { parts.append("PayPal paypal.me/\(paypal)") }
        if !venmo.isEmpty { parts.append("Venmo @\(venmo)") }
        if !cashApp.isEmpty { parts.append("Cash App $\(cashApp)") }
        if !payShap.isEmpty { parts.append("PayShap \(payShap)") }
        return parts.joined(separator: " · ")
    }

    var dictionary: [String: String] { ["paypal": paypal, "venmo": venmo, "cashApp": cashApp, "payShap": payShap] }

    init(paypal: String = "", venmo: String = "", cashApp: String = "", payShap: String = "") {
        self.paypal = paypal; self.venmo = venmo; self.cashApp = cashApp; self.payShap = payShap
    }

    init(_ d: [String: Any]) {
        self.init(paypal: d["paypal"] as? String ?? "", venmo: d["venmo"] as? String ?? "",
                  cashApp: d["cashApp"] as? String ?? "", payShap: d["payShap"] as? String ?? "")
        self = cleaned
    }

    // Your own details, kept on this phone.
    static var mine: PaybackHandles {
        get {
            guard let d = UserDefaults.standard.data(forKey: "hb.payback"),
                  let h = try? JSONDecoder().decode(PaybackHandles.self, from: d) else { return PaybackHandles() }
            return h
        }
        set { UserDefaults.standard.set(try? JSONEncoder().encode(newValue.cleaned), forKey: "hb.payback") }
    }

    func links(amount: Double, currency: String, note: String) -> [PaybackLink] {
        let cur = currency.uppercased()
        let amt = String(format: "%.2f", amount)
        let memo = note.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        var out: [PaybackLink] = []
        if !paypal.isEmpty {
            out.append(PaybackLink(title: "PayPal", detail: "paypal.me/\(paypal)", symbol: "p.circle.fill",
                                   url: URL(string: "https://paypal.me/\(paypal)/\(amt)\(cur)")))
        }
        // Venmo and Cash App only move US dollars (Cash App also pounds).
        if !venmo.isEmpty, cur == "USD" {
            out.append(PaybackLink(title: "Venmo", detail: "@\(venmo)", symbol: "v.circle.fill",
                                   url: URL(string: "https://venmo.com/\(venmo)?txn=pay&amount=\(amt)&note=\(memo)")))
        }
        if !cashApp.isEmpty, cur == "USD" || cur == "GBP" {
            out.append(PaybackLink(title: "Cash App", detail: "$\(cashApp)", symbol: "dollarsign.circle.fill",
                                   url: URL(string: "https://cash.app/$\(cashApp)/\(amt)")))
        }
        if !payShap.isEmpty {
            out.append(PaybackLink(title: "PayShap", detail: payShap, symbol: "building.columns.fill", url: nil, copy: payShap))
        }
        return out
    }
}

struct PaybackLink: Identifiable {
    let title: String
    let detail: String
    let symbol: String
    let url: URL?
    var copy: String?
    var id: String { title }
}
