import Foundation
import Observation
import StoreKit

/// StoreKit 2 integration for RAWFACE PRO. Purchases happen through Apple's own purchase sheet
/// (`SubscriptionStoreView`); every verified transaction is forwarded to the backend, which
/// re-verifies Apple's signature and is the source of truth for PRO access.
@MainActor
@Observable
final class SubscriptionStore {
    private(set) var products: [Product] = []
    private(set) var entitlement: Entitlement?
    private(set) var hasLocalActiveSubscription = false
    private(set) var isSyncing = false
    private(set) var lastError: String?

    let productIDs: [String]
    private let api: APIClient
    private var updatesTask: Task<Void, Never>?

    init(api: APIClient, productIDs: [String]) {
        self.api = api
        self.productIDs = productIDs
    }

    /// PRO as confirmed by the backend (which gates detailed analyses).
    var isPro: Bool { entitlement?.isPro ?? false }

    /// StoreKit reports an active subscription the server hasn't confirmed yet.
    var isVerificationPending: Bool { hasLocalActiveSubscription && !isPro }

    func start() {
        guard updatesTask == nil else { return }
        updatesTask = Task { [weak self] in
            for await update in Transaction.updates {
                await self?.handle(update)
            }
        }
        Task {
            await loadProducts()
            await refreshEntitlements()
        }
    }

    func loadProducts() async {
        guard !productIDs.isEmpty else { return }
        do {
            products = try await Product.products(for: productIDs).sorted { $0.price < $1.price }
        } catch {
            lastError = "Subscription options couldn't be loaded."
        }
    }

    /// Re-reads current entitlements from StoreKit and syncs them with the backend.
    func refreshEntitlements() async {
        var signed: [String] = []
        var active = false
        for await result in Transaction.currentEntitlements {
            guard case let .verified(transaction) = result,
                  productIDs.contains(transaction.productID),
                  transaction.revocationDate == nil
            else { continue }
            active = active || (transaction.expirationDate.map { $0 > .now } ?? false)
            signed.append(result.jwsRepresentation)
        }
        hasLocalActiveSubscription = active
        await sync(signed)
    }

    /// Restores purchases (App Store sync) and re-verifies them with the backend.
    func restore() async {
        do {
            try await AppStore.sync()
        } catch {
            lastError = "Purchases couldn't be restored. Please try again."
        }
        await refreshEntitlements()
    }

    /// Called after `SubscriptionStoreView` completes a purchase.
    func handlePurchase(_ result: Product.PurchaseResult) async {
        switch result {
        case let .success(verification):
            await handle(verification)
        case .pending, .userCancelled:
            break
        @unknown default:
            break
        }
    }

    func updateEntitlement(_ entitlement: Entitlement) {
        self.entitlement = entitlement
    }

    func reset() {
        entitlement = nil
        hasLocalActiveSubscription = false
        lastError = nil
    }

    private func handle(_ verification: VerificationResult<Transaction>) async {
        guard case let .verified(transaction) = verification else { return }
        await transaction.finish()
        if productIDs.contains(transaction.productID) {
            await refreshEntitlements()
        }
    }

    private func sync(_ signedTransactions: [String]) async {
        guard await api.isSignedIn else { return }
        guard !signedTransactions.isEmpty else {
            // Nothing to verify: fetch the server's current view (e.g. a refund on another device).
            if let status = try? await api.account() { entitlement = status.entitlement }
            return
        }
        isSyncing = true
        defer { isSyncing = false }
        do {
            let response = try await api.syncSubscriptions(signedTransactions: signedTransactions)
            entitlement = response.entitlement
            lastError = nil
        } catch {
            lastError = (error as? LocalizedError)?.errorDescription ?? "Your purchase couldn't be verified yet."
        }
    }
}
