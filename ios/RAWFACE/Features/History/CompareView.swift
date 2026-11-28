import Charts
import SwiftUI

/// Compares scores across sessions (RAWFACE PRO). Metrics come from what the saved analyses
/// contain: the looks score and its breakdown for adults, photo and grooming scores for teens and
/// for analyses saved before the looks score.
/// Changes describe differences between photos and presentation, never changes to the face itself.
struct CompareView: View {
    @Environment(HistoryStore.self) private var history
    @State private var metricKey = Metric.mainKey
    @State private var firstID: String?
    @State private var secondID: String?

    struct Metric: Hashable, Identifiable {
        static let mainKey = "score"
        static let potentialKey = "potential"

        let key: String
        let title: String
        var id: String { key }

        func value(in result: AnalysisResult) -> Int? {
            switch key {
            case Self.mainKey: return result.displayScore
            case Self.potentialKey: return result.appearance?.potential.score
            default:
                if let dimension = result.appearance?.dimensions.first(where: { $0.key == key }) { return dimension.score }
                return result.scores.first { $0.key.rawValue == key }?.score
            }
        }
    }

    /// Every metric present in at least one saved session, in a stable order.
    private var metrics: [Metric] {
        var list = [Metric(key: Metric.mainKey, title: "Score")]
        var seen: Set<String> = [Metric.mainKey]
        func add(_ key: String, _ title: String) {
            if seen.insert(key).inserted { list.append(Metric(key: key, title: title)) }
        }
        for record in records {
            if record.result.appearance != nil { add(Metric.potentialKey, "Potential") }
            for dimension in record.result.appearance?.dimensions ?? [] { add(dimension.key, dimension.label) }
            for score in record.result.scores { add(score.key.rawValue, score.key.shortLabel) }
        }
        return list
    }

    private var metric: Metric { metrics.first { $0.key == metricKey } ?? metrics[0] }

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
                    Text("Scores are AI opinions of one photo at a time. Angle, expression, grooming and styling all change how a face reads, so differences between sessions are not a change in your facial structure.")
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
            Picker("Metric", selection: $metricKey) {
                ForEach(metrics) { Text($0.title).tag($0.key) }
            }
            .pickerStyle(.menu)
            .tint(Theme.Palette.textPrimary)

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
            .animation(.easeInOut, value: metricKey)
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
                    ForEach(metrics) { metric in
                        let from = metric.value(in: first.result)
                        let to = metric.value(in: second.result)
                        HStack {
                            Text(metric.title).font(Theme.Typography.callout)
                            Spacer()
                            Text(from.map(String.init) ?? "–")
                                .font(Theme.Typography.score(20))
                                .foregroundStyle(Theme.Palette.textSecondary)
                                .frame(width: 44, alignment: .trailing)
                            Image(systemName: "arrow.right")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(Theme.Palette.textTertiary)
                            Text(to.map(String.init) ?? "–")
                                .font(Theme.Typography.score(20))
                                .foregroundStyle(to.map(Theme.scoreColor) ?? Theme.Palette.textTertiary)
                                .frame(width: 44, alignment: .trailing)
                            Group {
                                if let from, let to { DeltaLabel(delta: to - from) } else { Text(" ") }
                            }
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
