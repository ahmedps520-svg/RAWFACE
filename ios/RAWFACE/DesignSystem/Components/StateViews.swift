import SwiftUI

/// Inline error with an optional retry action.
struct ErrorPanel: View {
    let title: String
    let message: String
    var retryTitle = "Try again"
    var retry: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            HStack(spacing: Theme.Spacing.s) {
                Rectangle().fill(Theme.Palette.accent).frame(width: 2, height: 16)
                Text(title).font(Theme.Typography.headline)
            }
            Text(message)
                .font(Theme.Typography.callout)
                .foregroundStyle(Theme.Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let retry {
                Button(retryTitle, action: retry)
                    .buttonStyle(.secondary)
                    .padding(.top, Theme.Spacing.xs)
            }
        }
        .padding(Theme.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Palette.accentMuted)
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous)
                .stroke(Theme.Palette.accent.opacity(0.35), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous))
    }
}

/// Muted placeholder for empty lists.
struct EmptyStatePanel: View {
    let title: String
    let message: String

    var body: some View {
        Panel(padding: Theme.Spacing.l) {
            Text(title).font(Theme.Typography.headline)
            Text(message)
                .font(Theme.Typography.callout)
                .foregroundStyle(Theme.Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Standard disclaimer that every AI assessment is an opinion.
struct OpinionDisclaimer: View {
    var text = "AI opinion based on one photo. Scores describe photo quality and visible presentation — not attractiveness, and not your worth."

    var body: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.s) {
            Image(systemName: "info.circle")
                .font(.system(size: 12))
                .foregroundStyle(Theme.Palette.textTertiary)
                .padding(.top, 2)
            Text(text)
                .font(Theme.Typography.footnote)
                .foregroundStyle(Theme.Palette.textTertiary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
