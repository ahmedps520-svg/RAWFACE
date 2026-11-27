import StoreKit
import SwiftUI

/// RAWFACE PRO purchase screen. Uses Apple's `SubscriptionStoreView`, so prices, trials, terms and
/// the purchase confirmation all come from the App Store. There is no custom payment UI.
struct PaywallView: View {
    @Environment(AppModel.self) private var model
    @Environment(SubscriptionStore.self) private var subscriptions
    @Environment(\.dismiss) private var dismiss
    @State private var appAccountToken: UUID?

    var body: some View {
        NavigationStack {
            Group {
                if subscriptions.productIDs.isEmpty {
                    EmptyStatePanel(title: "Subscriptions unavailable", message: "RAWFACE PRO isn't configured for this build.")
                        .padding(Theme.Spacing.gutter)
                } else {
                    SubscriptionStoreView(productIDs: subscriptions.productIDs) {
                        PaywallHeader(isPro: subscriptions.isPro)
                    }
                    .subscriptionStoreControlStyle(.picker)
                    .subscriptionStoreButtonLabel(.multiline)
                    .storeButton(.visible, for: .restorePurchases)
                    .subscriptionStorePolicyDestination(url: model.configuration.termsURL, for: .termsOfService)
                    .subscriptionStorePolicyDestination(url: model.configuration.privacyPolicyURL, for: .privacyPolicy)
                    .inAppPurchaseOptions { [appAccountToken] _ in
                        // Ties the purchase to this RAWFACE account so the server can't attach it to another user.
                        guard let appAccountToken else { return [] }
                        return [.appAccountToken(appAccountToken)]
                    }
                    .onInAppPurchaseCompletion { [subscriptions] _, result in
                        if case let .success(purchase) = result {
                            await subscriptions.handlePurchase(purchase)
                        }
                    }
                }
            }
            .rawfaceScreen()
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Close") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
        .onChange(of: subscriptions.isPro) { _, isPro in
            if isPro { dismiss() }
        }
        .task {
            let userID = await model.api.userId
            appAccountToken = userID.flatMap(UUID.init(uuidString:))
        }
    }
}

private struct PaywallHeader: View {
    let isPro: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            Wordmark()
            Text(isPro ? "You're on RAWFACE PRO." : "RAWFACE PRO")
                .font(Theme.Typography.display(40))
            VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                Benefit(text: "Detailed analysis with deeper reasoning")
                Benefit(text: "Extended grooming recommendations")
                Benefit(text: "More hairstyle options with what to ask for")
                Benefit(text: "Full photography guidance")
                Benefit(text: "Compare metrics across sessions")
                Benefit(text: "Higher daily analysis limit")
            }
            Text("AI opinions, not objective measurements. Cancel anytime in Settings.")
                .font(Theme.Typography.footnote)
                .foregroundStyle(Theme.Palette.textTertiary)
        }
        .padding(.horizontal, Theme.Spacing.gutter)
        .padding(.vertical, Theme.Spacing.l)
        .frame(maxWidth: .infinity, alignment: .leading)
        .foregroundStyle(Theme.Palette.textPrimary)
    }
}

private struct Benefit: View {
    let text: String

    var body: some View {
        HStack(spacing: Theme.Spacing.m) {
            Rectangle().fill(Theme.Palette.accent).frame(width: 8, height: 1.5)
            Text(text).font(Theme.Typography.callout)
        }
    }
}
