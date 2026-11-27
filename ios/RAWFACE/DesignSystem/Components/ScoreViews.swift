import SwiftUI

/// Large animated ring with a counting number, used for the presentation index.
struct ScoreRing: View {
    let score: Int
    var size: CGFloat = 200
    var lineWidth: CGFloat = 6
    var caption: String?

    @State private var progress: Double = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Circle()
                .stroke(Theme.Palette.stroke, lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: progress / 100)
                .stroke(
                    Theme.scoreColor(score),
                    style: StrokeStyle(lineWidth: lineWidth, lineCap: .butt)
                )
                .rotationEffect(.degrees(-90))
            ForEach(0..<40, id: \.self) { tick in
                Rectangle()
                    .fill(Theme.Palette.strokeStrong)
                    .frame(width: 1, height: tick % 10 == 0 ? 10 : 4)
                    .offset(y: -(size / 2) + lineWidth + 10)
                    .rotationEffect(.degrees(Double(tick) * 9))
            }
            VStack(spacing: 2) {
                Text("\(Int(progress.rounded()))")
                    .font(Theme.Typography.score(size * 0.34))
                    .foregroundStyle(Theme.scoreColor(score))
                    .contentTransition(.numericText(value: progress))
                if let caption {
                    MicroLabel(caption)
                }
            }
        }
        .frame(width: size, height: size)
        .onAppear(perform: animateIn)
        .onChange(of: score) { animateIn() }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(caption ?? "Score") \(score) out of 100")
    }

    private func animateIn() {
        if reduceMotion {
            progress = Double(score)
            return
        }
        progress = 0
        withAnimation(.timingCurve(0.16, 1, 0.3, 1, duration: 1.4).delay(0.15)) {
            progress = Double(score)
        }
    }
}

/// Horizontal bar for a single presentation dimension.
struct ScoreBar: View {
    let label: String
    let score: Int
    var detail: String?
    var delay: Double = 0

    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            HStack(alignment: .firstTextBaseline) {
                Text(label)
                    .font(Theme.Typography.headline)
                Spacer()
                Text("\(score)")
                    .font(Theme.Typography.score(28))
                    .foregroundStyle(Theme.scoreColor(score))
            }
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Rectangle().fill(Theme.Palette.stroke)
                    Rectangle()
                        .fill(Theme.scoreColor(score))
                        .frame(width: shown ? proxy.size.width * CGFloat(score) / 100 : 0)
                }
            }
            .frame(height: 3)
            if let detail, !detail.isEmpty {
                Text(detail)
                    .font(Theme.Typography.callout)
                    .foregroundStyle(Theme.Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .onAppear {
            if reduceMotion {
                shown = true
            } else {
                withAnimation(.timingCurve(0.16, 1, 0.3, 1, duration: 1.1).delay(0.3 + delay)) { shown = true }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue("\(score) out of 100")
    }
}

/// Compact score tile used in history rows.
struct ScoreBadge: View {
    let score: Int

    var body: some View {
        Text("\(score)")
            .font(Theme.Typography.score(22))
            .foregroundStyle(Theme.scoreColor(score))
            .frame(width: 52, height: 52)
            .overlay(
                RoundedRectangle(cornerRadius: Theme.Radius.small, style: .continuous)
                    .stroke(Theme.Palette.stroke, lineWidth: 1)
            )
    }
}
