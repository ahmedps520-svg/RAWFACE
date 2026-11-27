import Charts
import SwiftUI

/// Compares presentation metrics across sessions (RAWFACE PRO).
/// Changes describe differences between photos and presentation, never changes to the face itself.
struct CompareView: View {
    @Environment(HistoryStore.self) private var history
    @State private var metric: Metric = .index
    @State private var firstID: String?
    @State private var secondID: String?

    enum Metric: String, CaseIterable, Identifiable {
        case index, lighting, imageClarity, composition, grooming

        var id: String { rawValue }

        var title: String {
            switch self {
            case .index: "Index"
            case .lighting: "Lighting"
            case .imageClarity: "Clarity"
            case .composition: "Composition"
            case .grooming: "Grooming"
            }
        }

        func value(in result: AnalysisResult) -> Int? {
            switch self {
            case .index: result.presentationIndex
            case .lighting: result.score(for: .lighting)?.score
            case .imageClarity: result.score(for: .imageClarity)?.score
            case .composition: result.score(for: .composition)?.score
            case .grooming: result.score(for: .grooming)?.score
            }
        }
    }

    private var records: [AnalysisRecord] { history.chronological }
    private var first: AnalysisRecord? { firstID.flatMap(history.record(id:)) ?? records.dropLast().last }
    private var second: AnalysisRecord? { secondID.flatMap(history.record(id:)) ?? records.last }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.xl) {
                VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                    MicroLabel("Compare sessions")
                    Text("How your photos have changed")
                        .font(Theme.Typography.display(34))
                        .fixedSize(horizontal: false, vertical: true)
                }

                if records.count < 2 {
                    EmptyStatePanel(title: "Not enough sessions", message: "Complete at least two analyses to compare them.")
                } else {
                    trendSection
                    pairSection
                }

                Panel {
                    MicroLabel("How to read this")
                    Text("Scores are AI estimates of photo quality and visible presentation. A change between sessions reflects differences in lighting, framing, grooming and styling between photos. It does not mean your facial structure or attractiveness has changed.")
                        .font(Theme.Typography.footnote)
                        .foregroundStyle(Theme.Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(.horizontal, Theme.Spacing.gutter)
            .padding(.vertical, Theme.Spacing.l)
        }
        .scrollIndicators(.hidden)
        .rawfaceScreen()
        .navigationTitle("Compare")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var trendSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Trend", index: "01")
            Picker("Metric", selection: $metric) {
                ForEach(Metric.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)

            Chart {
                ForEach(records) { record in
                    if let value = metric.value(in: record.result) {
                        LineMark(x: .value("Date", record.createdAt), y: .value(metric.title, value))
                            .foregroundStyle(Theme.Palette.textPrimary)
                            .interpolationMethod(.monotone)
                        PointMark(x: .value("Date", record.createdAt), y: .value(metric.title, value))
                            .foregroundStyle(Theme.scoreColor(value))
                            .symbolSize(40)
                    }
                }
            }
            .chartYScale(domain: 0...100)
            .chartYAxis {
                AxisMarks(position: .leading, values: [0, 50, 100]) { _ in
                    AxisGridLine().foregroundStyle(Theme.Palette.stroke)
                    AxisValueLabel().foregroundStyle(Theme.Palette.textTertiary)
                }
            }
            .chartXAxis {
                AxisMarks(values: .automatic(desiredCount: 4)) { _ in
                    AxisValueLabel(format: .dateTime.month(.abbreviated).day()).foregroundStyle(Theme.Palette.textTertiary)
                }
            }
            .frame(height: 200)
            .animation(.easeInOut, value: metric)
        }
    }

    private var pairSection: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.m) {
            SectionHeader("Side by side", index: "02")
            HStack(spacing: Theme.Spacing.s) {
                sessionPicker(title: "From", selection: Binding(get: { first?.id }, set: { firstID = $0 }))
                sessionPicker(title: "To", selection: Binding(get: { second?.id }, set: { secondID = $0 }))
            }
            if let first, let second {
                VStack(spacing: 0) {
                    ForEach(Metric.allCases) { metric in
                        let from = metric.value(in: first.result) ?? 0
                        let to = metric.value(in: second.result) ?? 0
                        HStack {
                            Text(metric.title).font(Theme.Typography.callout)
                            Spacer()
                            Text("\(from)")
                                .font(Theme.Typography.score(20))
                                .foregroundStyle(Theme.Palette.textSecondary)
                                .frame(width: 44, alignment: .trailing)
                            Image(systemName: "arrow.right")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(Theme.Palette.textTertiary)
                            Text("\(to)")
                                .font(Theme.Typography.score(20))
                                .foregroundStyle(Theme.scoreColor(to))
                                .frame(width: 44, alignment: .trailing)
                            DeltaLabel(delta: to - from)
                                .frame(width: 52, alignment: .trailing)
                        }
                        .padding(.vertical, Theme.Spacing.s + 2)
                        Hairline()
                    }
                }
            }
        }
    }

    private func sessionPicker(title: String, selection: Binding<String?>) -> some View {
        Menu {
            Picker(title, selection: selection) {
                ForEach(records.reversed()) { record in
                    Text(record.createdAt.formatted(date: .abbreviated, time: .shortened)).tag(Optional(record.id))
                }
            }
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                MicroLabel(title)
                Text(selection.wrappedValue.flatMap(history.record(id:))?.createdAt.formatted(date: .abbreviated, time: .omitted) ?? "Select")
                    .font(Theme.Typography.callout.weight(.semibold))
                    .foregroundStyle(Theme.Palette.textPrimary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Theme.Spacing.m)
            .background(Theme.Palette.surface)
            .overlay(RoundedRectangle(cornerRadius: Theme.Radius.medium).stroke(Theme.Palette.stroke, lineWidth: 1))
        }
    }
}

private struct DeltaLabel: View {
    let delta: Int

    var body: some View {
        Text(delta == 0 ? "±0" : (delta > 0 ? "+\(delta)" : "\(delta)"))
            .font(Theme.Typography.label)
            .monospacedDigit()
            .foregroundStyle(delta < 0 ? Theme.Palette.accent : (delta > 0 ? Theme.Palette.textPrimary : Theme.Palette.textTertiary))
    }
}
