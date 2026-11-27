import Foundation

/// Build-time configuration injected from the xcconfig files through Info.plist.
/// No secrets live here: the Anthropic API key exists only on the backend.
struct AppConfiguration: Sendable {
    let apiBaseURL: URL
    let supportEmail: String
    let proProductIDs: [String]
    let minimumAge: Int

    var privacyPolicyURL: URL { apiBaseURL.appending(path: "legal/privacy") }
    var termsURL: URL { apiBaseURL.appending(path: "legal/terms") }

    static let current: AppConfiguration = {
        let info = Bundle.main.infoDictionary ?? [:]
        let rawURL = (info["RAWFACEAPIBaseURL"] as? String)?.trimmingCharacters(in: .whitespaces) ?? ""
        guard let url = URL(string: rawURL), url.scheme != nil else {
            fatalError("RAWFACEAPIBaseURL is missing or invalid. Set RAWFACE_API_BASE_URL in ios/Config/*.xcconfig.")
        }
        let products = (info["RAWFACEProProductIDs"] as? String ?? "")
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        return AppConfiguration(
            apiBaseURL: url,
            supportEmail: info["RAWFACESupportEmail"] as? String ?? "support@example.com",
            proProductIDs: products,
            minimumAge: 13
        )
    }()
}

enum JSONCoding {
    /// ISO 8601 with fractional seconds, as produced by `Date.toISOString()` on the backend.
    private static let fractional = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    private static let whole = Date.ISO8601FormatStyle()

    static func makeDecoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let string = try container.decode(String.self)
            if let date = try? fractional.parse(string) { return date }
            if let date = try? whole.parse(string) { return date }
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid date: \(string)")
        }
        return decoder
    }

    static func makeEncoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .custom { date, encoder in
            var container = encoder.singleValueContainer()
            try container.encode(date.formatted(fractional))
        }
        return encoder
    }
}
