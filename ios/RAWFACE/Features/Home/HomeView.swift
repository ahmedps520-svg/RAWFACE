import SwiftUI

enum HomeRoute: Hashable {
    case history
    case record(String)
    case compare
}

struct HomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(HistoryStore.self) private var history
    @Environment(SubscriptionStore.self) private var subscriptions

    @State private var path: [HomeRoute] = []
    @State private var showCapture = false
    @State private var showSettings = false
    @State private var showPaywall = false

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: Theme.Spacing.xl) {
                    hero
                    startSection
                    processSection
                    recentSection
                }
                .padding(.horizontal, Theme.Spacing.gutter)
                .padding(.bottom, Theme.Spacing.xxl)
            }
            .scrollIndicators(.hidden)
            .refreshable { await model.refreshAccount() }
            .rawfaceScreen()
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Wordmark() }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showSettings = true
                    } label: {
                        Image(systemName: "gearshape")
                            .font(.system(size: 16, weight: .medium))
                    }
                    .accessibilityLabel("Settings")
                }
            }
            .toolbarBackground(Theme.Palette.background, for: .navigationBar)
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: HomeRoute.self) { route in
                switch route {
                case .history:
                    HistoryView(path: $path)
                case let .record(id):
                    if let record = history.record(id: id) {
                        ResultsView(result: record.result, photo: history.thumbnail(for: record), recordID: id)
                    } else {
                        EmptyStatePanel(title: "Analysis deleted", message: "This analysis is no longer on this device.")
                            .padding(Theme.Spacing.gutter)
                            .rawfaceScreen()
                    }
                case .compare:
                    CompareView()
                }
            }
        }
        .fullScreenCover(isPresented: $showCapture) {
            CaptureFlowView()
        }
        .sheet(isPresented: $showSettings) {
            SettingsView()
        }
        .sheet(isPresented: $showPaywall) {
            PaywallView()
        }
        .task { await model.refreshAccount() }
    }

    private var hero: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            HStack(spacing: Theme.Spacing.s) {
                MicroLabel("Presentation analysis")
                if subscriptions.isPro {
                    Tag(text: "Pro", color: Theme.Palette.textPrimary, filled: true)
                }
            }
            Text("See exactly how you come across, and what to fix.")
                .font(Theme.Typography.display(38))
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.top, Theme.Spacing.l)
    }

    private var startSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            Button("Start analysis") { showCapture = true }
                .buttonStyle(.primary)
                .accessibilityHint("Take or choose a photo of your face")

            HStack {
                if let quota = model.quota {
                    Text(quota.remaining == 1 ? "1 analysis left today" : "\(quota.remaining) analyses left today")
                        .font(Theme.Typography.footnote)
                        .foregroundStyle(quota.remaining == 0 ? Theme.Palette.accent : Theme.Palette.textSecondary)
                } else if let error = model.accountLoadError {
                    Text(error)
                        .font(Theme.Typography.footnote)
                        .foregroundStyle(Theme.Palette.textTertiary)
                }
                Spacer()
                if !subscriptions.isPro {
                    Button("Upgrade to PRO") { showPaywall = true }
                        .buttonStyle(TextLinkButtonStyle(tint: Theme.Palette.textPrimary))
                        .font(Theme.Typography.footnote.weight(.semibold))
                }
            }
        }
    }

    private var processSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("How it works")
            ProcessStep(number: "01", title: "Photo", detail: "Take or upload a clear, front-facing photo with even light and no filters.")
            Hairline()
            ProcessStep(number: "02", title: "Analysis", detail: "Claude gives an honest looks score with a feature breakdown, plus grooming, hairstyle, expression and photo quality, tailored to your age group.")
            Hairline()
            ProcessStep(number: "03", title: "Plan", detail: "See your potential score, specific findings and a step-by-step plan to reach it.")
        }
    }

    private var recentSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Recent analyses", trailing: history.records.isEmpty ? nil : "\(history.records.count) total")
            if history.records.isEmpty {
                EmptyStatePanel(
                    title: "No analyses yet",
                    message: "Your results are saved privately on this device so you can revisit them and compare sessions."
                )
            } else {
                VStack(spacing: 0) {
                    ForEach(history.records.prefix(3)) { record in
                        NavigationLink(value: HomeRoute.record(record.id)) {
                            AnalysisRow(record: record)
                        }
                        .buttonStyle(.plain)
                        if record.id != history.records.prefix(3).last?.id { Hairline() }
                    }
                }
                HStack {
                    NavigationLink("View all", value: HomeRoute.history)
                    Spacer()
                    if history.records.count >= 2 {
                        if subscriptions.isPro {
                            NavigationLink("Compare sessions", value: HomeRoute.compare)
                        } else {
                            Button("Compare sessions · PRO") { showPaywall = true }
                        }
                    }
                }
                .font(Theme.Typography.callout.weight(.semibold))
                .foregroundStyle(Theme.Palette.textPrimary)
            }
        }
    }
}

private struct ProcessStep: View {
    let number: String
    let title: String
    let detail: String

    var body: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.m) {
            Text(number)
                .font(Theme.Typography.score(20))
                .foregroundStyle(Theme.Palette.textTertiary)
                .frame(width: 32, alignment: .leading)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(Theme.Typography.headline)
                Text(detail)
                    .font(Theme.Typography.callout)
                    .foregroundStyle(Theme.Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// History row: thumbnail (if the photo was saved), headline, metadata and the presentation index.
struct AnalysisRow: View {
    @Environment(HistoryStore.self) private var history
    let record: AnalysisRecord

    var body: some View {
        HStack(spacing: Theme.Spacing.m) {
            Group {
                if let image = history.thumbnail(for: record) {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                } else {
                    ZStack {
                        Theme.Palette.surface
                        Image(systemName: "person.crop.square")
                            .foregroundStyle(Theme.Palette.textTertiary)
                    }
                }
            }
            .frame(width: 52, height: 52)
            .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.small, style: .continuous))

            VStack(alignment: .leading, spacing: 4) {
                Text(record.result.headline)
                    .font(Theme.Typography.callout.weight(.medium))
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                HStack(spacing: 6) {
                    Text(record.createdAt.formatted(date: .abbreviated, time: .omitted))
                    Text("·")
                    Text(record.result.ageGroupLabel)
                    if record.result.depth == .detailed {
                        Text("·")
                        Text("Detailed")
                    }
                }
                .font(Theme.Typography.footnote)
                .foregroundStyle(Theme.Palette.textTertiary)
            }
            Spacer(minLength: Theme.Spacing.s)
            ScoreBadge(score: record.result.displayScore)
        }
        .padding(.vertical, Theme.Spacing.m)
        .contentShape(Rectangle())
    }
}
