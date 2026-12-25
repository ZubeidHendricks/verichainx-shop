import Foundation
import UIKit

struct APIError: LocalizedError {
    let message: String
    // The server refused because a usage limit was reached (HTTP 402).
    var limitReached = false
    var errorDescription: String? { message }
}

// Talks to the VeriChainX web API. The base URL comes from the VCX_BASE_URL environment variable
// (set it in the Xcode scheme to point at a local server), then the VCXBaseURL Info.plist key.
enum API {
    static let maxScreenshots = 4

    static var baseURL: URL {
        if let env = ProcessInfo.processInfo.environment["VCX_BASE_URL"], let url = URL(string: env) { return url }
        if let s = Bundle.main.object(forInfoDictionaryKey: "VCXBaseURL") as? String, let url = URL(string: s) { return url }
        return URL(string: "https://verichainx-shop.vercel.app")!
    }

    private static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 150
        c.timeoutIntervalForResource = 300
        return URLSession(configuration: c)
    }()

    // MARK: Scam check

    static func checkChat(text: String, screenshots: [UIImage]) async throws -> ChatCheck {
        var form = MultipartForm()
        form.addField("text", text)
        for (i, image) in screenshots.prefix(maxScreenshots).enumerated() {
            guard let jpeg = image.shrunkJPEG() else { continue }
            form.addFile("screenshot", filename: "screenshot-\(i + 1).jpg", mimeType: "image/jpeg", data: jpeg)
        }
        var req = URLRequest(url: baseURL.appending(path: "api/scam-check"))
        req.httpMethod = "POST"
        req.setValue(form.contentType, forHTTPHeaderField: "Content-Type")
        req.httpBody = form.finish()
        return try await send(req)
    }

    // MARK: Shopping agent

    static func shop(message: String, sessionID: String?) async throws -> ShopResult {
        var body: [String: String] = ["message": message]
        if let sessionID { body["session_id"] = sessionID }
        var req = URLRequest(url: baseURL.appending(path: "api/agent/shop"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(body)
        return try await send(req)
    }

    // MARK: Usage limits

    static func usage() async throws -> Usage {
        var req = URLRequest(url: baseURL.appending(path: "api/usage"))
        req.timeoutInterval = 15
        return try await send(req)
    }

    // MARK: Plumbing

    private struct ErrorBody: Decodable {
        let error: String
        let code: String?
    }

    static func send<T: Decodable>(_ request: URLRequest) async throws -> T {
        var req = request
        // AI searches and screenshot checks count against this iPhone's plan.
        if req.url?.host() == baseURL.host() { Plan.sign(&req) }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: req)
        } catch {
            throw APIError(message: "Couldn't reach HeyBuddy. Check your connection and try again.")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            if let e = try? JSONDecoder().decode(ErrorBody.self, from: data) {
                if e.code == "limit_reached" {
                    await MainActor.run { NotificationCenter.default.post(name: .hbLimitReached, object: e.error) }
                    throw APIError(message: e.error, limitReached: true)
                }
                throw APIError(message: e.error)
            }
            throw APIError(message: "Something went wrong (\(status)). Try again.")
        }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIError(message: "HeyBuddy sent an answer this version of the app can't read. Update the app and try again.")
        }
    }
}

// This iPhone's plan and how much of the search limit is used (GET /api/usage).
struct Usage: Decodable {
    struct Limit: Decodable {
        let used: Int
        let limit: Int
        let per: String
    }

    let plan: String
    let search: Limit

    // "3 free searches left", or with Plus "24 searches left this month".
    var searchesLeft: String {
        let n = max(search.limit - search.used, 0)
        let free = plan.hasPrefix("plus") ? "" : "free "
        let when = search.per == "trial" ? "" : search.per == "day" ? " today" : " this \(search.per)"
        return "\(n) \(free)\(n == 1 ? "search" : "searches") left\(when)"
    }
}

struct MultipartForm {
    private let boundary = "vcx-\(UUID().uuidString)"
    private var body = Data()

    var contentType: String { "multipart/form-data; boundary=\(boundary)" }

    mutating func addField(_ name: String, _ value: String) {
        body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n")
    }

    mutating func addFile(_ name: String, filename: String, mimeType: String, data: Data) {
        body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"; filename=\"\(filename)\"\r\nContent-Type: \(mimeType)\r\n\r\n")
        body.append(data)
        body.append("\r\n")
    }

    mutating func finish() -> Data {
        body.append("--\(boundary)--\r\n")
        return body
    }
}

private extension Data {
    mutating func append(_ s: String) { append(Data(s.utf8)) }
}

extension UIImage {
    // Phone screenshots are large; four of them must fit in one request (the server takes 4 MB each,
    // 4.5 MB in all), so each is shrunk to at most 1800 px and re-encoded.
    func shrunkJPEG(maxSide: CGFloat = 1800, quality: CGFloat = 0.8) -> Data? {
        let longest = max(size.width, size.height)
        let scale = longest > maxSide ? maxSide / longest : 1
        let target = CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: target, format: format).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
        return resized.jpegData(compressionQuality: quality)
    }
}
