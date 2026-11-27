import SwiftUI

struct OnboardingView: View {
    @Environment(AppModel.self) private var model
    @State private var page = 0

    private let pages: [OnboardingPage] = [
        OnboardingPage(
            index: "01",
            title: "No filters.\nNo fake compliments.",
            body: "RAWFACE gives you a direct, specific read on how you present in photos, and exactly what to change.",
            graphic: .bracket
        ),
        OnboardingPage(
            index: "02",
            title: "Detailed facial appearance analysis.",
            body: "An honest AI looks score with a feature-by-feature breakdown, plus grooming, hairstyle, expression and photo quality, with an action plan to reach your potential.",
            graphic: .grid
        ),
        OnboardingPage(
            index: "03",
            title: "Your photo.\nYour analysis.\nYour privacy.",
            body: "Photos are processed for your analysis only. They are never stored on our servers, never shared, and never used to train AI. Your history stays on this device.",
            graphic: .lock
        ),
    ]

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Wordmark()
                Spacer()
                if page < pages.count - 1 {
                    Button("Skip") { withAnimation { page = pages.count - 1 } }
                        .buttonStyle(.textLink)
                }
            }
            .padding(.horizontal, Theme.Spacing.gutter)
            .padding(.top, Theme.Spacing.m)

            TabView(selection: $page) {
                ForEach(Array(pages.enumerated()), id: \.offset) { offset, item in
                    OnboardingPageView(page: item)
                        .tag(offset)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))

            VStack(spacing: Theme.Spacing.l) {
                PageIndicator(count: pages.count, current: page)

                if page == pages.count - 1 {
                    Text("AI assessments are subjective estimates. They are not objective measurements of attractiveness or of human worth.")
                        .font(Theme.Typography.footnote)
                        .foregroundStyle(Theme.Palette.textSecondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .transition(.opacity)
                }

                Button(page == pages.count - 1 ? "Get started" : "Continue") {
                    if page < pages.count - 1 {
                        withAnimation(.easeInOut) { page += 1 }
                    } else {
                        model.completeOnboarding()
                    }
                }
                .buttonStyle(.primary)
                .sensoryFeedback(.selection, trigger: page)
            }
            .padding(.horizontal, Theme.Spacing.gutter)
            .padding(.bottom, Theme.Spacing.l)
            .animation(.easeInOut, value: page)
        }
        .rawfaceScreen()
    }
}

private struct OnboardingPage {
    enum Graphic { case bracket, grid, lock }

    let index: String
    let title: String
    let body: String
    let graphic: Graphic
}

private struct OnboardingPageView: View {
    let page: OnboardingPage

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.l) {
            Spacer(minLength: Theme.Spacing.l)
            OnboardingGraphic(kind: page.graphic)
                .frame(maxWidth: .infinity)
                .frame(height: 220)
            Spacer(minLength: Theme.Spacing.l)
            MicroLabel(page.index, color: Theme.Palette.textTertiary)
            Text(page.title)
                .font(Theme.Typography.display(40))
                .fixedSize(horizontal: false, vertical: true)
            Text(page.body)
                .font(Theme.Typography.body)
                .foregroundStyle(Theme.Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Theme.Spacing.m)
        }
        .padding(.horizontal, Theme.Spacing.gutter)
    }
}

/// Restrained geometric graphics (no illustrations): framing brackets, a measurement grid, a lock.
private struct OnboardingGraphic: View {
    let kind: OnboardingPage.Graphic
    @State private var scan = false

    var body: some View {
        ZStack {
            switch kind {
            case .bracket:
                CornerBrackets()
                    .stroke(Theme.Palette.textPrimary, lineWidth: 2)
                    .frame(width: 170, height: 210)
                Rectangle()
                    .fill(Theme.Palette.accent)
                    .frame(width: 150, height: 1)
                    .offset(y: scan ? 90 : -90)
                    .animation(.easeInOut(duration: 2.4).repeatForever(autoreverses: true), value: scan)
            case .grid:
                GridPattern(columns: 6, rows: 7)
                    .stroke(Theme.Palette.stroke, lineWidth: 1)
                    .frame(width: 180, height: 210)
                Ellipse()
                    .stroke(Theme.Palette.textPrimary, lineWidth: 1.5)
                    .frame(width: 120, height: 160)
                ForEach(0..<4, id: \.self) { index in
                    Circle()
                        .fill(index == 0 ? Theme.Palette.accent : Theme.Palette.textPrimary)
                        .frame(width: 6, height: 6)
                        .offset(x: [-34, 34, 0, 0][index], y: [-18, -18, 22, 52][index])
                }
            case .lock:
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .stroke(Theme.Palette.textPrimary, lineWidth: 2)
                    .frame(width: 110, height: 86)
                    .offset(y: 26)
                Circle()
                    .trim(from: 0.5, to: 1)
                    .stroke(Theme.Palette.textPrimary, lineWidth: 2)
                    .frame(width: 70, height: 70)
                    .offset(y: -18)
                Rectangle()
                    .fill(Theme.Palette.accent)
                    .frame(width: 2, height: 22)
                    .offset(y: 26)
            }
        }
        .onAppear { scan = true }
        .accessibilityHidden(true)
    }
}

struct CornerBrackets: Shape {
    var length: CGFloat = 28

    func path(in rect: CGRect) -> Path {
        var path = Path()
        let corners: [(CGPoint, CGFloat, CGFloat)] = [
            (CGPoint(x: rect.minX, y: rect.minY), 1, 1),
            (CGPoint(x: rect.maxX, y: rect.minY), -1, 1),
            (CGPoint(x: rect.minX, y: rect.maxY), 1, -1),
            (CGPoint(x: rect.maxX, y: rect.maxY), -1, -1),
        ]
        for (point, dx, dy) in corners {
            path.move(to: CGPoint(x: point.x + dx * length, y: point.y))
            path.addLine(to: point)
            path.addLine(to: CGPoint(x: point.x, y: point.y + dy * length))
        }
        return path
    }
}

private struct GridPattern: Shape {
    let columns: Int
    let rows: Int

    func path(in rect: CGRect) -> Path {
        var path = Path()
        for column in 0...columns {
            let x = rect.minX + rect.width * CGFloat(column) / CGFloat(columns)
            path.move(to: CGPoint(x: x, y: rect.minY))
            path.addLine(to: CGPoint(x: x, y: rect.maxY))
        }
        for row in 0...rows {
            let y = rect.minY + rect.height * CGFloat(row) / CGFloat(rows)
            path.move(to: CGPoint(x: rect.minX, y: y))
            path.addLine(to: CGPoint(x: rect.maxX, y: y))
        }
        return path
    }
}

struct PageIndicator: View {
    let count: Int
    let current: Int

    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<count, id: \.self) { index in
                Rectangle()
                    .fill(index == current ? Theme.Palette.textPrimary : Theme.Palette.strokeStrong)
                    .frame(width: index == current ? 22 : 8, height: 2)
            }
        }
        .animation(.easeInOut(duration: 0.25), value: current)
        .accessibilityElement()
        .accessibilityLabel("Page \(current + 1) of \(count)")
    }
}
