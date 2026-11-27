import AuthenticationServices
import CryptoKit
import Foundation
import Security

/// Nonce handling for Sign in with Apple. The SHA-256 of a random nonce goes to Apple; the raw
/// nonce goes to the RAWFACE backend, which checks it against the identity token to block replays.
enum AppleSignInNonce {
    static func make(length: Int = 32) -> String {
        let charset = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-._")
        var bytes = [UInt8](repeating: 0, count: length)
        let status = SecRandomCopyBytes(kSecRandomDefault, length, &bytes)
        precondition(status == errSecSuccess, "Unable to generate a secure nonce")
        return String(bytes.map { charset[Int($0) % charset.count] })
    }

    static func sha256(_ input: String) -> String {
        SHA256.hash(data: Data(input.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

struct AppleCredential: Sendable {
    let userIdentifier: String
    let identityToken: String
    let authorizationCode: String?
}

enum AppleSignInError: LocalizedError {
    case missingToken
    case cancelled
    case failed(String)

    var errorDescription: String? {
        switch self {
        case .missingToken: "Sign in with Apple didn't return a valid credential. Please try again."
        case .cancelled: nil
        case let .failed(message): message
        }
    }
}

extension AppleCredential {
    /// Extracts the credential from a completed Sign in with Apple authorization.
    init(authorization: ASAuthorization) throws {
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let tokenData = credential.identityToken,
              let token = String(data: tokenData, encoding: .utf8)
        else { throw AppleSignInError.missingToken }
        self.init(
            userIdentifier: credential.user,
            identityToken: token,
            authorizationCode: credential.authorizationCode.flatMap { String(data: $0, encoding: .utf8) }
        )
    }
}
