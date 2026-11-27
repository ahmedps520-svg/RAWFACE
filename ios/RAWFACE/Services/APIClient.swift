import Foundation

struct SessionTokens: Codable, Sendable {
    var accessToken: String
    var refreshToken: String
    var accessTokenExpiresAt: Date
    var userId: String
}

enum APIError: Error, LocalizedError, Sendable, Equatable {
    case server(status: Int, code: String, message: String, details: APIErrorDetails?)
    case unauthorized
    case offline
    case timeout
    case cancelled
    case invalidResponse

    var code: String? {
        if case let .server(_, code, _, _) = self { return code }
        return nil
    }

    var details: APIErrorDetails? {
        if case let .server(_, _, _, details) = self { return details }
        return nil
    }

    var errorDescription: String? {
        switch self {
        case let .server(_, _, message, _): message
        case .unauthorized: "Your session has expired. Please sign in again."
        case .offline: "You appear to be offline. Check your connection and try again."
        case .timeout: "The request took too long. Please try again."
        case .cancelled: "The request was cancelled."
        case .invalidResponse: "Something went wrong talking to RAWFACE. Please try again."
        }
    }

    var title: String {
        switch self {
        case let .server(_, code, _, _):
            switch code {
            case "image_rejected": "Photo can't be analysed"
            case "daily_limit_reached": "Daily limit reached"
            case "analysis_in_progress": "Analysis already running"
            case "pro_required": "RAWFACE PRO required"
            case "age_not_supported": "Not available"
            default: "Analysis unavailable"
            }
        case .offline: "No connection"
        case .timeout: "Timed out"
        case .unauthorized: "Signed out"
        default: "Something went wrong"
        }
    }
}

/// Talks to the RAWFACE backend. All Claude access happens server-side; this client only holds
/// RAWFACE session tokens (Keychain, device-only) and refreshes them transparently.
actor APIClient {
    private let baseURL: URL
    private let session: URLSession
    private let keychain: KeychainStore
    private var tokens: SessionTokens?
    private var refreshTask: Task<SessionTokens, Error>?
    private let decoder = JSONCoding.makeDecoder()
    private let encoder = JSONCoding.makeEncoder()

    private static let tokensAccount = "session.tokens"
    /// Generous ceiling for an analysis round-trip: upload + Claude vision + policy checks.
    static let analysisTimeout: TimeInterval = 180

    init(baseURL: URL, keychain: KeychainStore = KeychainStore()) {
        self.baseURL = baseURL
        self.keychain = keychain
        let configuration = URLSessionConfiguration.default
        // Every request sets its own timeout; the session ceiling must allow the long analysis call.
        configuration.timeoutIntervalForRequest = APIClient.analysisTimeout
        configuration.timeoutIntervalForResource = 240
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        session = URLSession(configuration: configuration)
        tokens = keychain.codable(SessionTokens.self, for: Self.tokensAccount)
    }

    var isSignedIn: Bool { tokens != nil }
    var userId: String? { tokens?.userId }

    // MARK: - Auth

    func signInWithApple(identityToken: String, rawNonce: String, authorizationCode: String?) async throws {
        struct Body: Encodable {
            let identityToken: String
            let rawNonce: String
            let authorizationCode: String?
        }
        let response: AuthResponse = try await request(
            "POST", "v1/auth/apple",
            body: Body(identityToken: identityToken, rawNonce: rawNonce, authorizationCode: authorizationCode),
            authenticated: false
        )
        store(response)
    }

    /// Local development only: the backend exposes this route only when AUTH_DEV_LOGIN=true.
    func developerSignIn(handle: String = "local") async throws {
        struct Body: Encodable { let handle: String }
        let response: AuthResponse = try await request("POST", "v1/auth/dev", body: Body(handle: handle), authenticated: false)
        store(response)
    }

    func signOut() async {
        if let refreshToken = tokens?.refreshToken {
            struct Body: Encodable { let refreshToken: String }
            _ = try? await requestNoContent("POST", "v1/auth/logout", body: Body(refreshToken: refreshToken), authenticated: false)
        }
        clearSession()
    }

    func clearSession() {
        tokens = nil
        refreshTask?.cancel()
        refreshTask = nil
        keychain.remove(Self.tokensAccount)
    }

    // MARK: - Account

    func account() async throws -> AccountStatus {
        try await request("GET", "v1/me", body: Optional<String>.none, authenticated: true)
    }

    func deleteAccount() async throws {
        try await requestNoContent("DELETE", "v1/me", body: Optional<String>.none, authenticated: true)
        clearSession()
    }

    // MARK: - Analysis

    func analyze(_ body: AnalysisRequestBody) async throws -> AnalysisResult {
        try await request("POST", "v1/analyses", body: body, authenticated: true, timeout: Self.analysisTimeout)
    }

    func quota() async throws -> Quota {
        try await request("GET", "v1/analyses/quota", body: Optional<String>.none, authenticated: true)
    }

    // MARK: - Subscriptions

    func syncSubscriptions(signedTransactions: [String]) async throws -> SubscriptionSyncResponse {
        struct Body: Encodable { let signedTransactions: [String] }
        return try await request("POST", "v1/subscriptions/sync", body: Body(signedTransactions: signedTransactions), authenticated: true)
    }

    // MARK: - Transport

    private func store(_ response: AuthResponse) {
        let stored = SessionTokens(
            accessToken: response.accessToken,
            refreshToken: response.refreshToken,
            accessTokenExpiresAt: Date().addingTimeInterval(TimeInterval(response.expiresIn)),
            userId: response.user.id
        )
        tokens = stored
        keychain.setCodable(stored, for: Self.tokensAccount)
    }

    private func request<Response: Decodable, Body: Encodable>(
        _ method: String,
        _ path: String,
        body: Body?,
        authenticated: Bool,
        timeout: TimeInterval = 30
    ) async throws -> Response {
        let (data, response) = try await perform(method, path, body: try body.map { try encoder.encode($0) }, authenticated: authenticated, timeout: timeout)
        guard (200..<300).contains(response.statusCode) else { throw error(from: data, status: response.statusCode) }
        do {
            return try decoder.decode(Response.self, from: data)
        } catch {
            throw APIError.invalidResponse
        }
    }

    private func requestNoContent<Body: Encodable>(
        _ method: String,
        _ path: String,
        body: Body?,
        authenticated: Bool
    ) async throws {
        let (data, response) = try await perform(method, path, body: try body.map { try encoder.encode($0) }, authenticated: authenticated, timeout: 30)
        guard (200..<300).contains(response.statusCode) else { throw error(from: data, status: response.statusCode) }
    }

    private func perform(
        _ method: String,
        _ path: String,
        body: Data?,
        authenticated: Bool,
        timeout: TimeInterval,
        allowRefresh: Bool = true
    ) async throws -> (Data, HTTPURLResponse) {
        var urlRequest = URLRequest(url: baseURL.appending(path: path))
        urlRequest.httpMethod = method
        urlRequest.timeoutInterval = timeout
        urlRequest.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            urlRequest.httpBody = body
            urlRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if authenticated {
            let token = try await validAccessToken()
            urlRequest.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        let (data, response) = try await transport(urlRequest)
        if authenticated, response.statusCode == 401, allowRefresh {
            _ = try await refreshedTokens()
            return try await perform(method, path, body: body, authenticated: true, timeout: timeout, allowRefresh: false)
        }
        if authenticated, response.statusCode == 401 {
            clearSession()
            throw APIError.unauthorized
        }
        return (data, response)
    }

    private func transport(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { throw APIError.invalidResponse }
            return (data, http)
        } catch let error as URLError {
            switch error.code {
            case .timedOut: throw APIError.timeout
            case .cancelled: throw APIError.cancelled
            case .notConnectedToInternet, .networkConnectionLost, .cannotConnectToHost, .cannotFindHost, .dataNotAllowed:
                throw APIError.offline
            default: throw APIError.invalidResponse
            }
        } catch is CancellationError {
            throw APIError.cancelled
        }
    }

    private func validAccessToken() async throws -> String {
        guard let current = tokens else { throw APIError.unauthorized }
        if current.accessTokenExpiresAt.timeIntervalSinceNow > 60 { return current.accessToken }
        return try await refreshedTokens().accessToken
    }

    /// Refreshes the session, coalescing concurrent callers onto a single request.
    private func refreshedTokens() async throws -> SessionTokens {
        if let refreshTask { return try await refreshTask.value }
        guard let refreshToken = tokens?.refreshToken else { throw APIError.unauthorized }

        struct Body: Encodable { let refreshToken: String }
        let body = try encoder.encode(Body(refreshToken: refreshToken))
        let task = Task { () throws -> SessionTokens in
            try await self.performRefresh(body: body)
        }
        refreshTask = task
        defer { refreshTask = nil }
        return try await task.value
    }

    private func performRefresh(body: Data) async throws -> SessionTokens {
        let (data, response) = try await perform("POST", "v1/auth/refresh", body: body, authenticated: false, timeout: 30)
        if response.statusCode == 401 {
            clearSession()
            throw APIError.unauthorized
        }
        guard response.statusCode == 200 else { throw error(from: data, status: response.statusCode) }
        store(try decodeAuth(data))
        guard let stored = tokens else { throw APIError.unauthorized }
        return stored
    }

    private func decodeAuth(_ data: Data) throws -> AuthResponse {
        do { return try decoder.decode(AuthResponse.self, from: data) } catch { throw APIError.invalidResponse }
    }

    private func error(from data: Data, status: Int) -> APIError {
        if let envelope = try? decoder.decode(APIErrorEnvelope.self, from: data) {
            return .server(status: status, code: envelope.error.code, message: envelope.error.message, details: envelope.error.details)
        }
        return .server(status: status, code: "http_\(status)", message: "Something went wrong (\(status)). Please try again.", details: nil)
    }
}
