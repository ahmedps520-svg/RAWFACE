import Charts
import SwiftUI

/// The analysis dashboard. Every subjective section is labelled as an AI opinion; numbers are only
/// used for the four clearly defined presentation dimensions.
struct ResultsView: View {
    let result: AnalysisResult
    let photo: UIImage?
    var recordID: String?
    var saveError: String?

    @Environment(HistoryStore.self) private var history
    @Environment(SubscriptionStore.self) private var subscriptions
    @Environment(\.dismiss) private var dismiss
    @State private var showPaywall = false
    @State private var confirmDelete = false
    @State private var deleteError: String?

    private var isSaved: Bool { recordID.flatMap { history.record(id: $0) } != nil }

    /// Sections in display order; headers are numbered by position among the visible ones.
    private enum ResultSection: CaseIterable {
        case looks, scores, opinion, strengths, improvements, observations, hairstyle, grooming, skincare, photography, actionPlan
    }

    private func isVisible(_ section: ResultSection) -> Bool {
        switch section {
        case .looks: result.appearance != nil
        case .scores, .opinion, .hairstyle: true
        case .strengths: !result.strengths.isEmpty
        case .improvements: !result.improvements.isEmpty
        case .observations: !result.observations.isEmpty
        case .grooming: !result.grooming.isEmpty
        case .skincare: !result.skincare.isEmpty
        case .photography: !result.photography.isEmpty
        case .actionPlan: !result.actionPlan.isEmpty
        }
    }

    private func number(_ section: ResultSection) -> String {
        let visible = ResultSection.allCases.filter { isVisible($0) }
        return String(format: "%02d", (visible.firstIndex(of: section) ?? 0) + 1)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.xl) {
                header
                hero
                if let saveError { ErrorPanel(title: "Not saved", message: saveError) }
                if let appearance = result.appearance { looksSection(appearance) }
                scoresSection
                if result.imageCheck.hasCaveats { caveatsSection }
                opinionSection
                if !result.strengths.isEmpty { strengthsSection }
                if !result.improvements.isEmpty { improvementsSection }
                if !result.observations.isEmpty { observationsSection }
                hairstyleSection
                if !result.grooming.isEmpty { groomingSection }
                if !result.skincare.isEmpty { skincareSection }
                if !result.photography.isEmpty { photographySection }
                if !result.actionPlan.isEmpty { actionPlanSection }
                if result.depth == .standard && !subscriptions.isPro { upsell }
                footer
            }
            .padding(.horizontal, Theme.Spacing.gutter)
            .padding(.vertical, Theme.Spacing.l)
        }
        .scrollIndicators(.hidden)
        .rawfaceScreen()
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if isSaved {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button("Delete analysis", systemImage: "trash", role: .destructive) { confirmDelete = true }
                    } label: {
                        Image(systemName: "ellipsis")
                    }
                    .accessibilityLabel("More")
                }
            }
        }
        .confirmationDialog("Delete this analysis?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { delete() }
        } message: {
            Text("The analysis and any saved photo are removed from this device.")
        }
        .alert("Couldn't delete", isPresented: Binding(get: { deleteError != nil }, set: { if !$0 { deleteError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(deleteError ?? "")
        }
        .sheet(isPresented: $showPaywall) { PaywallView() }
        .sensoryFeedback(.success, trigger: result.id)
    }

    // MARK: - Sections

    private var header: some View {
        HStack(spacing: Theme.Spacing.s) {
            Tag(text: result.ageGroupLabel, color: Theme.Palette.textPrimary)
            Tag(text: "AI opinion")
            if result.depth == .detailed { Tag(text: "Detailed") }
            Spacer()
            Text(result.createdAt.formatted(date: .abbreviated, time: .shortened))
                .font(Theme.Typography.footnote)
                .foregroundStyle(Theme.Palette.textTertiary)
        }
    }

    private var hero: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.l) {
            HStack(alignment: .center, spacing: Theme.Spacing.l) {
                ScoreRing(score: result.displayScore, size: photo == nil ? 168 : 150, caption: result.isLooksScore ? "Looks" : "Index")
                if let photo {
                    Image(uiImage: photo)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 110, height: 150)
                        .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous))
                        .accessibilityLabel("Analysed photo")
                } else {
                    VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                        MicroLabel(result.displayScoreLabel)
                        if let appearance = result.appearance {
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text("\(appearance.potential.score)")
                                    .font(Theme.Typography.score(28))
                                    .foregroundStyle(Theme.scoreColor(appearance.potential.score))
                                MicroLabel("Potential")
                            }
                            Text(appearance.confidenceLabel)
                                .font(Theme.Typography.footnote)
                                .foregroundStyle(Theme.Palette.textTertiary)
                        } else {
                            Text(result.mainScore?.caption ?? "Average of lighting, clarity, composition and grooming.")
                                .font(Theme.Typography.footnote)
                                .foregroundStyle(Theme.Palette.textSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            VStack(alignment: .leading, spacing: Theme.Spacing.m) {
                Text(result.headline)
                    .font(Theme.Typography.display(32))
                    .fixedSize(horizontal: false, vertical: true)
                Text(result.overview)
                    .font(Theme.Typography.body)
                    .foregroundStyle(Theme.Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if result.safeguards.minorSafeguardsApplied {
                HStack(alignment: .top, spacing: Theme.Spacing.s) {
                    Image(systemName: "shield")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Palette.textSecondary)
                    Text("Teen safeguards applied: this analysis focuses on grooming, hair, photography and skincare basics, and never rates facial features.")
                        .font(Theme.Typography.footnote)
                        .foregroundStyle(Theme.Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private func looksSection(_ appearance: Appearance) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Looks breakdown", index: number(.looks), trailing: "AI opinion")
            Panel(padding: Theme.Spacing.l) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Looks score").font(Theme.Typography.headline)
                    Spacer()
                    Text("\(appearance.overall.score)")
                        .font(Theme.Typography.score(34))
                        .foregroundStyle(Theme.scoreColor(appearance.overall.score))
                }
                Text(appearance.overall.rationale)
                    .font(Theme.Typography.callout)
                    .foregroundStyle(Theme.Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Hairline().padding(.vertical, Theme.Spacing.xs)
                HStack(alignment: .firstTextBaseline) {
                    Text("Potential").font(Theme.Typography.headline)
                    Spacer()
                    Text("\(appearance.potential.score)")
                        .font(Theme.Typography.score(34))
                        .foregroundStyle(Theme.scoreColor(appearance.potential.score))
                }
                Text(appearance.potential.rationale)
                    .font(Theme.Typography.callout)
                    .foregroundStyle(Theme.Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            VStack(spacing: Theme.Spacing.l) {
                ForEach(Array(appearance.dimensions.enumerated()), id: \.element.id) { offset, item in
                    ScoreBar(label: item.label, score: item.score, detail: item.rationale, delay: Double(offset) * 0.08)
                }
            }
            Text("\(appearance.confidenceLabel). An AI's subjective opinion of one photo, not an objective measurement. Potential assumes grooming, hair, skin-care and styling changes only.")
                .font(Theme.Typography.footnote)
                .foregroundStyle(Theme.Palette.textTertiary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var scoresSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader(result.appearance == nil ? "Presentation scores" : "Photo & grooming", index: number(.scores), trailing: "0–100")
            ScoreChart(scores: result.scores)
                .frame(height: 150)
            VStack(spacing: Theme.Spacing.l) {
                ForEach(Array(result.scores.enumerated()), id: \.element.id) { offset, item in
                    ScoreBar(label: item.label, score: item.score, detail: item.rationale, delay: Double(offset) * 0.08)
                }
            }
            Text(result.appearance == nil
                ? "Scores measure the photo and visible grooming only. They are AI estimates, not measurements of your face or attractiveness."
                : "These describe the photo and your grooming. They don't change your looks score.")
                .font(Theme.Typography.footnote)
                .foregroundStyle(Theme.Palette.textTertiary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var caveatsSection: some View {
        Panel {
            MicroLabel("Photo caveats", color: Theme.Palette.caution)
            ForEach(result.imageCheck.issues, id: \.self) { issue in
                FindingRow(title: issue.description, detail: nil, marker: Theme.Palette.caution)
            }
            if !result.imageCheck.retakeGuidance.isEmpty {
                Text(result.imageCheck.retakeGuidance)
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(Theme.Palette.textSecondary)
            }
        }
    }

    private var opinionSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Overall assessment", index: number(.opinion), trailing: "AI opinion")
            Panel(padding: Theme.Spacing.l) {
                Text(result.overallAssessment)
                    .font(Theme.Typography.body)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var strengthsSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Strengths", index: number(.strengths))
            ForEach(result.strengths, id: \.self) { item in
                FindingRow(title: item.title, detail: item.detail, marker: Theme.Palette.textPrimary)
            }
        }
    }

    private var improvementsSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("What to improve", index: number(.improvements), trailing: "By impact")
            ForEach(result.improvements, id: \.self) { item in
                FindingRow(
                    title: item.title,
                    detail: item.detail,
                    marker: item.priority == .high ? Theme.Palette.accent : Theme.Palette.textTertiary,
                    badge: item.priority == .high ? "High impact" : nil
                )
            }
        }
    }

    private var observationsSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Visual observations", index: number(.observations), trailing: "AI opinion")
            ForEach(result.observations, id: \.self) { item in
                Panel {
                    MicroLabel(item.label)
                    Text(item.observation)
                        .font(Theme.Typography.callout)
                        .fixedSize(horizontal: false, vertical: true)
                    if !item.suggestion.isEmpty {
                        HStack(alignment: .top, spacing: Theme.Spacing.s) {
                            Image(systemName: "arrow.right")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(Theme.Palette.textSecondary)
                                .padding(.top, 3)
                            Text(item.suggestion)
                                .font(Theme.Typography.callout)
                                .foregroundStyle(Theme.Palette.textSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
        }
    }

    private var hairstyleSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Hairstyle", index: number(.hairstyle))
            Text(result.hairstyle.currentAssessment)
                .font(Theme.Typography.body)
                .foregroundStyle(Theme.Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            ForEach(result.hairstyle.suggestions, id: \.self) { suggestion in
                Panel {
                    HStack(alignment: .firstTextBaseline) {
                        Text(suggestion.name).font(Theme.Typography.headline)
                        Spacer()
                        Tag(text: "\(suggestion.maintenance) upkeep")
                    }
                    Text(suggestion.rationale)
                        .font(Theme.Typography.callout)
                        .foregroundStyle(Theme.Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if !suggestion.howToAsk.isEmpty {
                        VStack(alignment: .leading, spacing: 4) {
                            MicroLabel("Ask your barber or stylist")
                            Text(suggestion.howToAsk)
                                .font(Theme.Typography.callout)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(.top, Theme.Spacing.xs)
                    }
                }
            }
        }
    }

    private var groomingSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Grooming", index: number(.grooming))
            ForEach(result.grooming, id: \.self) { item in
                FindingRow(title: item.area, detail: item.recommendation)
            }
        }
    }

    private var skincareSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Skincare basics", index: number(.skincare))
            ForEach(result.skincare, id: \.self) { item in
                FindingRow(title: item.recommendation, detail: item.why)
            }
            Text("General, non-medical guidance. For persistent skin concerns, see a dermatologist.")
                .font(Theme.Typography.footnote)
                .foregroundStyle(Theme.Palette.textTertiary)
        }
    }

    private var photographySection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Photography", index: number(.photography))
            ForEach(result.photography, id: \.self) { item in
                FindingRow(title: item.tip, detail: item.why)
            }
        }
    }

    private var actionPlanSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Action plan", index: number(.actionPlan))
            ForEach(Timeframe.allCases, id: \.self) { timeframe in
                let steps = result.actionPlan.filter { $0.timeframe == timeframe }
                if !steps.isEmpty {
                    VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                        MicroLabel(timeframe.title, color: Theme.Palette.textPrimary)
                        ForEach(Array(steps.enumerated()), id: \.offset) { offset, step in
                            HStack(alignment: .top, spacing: Theme.Spacing.m) {
                                Text(String(format: "%02d", offset + 1))
                                    .font(Theme.Typography.label)
                                    .foregroundStyle(Theme.Palette.textTertiary)
                                    .monospacedDigit()
                                    .padding(.top, 3)
                                Text(step.action)
                                    .font(Theme.Typography.callout)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                    .padding(.bottom, Theme.Spacing.s)
                }
            }
        }
    }

    private var upsell: some View {
        Panel(padding: Theme.Spacing.l) {
            MicroLabel("RAWFACE PRO")
            Text("Go deeper next time.")
                .font(Theme.Typography.title(22))
            Text("Detailed analyses add extended grooming guidance, more hairstyle options and a full photography breakdown.")
                .font(Theme.Typography.callout)
                .foregroundStyle(Theme.Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Button("See PRO") { showPaywall = true }
                .buttonStyle(.secondary)
                .padding(.top, Theme.Spacing.xs)
        }
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            Hairline()
            OpinionDisclaimer(text: result.disclaimer)
                .padding(.top, Theme.Spacing.s)
            Text("Generated by Claude · prompt \(result.promptVersion)")
                .font(Theme.Typography.footnote)
                .foregroundStyle(Theme.Palette.textTertiary)
        }
    }

    private func delete() {
        guard let recordID else { return }
        do {
            try history.delete(recordID)
            dismiss()
        } catch {
            deleteError = "This analysis couldn't be deleted. Please try again."
        }
    }
}

/// Animated horizontal bar chart of the four presentation dimensions.
private struct ScoreChart: View {
    let scores: [DimensionScore]
    @State private var revealed = false

    var body: some View {
        Chart(scores) { item in
            BarMark(
                x: .value("Score", revealed ? item.score : 0),
                y: .value("Dimension", item.key.shortLabel),
                height: .fixed(14)
            )
            .foregroundStyle(Theme.scoreColor(item.score))
            .annotation(position: .trailing, alignment: .leading, spacing: 6) {
                Text("\(item.score)")
                    .font(Theme.Typography.label)
                    .foregroundStyle(Theme.Palette.textSecondary)
                    .opacity(revealed ? 1 : 0)
            }
        }
        .chartXScale(domain: 0...100)
        .chartXAxis {
            AxisMarks(values: [0, 25, 50, 75, 100]) { _ in
                AxisGridLine(stroke: StrokeStyle(lineWidth: 1)).foregroundStyle(Theme.Palette.stroke)
                AxisValueLabel().foregroundStyle(Theme.Palette.textTertiary).font(Theme.Typography.label)
            }
        }
        .chartYAxis {
            AxisMarks { _ in
                AxisValueLabel().foregroundStyle(Theme.Palette.textSecondary).font(Theme.Typography.footnote)
            }
        }
        .onAppear {
            withAnimation(.timingCurve(0.16, 1, 0.3, 1, duration: 1.2).delay(0.2)) { revealed = true }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(scores.map { "\($0.label) \($0.score)" }.joined(separator: ", "))
    }
}
