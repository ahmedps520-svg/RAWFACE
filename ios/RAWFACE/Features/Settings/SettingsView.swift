import StoreKit
import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(HistoryStore.self) private var history
    @Environment(SubscriptionStore.self) private var subscriptions
    @Environment(\.dismiss) private var dismiss

    @State private var showAgeEditor = false
    @State private var showPaywall = false
    @State private var showManageSubscription = false
    @State private var legalPage: IdentifiedURL?
    @State private var confirmDeletePhotos = false
    @State private var confirmDeleteHistory = false
    @State private var confirmDeleteAccount = false
    @State private var confirmSignOut = false
    @State private var isDeletingAccount = false
    @State private var isRestoring = false
    @State private var message: SettingsMessage?
    @State private var userID: String?

    var body: some View {
        NavigationStack {
            List {
                accountSection
                profileSection
                subscriptionSection
                privacySection
                legalSection
                supportSection
                dangerSection
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .rawfaceScreen()
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }.fontWeight(.semibold)
                }
            }
            .sheet(isPresented: $showAgeEditor) { AgeEntryView(mode: .edit) }
            .sheet(isPresented: $showPaywall) { PaywallView() }
            .sheet(item: $legalPage) { page in SafariView(url: page.url).ignoresSafeArea() }
            .manageSubscriptionsSheet(isPresented: $showManageSubscription)
            .confirmationDialog("Delete all saved photos?", isPresented: $confirmDeletePhotos, titleVisibility: .visible) {
                Button("Delete \(history.storedPhotoCount) photos", role: .destructive) { deletePhotos() }
            } message: {
                Text("Your analyses are kept; only the photos saved with them are removed from this device.")
            }
            .confirmationDialog("Delete all analyses?", isPresented: $confirmDeleteHistory, titleVisibility: .visible) {
                Button("Delete everything on this device", role: .destructive) { deleteHistory() }
            } message: {
                Text("This removes every analysis and saved photo from this device. It can't be undone.")
            }
            .confirmationDialog("Sign out of RAWFACE?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) {
                    Task {
                        await model.signOut()
                        dismiss()
                    }
                }
            } message: {
                Text("Your analyses stay on this device.")
            }
            .alert("Delete your account?", isPresented: $confirmDeleteAccount) {
                Button("Delete account", role: .destructive) { deleteAccount() }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("This permanently deletes your RAWFACE account, revokes Sign in with Apple for RAWFACE, and erases all analyses and photos on this device. An active App Store subscription must be cancelled separately in Manage Subscription.")
            }
            .alert(
                message?.title ?? "",
                isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } }),
                presenting: message
            ) { _ in
                Button("OK", role: .cancel) {}
            } message: { message in
                Text(message.body)
            }
            .task { userID = await model.api.userId }
        }
        .preferredColorScheme(.dark)
    }

    // MARK: - Sections

    private var accountSection: some View {
        Section {
            row(title: "Signed in with Apple", value: userID.map { "ID \($0.prefix(8))" } ?? "")
            Button("Sign out") { confirmSignOut = true }
                .foregroundStyle(Theme.Palette.textPrimary)
                .listRowBackground(Theme.Palette.surface)
        } header: {
            MicroLabel("Account")
        }
    }

    private var profileSection: some View {
        Section {
            Button {
                showAgeEditor = true
            } label: {
                HStack {
                    Text("Age").foregroundStyle(Theme.Palette.textPrimary)
                    Spacer()
                    if let age = model.age {
                        Text("\(age) · \(AgeGroup(age: age).shortLabel)")
                            .foregroundStyle(Theme.Palette.textSecondary)
                    }
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.Palette.textTertiary)
                }
            }
            .listRowBackground(Theme.Palette.surface)
        } header: {
            MicroLabel("Profile")
        } footer: {
            Text("Your exact age stays on this device. Analyses show only your age group.")
                .foregroundStyle(Theme.Palette.textTertiary)
        }
    }

    private var subscriptionSection: some View {
        Section {
            if subscriptions.isPro, let entitlement = subscriptions.entitlement {
                row(title: "RAWFACE PRO", value: entitlement.expiresAt.map { "Renews or ends \($0.formatted(date: .abbreviated, time: .omitted))" } ?? "Active")
                Button("Manage subscription") { showManageSubscription = true }
                    .foregroundStyle(Theme.Palette.textPrimary)
                    .listRowBackground(Theme.Palette.surface)
            } else {
                row(title: "Plan", value: "Free · \(model.quota?.limit ?? 0) analyses a day")
                Button("Upgrade to RAWFACE PRO") { showPaywall = true }
                    .foregroundStyle(Theme.Palette.textPrimary)
                    .listRowBackground(Theme.Palette.surface)
            }
            if subscriptions.isVerificationPending {
                Button(subscriptions.isSyncing ? "Verifying purchase…" : "Purchase found. Verify again") {
                    Task { await subscriptions.refreshEntitlements() }
                }
                .disabled(subscriptions.isSyncing)
                .foregroundStyle(Theme.Palette.caution)
                .listRowBackground(Theme.Palette.surface)
            }
            Button {
                Task { await restore() }
            } label: {
                HStack {
                    Text("Restore purchases").foregroundStyle(Theme.Palette.textPrimary)
                    Spacer()
                    if isRestoring { ProgressView() }
                }
            }
            .disabled(isRestoring)
            .listRowBackground(Theme.Palette.surface)
            if let quota = model.quota {
                row(title: "Analyses left today", value: "\(quota.remaining) of \(quota.limit)")
            }
        } header: {
            MicroLabel("Subscription")
        } footer: {
            if let error = subscriptions.lastError {
                Text(error).foregroundStyle(Theme.Palette.accent)
            }
        }
    }

    private var privacySection: some View {
        Section {
            VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                PrivacyPoint(text: "Photos are processed only to create your analysis, then discarded. They are never stored on RAWFACE servers or used to train AI.")
                PrivacyPoint(text: "Photos are compressed and stripped of location data on your phone before upload, over an encrypted connection.")
                PrivacyPoint(text: "Analyses and saved photos are encrypted on this device and never uploaded.")
            }
            .padding(.vertical, Theme.Spacing.xs)
            .listRowBackground(Theme.Palette.surface)

            row(title: "Analyses on this device", value: "\(history.records.count)")
            row(title: "Saved photos", value: "\(history.storedPhotoCount)")

            Button("Delete all photos", role: .destructive) { confirmDeletePhotos = true }
                .disabled(history.storedPhotoCount == 0)
                .listRowBackground(Theme.Palette.surface)
            Button("Delete all analyses and photos", role: .destructive) { confirmDeleteHistory = true }
                .disabled(history.records.isEmpty)
                .listRowBackground(Theme.Palette.surface)
        } header: {
            MicroLabel("Privacy & data")
        }
    }

    private var legalSection: some View {
        Section {
            Button("Terms of Service") { legalPage = IdentifiedURL(url: model.configuration.termsURL) }
                .foregroundStyle(Theme.Palette.textPrimary)
                .listRowBackground(Theme.Palette.surface)
            Button("Privacy Policy") { legalPage = IdentifiedURL(url: model.configuration.privacyPolicyURL) }
                .foregroundStyle(Theme.Palette.textPrimary)
                .listRowBackground(Theme.Palette.surface)
        } header: {
            MicroLabel("Legal")
        }
    }

    private var supportSection: some View {
        Section {
            Button("Contact support") { contactSupport() }
                .foregroundStyle(Theme.Palette.textPrimary)
                .listRowBackground(Theme.Palette.surface)
            row(title: "Version", value: appVersion)
        } header: {
            MicroLabel("Support")
        }
    }

    private var dangerSection: some View {
        Section {
            Button {
                confirmDeleteAccount = true
            } label: {
                HStack {
                    Text("Delete account").foregroundStyle(Theme.Palette.accent)
                    Spacer()
                    if isDeletingAccount { ProgressView() }
                }
            }
            .disabled(isDeletingAccount)
            .listRowBackground(Theme.Palette.surface)
        } footer: {
            Text("Deletes your account and server records, revokes Sign in with Apple for RAWFACE, and erases this device's RAWFACE data.")
                .foregroundStyle(Theme.Palette.textTertiary)
        }
    }

    // MARK: - Helpers

    private func row(title: String, value: String) -> some View {
        HStack {
            Text(title).foregroundStyle(Theme.Palette.textPrimary)
            Spacer()
            Text(value)
                .foregroundStyle(Theme.Palette.textSecondary)
                .multilineTextAlignment(.trailing)
        }
        .listRowBackground(Theme.Palette.surface)
    }

    private var appVersion: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = info?["CFBundleVersion"] as? String ?? "1"
        return "\(version) (\(build))"
    }

    private func contactSupport() {
        var components = URLComponents()
        components.scheme = "mailto"
        components.path = model.configuration.supportEmail
        components.queryItems = [
            URLQueryItem(name: "subject", value: "RAWFACE support"),
            URLQueryItem(name: "body", value: "\n\n—\nApp version \(appVersion), iOS \(UIDevice.current.systemVersion)"),
        ]
        guard let url = components.url else { return }
        Task {
            if !(await UIApplication.shared.open(url)) {
                message = SettingsMessage(title: "No mail app", body: "Email us at \(model.configuration.supportEmail).")
            }
        }
    }

    private func restore() async {
        isRestoring = true
        await subscriptions.restore()
        isRestoring = false
        message = subscriptions.isPro
            ? SettingsMessage(title: "Purchases restored", body: "RAWFACE PRO is active.")
            : SettingsMessage(title: "Nothing to restore", body: subscriptions.lastError ?? "No active RAWFACE PRO subscription was found for this Apple ID.")
    }

    private func deletePhotos() {
        do {
            try history.deleteAllPhotos()
        } catch {
            message = SettingsMessage(title: "Couldn't delete photos", body: "Please try again.")
        }
    }

    private func deleteHistory() {
        history.deleteEverything()
    }

    private func deleteAccount() {
        isDeletingAccount = true
        Task {
            do {
                try await model.deleteAccount()
                isDeletingAccount = false
                dismiss()
            } catch {
                isDeletingAccount = false
                message = SettingsMessage(
                    title: "Account not deleted",
                    body: (error as? LocalizedError)?.errorDescription ?? "Please check your connection and try again."
                )
            }
        }
    }
}

private struct SettingsMessage: Identifiable {
    let id = UUID()
    let title: String
    let body: String
}

private struct PrivacyPoint: View {
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.s) {
            Rectangle().fill(Theme.Palette.textSecondary).frame(width: 2, height: 14).padding(.top, 3)
            Text(text)
                .font(Theme.Typography.footnote)
                .foregroundStyle(Theme.Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
