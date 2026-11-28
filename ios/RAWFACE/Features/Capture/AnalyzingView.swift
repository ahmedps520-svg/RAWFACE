import SwiftUI

/// Shown while the backend runs the Claude analysis. The status lines describe what the analysis
/// covers; they are not fake progress, which is why there is no percentage.
struct AnalyzingView: View {
    let image: UIImage?
    let onCancel: () -> Void

    @State private var scanning = false
    @State private var phase = 0
    @State private var elapsed = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private let stages = [
        "Checking the photo",
        "Reading facial harmony and symmetry",
        "Assessing skin and definition",
        "Reviewing grooming and hair",
        "Estimating your potential",
        "Writing your improvement plan",
    ]

    var body: some View {
        VStack(spacing: Theme.Spacing.l) {
            MicroLabel("Step 3 of 3 · Analysis")
                .padding(.top, Theme.Spacing.l)

            ZStack {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 240, height: 300)
                        .clipped()
                        .saturation(0)
                        .opacity(0.55)
                } else {
                    Theme.Palette.surface.frame(width: 240, height: 300)
                }
                CornerBrackets(length: 26)
                    .stroke(Theme.Palette.textPrimary, lineWidth: 2)
                    .frame(width: 240, height: 300)
                Rectangle()
                    .fill(
                        LinearGradient(colors: [Theme.Palette.accent.opacity(0), Theme.Palette.accent.opacity(0.9), Theme.Palette.accent.opacity(0)], startPoint: .leading, endPoint: .trailing)
                    )
                    .frame(width: 236, height: 2)
                    .offset(y: scanning ? 140 : -140)
            }
            .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous))

            VStack(spacing: Theme.Spacing.s) {
                Text(stages[phase])
                    .font(Theme.Typography.headline)
                    .contentTransition(.opacity)
                    .id(phase)
                    .transition(.opacity)
                Text(elapsed < 45 ? "This usually takes 20–60 seconds." : "Still working. Detailed analyses can take a little longer.")
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(Theme.Palette.textTertiary)
            }

            Spacer()

            Button("Cancel", action: onCancel)
                .buttonStyle(.secondary)
                .padding(.horizontal, Theme.Spacing.gutter)
                .padding(.bottom, Theme.Spacing.l)
        }
        .frame(maxWidth: .infinity)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 1.8).repeatForever(autoreverses: true)) { scanning = true }
        }
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                elapsed += 1
                if elapsed % 6 == 0, phase < stages.count - 1 {
                    withAnimation(.easeInOut(duration: 0.4)) { phase += 1 }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Analysing your photo")
    }
}
