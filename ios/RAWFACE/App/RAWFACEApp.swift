import SwiftUI

@main
struct RAWFACEApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .environment(model.history)
                .environment(model.subscriptions)
                .preferredColorScheme(.dark)
                .tint(Theme.Palette.textPrimary)
                .task { await model.bootstrap() }
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ZStack {
            Theme.Palette.background.ignoresSafeArea()
            switch model.phase {
            case .launching:
                LaunchView()
            case .onboarding:
                OnboardingView()
                    .transition(.opacity)
            case .signIn:
                SignInView()
                    .transition(.opacity)
            case .ageEntry:
                AgeEntryView(mode: .initial)
                    .transition(.opacity)
            case .ready:
                HomeView()
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.35), value: model.phase)
    }
}

private struct LaunchView: View {
    var body: some View {
        VStack(spacing: Theme.Spacing.m) {
            Wordmark(size: 20)
            ProgressView().tint(Theme.Palette.textSecondary)
        }
    }
}
