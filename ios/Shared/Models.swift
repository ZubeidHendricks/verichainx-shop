import Foundation

// Shapes returned by the VeriChainX web API. Fields the app doesn't use are left out; anything the
// server may omit is optional so a new server field or a missing one never breaks decoding.

// MARK: Marketplace scam check (POST /api/scam-check)

enum ChatLabel: String, Codable {
    case avoid, caution
    case noFlags = "no_flags"
}

enum Severity: String, Codable {
    case high, medium, low
}

struct ChatSignal: Codable, Identifiable, Hashable {
    let id: String
    let severity: Severity
    let title: String
    let why: String
    let advice: String
    let evidence: String
    let source: String
}

struct ChatRead: Codable, Hashable {
    let transcript: String
    let item: String?
    let price: String?
    let joined: String?
    let ratings: Int?
}

struct ChatCheck: Codable, Hashable {
    let label: ChatLabel
    let summary: String
    let signals: [ChatSignal]
    let safeHabits: [String]
    let read: ChatRead?
    let engine: String
    let fallbackUsed: Bool
}

// MARK: Shopping agent (POST /api/agent/shop)

enum Recommendation: String, Codable {
    case recommended, caution, avoid, excluded

    var order: Int {
        switch self {
        case .recommended: 0
        case .caution: 1
        case .avoid: 2
        case .excluded: 3
        }
    }
}

struct ScoreRow: Codable, Hashable {
    let key: String
    let label: String
    let score: Int?
    let note: String
}

struct Scorecard: Codable, Hashable {
    let overall: Int
    let grade: String
    let rows: [ScoreRow]
}

struct Turn: Codable, Hashable {
    let role: String // "shopper" | "agent"
    let text: String
}

struct AgentQuestion: Codable, Hashable {
    let text: String
    let options: [String]
}

struct MakerOffer: Codable, Hashable {
    struct Body: Codable, Hashable {
        struct Seller: Codable, Hashable {
            let name: String
            let domain: String?
        }
        let title: String
        let description: String
        let price: String
        let photos: [String]
        let seller: Seller
        let pay_url: String
        let item_url: String
        let offer_id: String
    }
    let offer: Body
    let recommendation: Recommendation
    let reason: String
    let rank: Int
    let scorecard: Scorecard
}

struct StoreOffer: Codable, Hashable {
    struct Store: Codable, Hashable {
        let name: String
        let public_domain: String
        let url: String?
    }
    let id: String
    let title: String
    let variant_title: String?
    let price_minor: Int
    let currency: String
    let photo: String?
    let url: String?
    let checkout_url: String
    let store: Store
    let recommendation: Recommendation
    let reason: String
    let rank: Int
    let scorecard: Scorecard
}

struct ShopResult: Codable {
    let run_id: String
    let conversation: [Turn]
    let question: AgentQuestion?
    let offers: [MakerOffer]
    let stores: [StoreOffer]
    let answer: String
}

// One result tile, whichever source it came from.
struct ShopItem: Identifiable, Hashable {
    enum Source: Hashable { case maker, store }

    let id: String
    let source: Source
    let title: String
    let seller: String
    let price: String
    let photo: URL?
    let recommendation: Recommendation
    let reason: String
    let rank: Int
    let scorecard: Scorecard
    // Where "Buy" goes: the maker's pay page (USDC, ownership NFT) or the store's checkout.
    let buyURL: URL?
    let pageURL: URL?
    // A maker's signed offer, which can also be paid by card when the maker takes cards.
    var offerID: String?

    init(_ o: MakerOffer) {
        id = "maker:\(o.offer.offer_id)"
        offerID = o.offer.offer_id
        source = .maker
        title = o.offer.title
        seller = o.offer.seller.name
        price = "\(o.offer.price) USDC"
        photo = o.offer.photos.first.flatMap(URL.init(string:))
        recommendation = o.recommendation
        reason = o.reason
        rank = o.rank
        scorecard = o.scorecard
        buyURL = URL(string: o.offer.pay_url)
        pageURL = URL(string: o.offer.item_url)
    }

    init(_ s: StoreOffer) {
        id = s.id
        source = .store
        title = s.variant_title.map { "\(s.title) · \($0)" } ?? s.title
        seller = s.store.name
        let f = NumberFormatter()
        f.numberStyle = .currency
        f.currencyCode = s.currency
        price = f.string(from: NSNumber(value: Double(s.price_minor) / 100)) ?? "\(s.price_minor / 100) \(s.currency)"
        photo = s.photo.flatMap(URL.init(string:))
        recommendation = s.recommendation
        reason = s.reason
        rank = s.rank
        scorecard = s.scorecard
        buyURL = URL(string: s.checkout_url)
        pageURL = s.url.flatMap(URL.init(string:))
    }
}

extension ShopResult {
    // Labels first, then the overall score, as the web shop orders them. Excluded results aren't shown.
    var items: [ShopItem] {
        (offers.map(ShopItem.init) + stores.map(ShopItem.init))
            .filter { $0.recommendation != .excluded }
            .sorted {
                $0.recommendation.order != $1.recommendation.order
                    ? $0.recommendation.order < $1.recommendation.order
                    : $0.scorecard.overall > $1.scorecard.overall
            }
    }
}
