import Foundation

struct AuthResponse: Decodable, Sendable {
    struct User: Decodable, Sendable {
        let id: String
    }

    let accessToken: String
    let refreshToken: String
    let expiresIn: Int
    let user: User
}

struct AccountStatus: Decodable, Sendable {
    struct User: Decodable, Sendable {
        let id: String
        let createdAt: Date
    }

    struct Usage: Decodable, Sendable {
        let analysesLast30Days: Int
        let inputTokensLast30Days: Int
        let outputTokensLast30Days: Int
    }

    let user: User
    let entitlement: Entitlement
    let quota: Quota
    let usage: Usage
}

struct Entitlement: Decodable, Sendable, Equatable {
    enum Tier: String, Decodable, Sendable {
        case free, pro
    }

    let tier: Tier
    let productId: String?
    let expiresAt: Date?
    let dailyAnalysisLimit: Int

    var isPro: Bool { tier == .pro }
}

struct Quota: Decodable, Sendable, Equatable {
    let used: Int
    let limit: Int
    let remaining: Int
    let resetsAt: Date?
}

struct SubscriptionSyncResponse: Decodable, Sendable {
    struct Result: Decodable, Sendable {
        let transactionId: String?
        let status: String
    }

    let entitlement: Entitlement
    let results: [Result]
}

struct AnalysisRequestBody: Encodable, Sendable {
    struct Image: Encodable, Sendable {
        let data: String
        let mediaType: String
    }

    struct Consent: Encodable, Sendable {
        let processing: Bool
    }

    let image: Image
    let age: Int
    let consent: Consent
    let depth: AnalysisDepth
}

/// Error envelope returned by every non-2xx backend response.
struct APIErrorEnvelope: Decodable, Sendable {
    struct Body: Decodable, Sendable {
        let code: String
        let message: String
        let details: APIErrorDetails?
    }

    let error: Body
}

struct APIErrorDetails: Decodable, Sendable, Equatable {
    let issues: [ImageIssue]?
    let retakeGuidance: String?
    let limit: Int?
    let resetsAt: Date?
    let tier: String?
    let retryAfterSeconds: Int?
}
