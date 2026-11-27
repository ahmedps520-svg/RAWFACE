import AuthenticationServices
import Foundation
import Observation

/// Root application state: session, onboarding, the user's declared age, quota and the shared services.
@MainActor
@Observable
final class AppModel {
    enum Phase: Equatable {
        case launching
        case onboarding
        case signIn
        case ageEntry
        case ready
    }

    let configuration: AppConfiguration
    let api: APIClient
    let history: HistoryStore
    let subscriptions: SubscriptionStore

    private(set) var isBootstrapped = false
    private(set) var isSignedIn = false
    private(set) var hasCompletedOnboarding: Bool
    /// Declared age. Stored only on this device; the server receives it per analysis and never stores it.
    private(set) var age: Int?
    private(set) var quota: Quota?
    private(set) var accountLoadError: String?

    private let defaults: UserDefaults
    private let keychain: KeychainStore
    private var revocationObserver: (any NSObjectProtocol)?

    private enum Keys {
        static let onboarding = "rawface.onboarding.completed"
        static let age = "rawface.profile.age"
        static let appleUser = "apple.user"
    }

    init(configuration: AppConfiguration = .current, defaults: UserDefaults = .standard, keychain: KeychainStore = KeychainStore()) {
        self.configuration = configuration
        self.defaults = defaults
        self.keychain = keychain
        let api = APIClient(baseURL: configuration.apiBaseURL, keychain: keychain)
        self.api = api
        history = HistoryStore()
        subscriptions = SubscriptionStore(api: api, productIDs: configuration.proProductIDs)
        hasCompletedOnboarding = defaults.bool(forKey: Keys.onboarding)
        let storedAge = defaults.integer(forKey: Keys.age)
        age = storedAge >= configuration.minimumAge ? storedAge : nil
    }

    var phase: Phase {
        if !isBootstrapped { return .launching }
        if !hasCompletedOnboarding { return .onboarding }
        if !isSignedIn { return .signIn }
        if age == nil { return .ageEntry }
        return .ready
    }

    var ageGroup: AgeGroup? { age.map(AgeGroup.init(age:)) }

    // MARK: - Lifecycle

    func bootstrap() async {
        guard !isBootstrapped else { return }
        isSignedIn = await api.isSignedIn
        if isSignedIn { await verifyAppleCredential() }
        isBootstrapped = true
        subscriptions.start()
        observeCredentialRevocation()
        if isSignedIn { await refreshAccount() }
    }

    func completeOnboarding() {
        hasCompletedOnboarding = true
        defaults.set(true, forKey: Keys.onboarding)
    }

    // MARK: - Session

    func signIn(with credential: AppleCredential, rawNonce: String) async throws {
        try await api.signInWithApple(
            identityToken: credential.identityToken,
            rawNonce: rawNonce,
            authorizationCode: credential.authorizationCode
        )
        keychain.set(Data(credential.userIdentifier.utf8), for: Keys.appleUser)
        await didSignIn()
    }

    /// Debug builds only: signs in against a local backend started with AUTH_DEV_LOGIN=true.
    func developerSignIn() async throws {
        try await api.developerSignIn()
        await didSignIn()
    }

    private func didSignIn() async {
        isSignedIn = true
        await refreshAccount()
        await subscriptions.refreshEntitlements()
    }

    func signOut() async {
        await api.signOut()
        keychain.remove(Keys.appleUser)
        subscriptions.reset()
        quota = nil
        isSignedIn = false
    }

    /// Called whenever the backend reports the session is no longer valid.
    func handleSessionExpired() {
        keychain.remove(Keys.appleUser)
        subscriptions.reset()
        quota = nil
        isSignedIn = false
    }

    /// Deletes the account on the server (revoking Sign in with Apple) and wipes all local data.
    func deleteAccount() async throws {
        try await api.deleteAccount()
        history.deleteEverything()
        keychain.remove(Keys.appleUser)
        defaults.removeObject(forKey: Keys.age)
        defaults.removeObject(forKey: Keys.onboarding)
        subscriptions.reset()
        quota = nil
        age = nil
        hasCompletedOnboarding = false
        isSignedIn = false
    }

    // MARK: - Profile

    func setAge(_ newAge: Int) {
        guard newAge >= configuration.minimumAge, newAge <= 120 else { return }
        age = newAge
        defaults.set(newAge, forKey: Keys.age)
    }

    // MARK: - Account

    func refreshAccount() async {
        do {
            let status = try await api.account()
            quota = status.quota
            subscriptions.updateEntitlement(status.entitlement)
            accountLoadError = nil
        } catch APIError.unauthorized {
            handleSessionExpired()
        } catch {
            accountLoadError = (error as? LocalizedError)?.errorDescription
        }
    }

    // MARK: - Apple credential state

    private func verifyAppleCredential() async {
        guard let data = keychain.data(for: Keys.appleUser), let userID = String(data: data, encoding: .utf8) else { return }
        do {
            let state = try await ASAuthorizationAppleIDProvider().credentialState(forUserID: userID)
            if state == .revoked || state == .notFound {
                await signOut()
            }
        } catch {
            // Offline or transient failure: keep the session; the backend still validates every request.
        }
    }

    private func observeCredentialRevocation() {
        guard revocationObserver == nil else { return }
        revocationObserver = NotificationCenter.default.addObserver(
            forName: ASAuthorizationAppleIDProvider.credentialRevokedNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self else { return }
            Task { @MainActor in await self.signOut() }
        }
    }
}
