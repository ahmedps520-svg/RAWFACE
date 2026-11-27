import AuthenticationServices
import SwiftUI

struct SignInView: View {
    @Environment(AppModel.self) private var model
    @State private var nonce = AppleSignInNonce.make()
    @State private var isWorking = false
    @State private var errorMessage: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Wordmark()
                .padding(.top, Theme.Spacing.m)

            Spacer()

            VStack(alignment: .leading, spacing: Theme.Spacing.m) {
                MicroLabel("Account")
                Text("Sign in to start.")
                    .font(Theme.Typography.display(40))
                Text("Your account keeps analysis limits and RAWFACE PRO in sync. We never receive your name or email address.")
                    .font(Theme.Typography.body)
                    .foregroundStyle(Theme.Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Spacer()

            VStack(spacing: Theme.Spacing.m) {
                if let errorMessage {
                    ErrorPanel(title: "Sign in failed", message: errorMessage)
                }

                SignInWithAppleButton(.signIn) { request in
                    nonce = AppleSignInNonce.make()
                    // No name or email scopes: RAWFACE doesn't need them.
                    request.requestedScopes = []
                    request.nonce = AppleSignInNonce.sha256(nonce)
                } onCompletion: { result in
                    handle(result)
                }
                .signInWithAppleButtonStyle(.white)
                .frame(height: 54)
                .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.small, style: .continuous))
                .disabled(isWorking)
                .overlay {
                    if isWorking {
                        ZStack {
                            Theme.Palette.textPrimary
                            ProgressView().tint(Theme.Palette.background)
                        }
                        .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.small, style: .continuous))
                    }
                }

                #if DEBUG
                Button("Developer sign-in (local backend)") {
                    Task { await run { try await model.developerSignIn() } }
                }
                .buttonStyle(.textLink)
                #endif

                Text("By continuing you agree to the Terms of Service and acknowledge the Privacy Policy.")
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(Theme.Palette.textTertiary)
                    .multilineTextAlignment(.center)
                HStack(spacing: Theme.Spacing.l) {
                    Link("Terms", destination: model.configuration.termsURL)
                    Link("Privacy", destination: model.configuration.privacyPolicyURL)
                }
                .font(Theme.Typography.footnote.weight(.semibold))
                .foregroundStyle(Theme.Palette.textSecondary)
            }
            .padding(.bottom, Theme.Spacing.l)
        }
        .padding(.horizontal, Theme.Spacing.gutter)
        .rawfaceScreen()
    }

    private func handle(_ result: Result<ASAuthorization, any Error>) {
        switch result {
        case let .success(authorization):
            do {
                let credential = try AppleCredential(authorization: authorization)
                let rawNonce = nonce
                Task { await run { try await model.signIn(with: credential, rawNonce: rawNonce) } }
            } catch {
                errorMessage = (error as? LocalizedError)?.errorDescription ?? "Sign in with Apple couldn't be completed."
            }
        case let .failure(error):
            if let authError = error as? ASAuthorizationError, authError.code == .canceled { return }
            errorMessage = "Sign in with Apple couldn't be completed. Please try again."
        }
    }

    private func run(_ work: @MainActor () async throws -> Void) async {
        isWorking = true
        errorMessage = nil
        defer { isWorking = false }
        do {
            try await work()
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? "Something went wrong. Please try again."
        }
    }
}
