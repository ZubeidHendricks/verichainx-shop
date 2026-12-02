import SwiftUI

// The web app's palette (globals.css), light and dark.
enum Theme {
    static let ink = Color(light: 0x0E1A33, dark: 0xE6EBF3)
    static let inkSoft = Color(light: 0x4B5873, dark: 0xA9B4C7)
    static let brass = Color(light: 0xB0832A, dark: 0xD6AD4C)
    static let pass = Color(light: 0x1E7A54, dark: 0x5CC394)
    static let warn = Color(light: 0xB4761A, dark: 0xE2A93A)
    static let fail = Color(light: 0xB23A2A, dark: 0xEC7A68)
    static let muted = Color(light: 0x8C96A7, dark: 0x7C879B)
    static let vellum = Color(light: 0xF2F4F7, dark: 0x0F1626)
    static let sheet = Color(light: 0xFFFFFF, dark: 0x172036)
    static let rule = Color(light: 0xDFE4EA, dark: 0x2B3754)
}

extension Color {
    init(light: UInt32, dark: UInt32) {
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

extension ChatLabel {
    var title: String {
        switch self {
        case .avoid: "Stop here"
        case .caution: "Be careful"
        case .noFlags: "No warning signs found"
        }
    }

    var color: Color {
        switch self {
        case .avoid: Theme.fail
        case .caution: Theme.warn
        case .noFlags: Theme.pass
        }
    }

    var symbol: String {
        switch self {
        case .avoid: "hand.raised.fill"
        case .caution: "exclamationmark.triangle.fill"
        case .noFlags: "checkmark.seal.fill"
        }
    }
}

extension Severity {
    var title: String {
        switch self {
        case .high: "Serious"
        case .medium: "Warning"
        case .low: "Minor"
        }
    }

    var color: Color {
        switch self {
        case .high: Theme.fail
        case .medium: Theme.warn
        case .low: Theme.muted
        }
    }
}

extension Recommendation {
    var title: String {
        switch self {
        case .recommended: "Recommended"
        case .caution: "Caution"
        case .avoid, .excluded: "Avoid"
        }
    }

    var color: Color {
        switch self {
        case .recommended: Theme.pass
        case .caution: Theme.warn
        case .avoid, .excluded: Theme.fail
        }
    }
}

struct Card<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(Theme.sheet, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.rule))
    }
}
