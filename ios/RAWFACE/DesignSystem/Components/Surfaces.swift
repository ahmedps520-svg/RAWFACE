import SwiftUI

/// Charcoal surface with a hairline border. Deliberately low radius and no shadow.
struct Panel<Content: View>: View {
    var padding: CGFloat = Theme.Spacing.m
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            content
        }
        .padding(padding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Palette.surface)
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous)
                .stroke(Theme.Palette.stroke, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous))
    }
}

/// Uppercase micro-label, e.g. "STRENGTHS" or "AI OPINION".
struct MicroLabel: View {
    let text: String
    var color: Color = Theme.Palette.textSecondary

    init(_ text: String, color: Color = Theme.Palette.textSecondary) {
        self.text = text
        self.color = color
    }

    var body: some View {
        Text(text)
            .font(Theme.Typography.label)
            .tracking(1.8)
            .textCase(.uppercase)
            .foregroundStyle(color)
    }
}

/// Section heading with an index number, used throughout the results dashboard.
struct SectionHeader: View {
    let index: String?
    let title: String
    var trailing: String?

    init(_ title: String, index: String? = nil, trailing: String? = nil) {
        self.title = title
        self.index = index
        self.trailing = trailing
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Theme.Spacing.s) {
            if let index {
                Text(index)
                    .font(Theme.Typography.label)
                    .foregroundStyle(Theme.Palette.textTertiary)
                    .monospacedDigit()
            }
            MicroLabel(title, color: Theme.Palette.textPrimary)
            Spacer(minLength: 0)
            if let trailing {
                MicroLabel(trailing, color: Theme.Palette.textTertiary)
            }
        }
        .padding(.bottom, Theme.Spacing.xs)
    }
}

/// Small bordered tag, e.g. the age-group label or "AI OPINION".
struct Tag: View {
    let text: String
    var color: Color = Theme.Palette.textSecondary
    var filled = false

    var body: some View {
        Text(text)
            .font(.system(size: 10, weight: .bold).width(.expanded))
            .tracking(1.4)
            .textCase(.uppercase)
            .foregroundStyle(filled ? Theme.Palette.background : color)
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(filled ? color : .clear)
            .overlay(
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .stroke(color.opacity(filled ? 0 : 0.6), lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
    }
}

/// RAWFACE wordmark.
struct Wordmark: View {
    var size: CGFloat = 15

    var body: some View {
        Text("RAWFACE")
            .font(.system(size: size, weight: .black).width(.expanded))
            .tracking(size * 0.42)
            .foregroundStyle(Theme.Palette.textPrimary)
            .accessibilityLabel("RAWFACE")
    }
}

/// Thin divider in the stroke colour.
struct Hairline: View {
    var body: some View {
        Rectangle()
            .fill(Theme.Palette.stroke)
            .frame(height: 1)
    }
}

/// Bullet row with a leading marker; the marker turns red for high-priority findings.
struct FindingRow: View {
    let title: String
    let detail: String?
    var marker: Color = Theme.Palette.textTertiary
    var badge: String?

    var body: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.m) {
            Rectangle()
                .fill(marker)
                .frame(width: 2)
                .frame(minHeight: 18)
                .padding(.top, 3)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline) {
                    Text(title)
                        .font(Theme.Typography.headline)
                        .foregroundStyle(Theme.Palette.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Theme.Spacing.s)
                    if let badge {
                        Tag(text: badge, color: marker)
                    }
                }
                if let detail, !detail.isEmpty {
                    Text(detail)
                        .font(Theme.Typography.callout)
                        .foregroundStyle(Theme.Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}
