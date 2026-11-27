import SwiftUI

/// RAWFACE visual language: near-black canvas, charcoal surfaces, white type,
/// restrained red reserved for findings that matter.
enum Theme {
    enum Palette {
        static let background = Color(hex: 0x090909)
        static let surface = Color(hex: 0x151515)
        static let surfaceRaised = Color(hex: 0x1C1C1C)
        static let stroke = Color(hex: 0x262626)
        static let strokeStrong = Color(hex: 0x3A3A3A)
        static let textPrimary = Color(hex: 0xF5F5F5)
        static let textSecondary = Color(hex: 0x8E8E8E)
        static let textTertiary = Color(hex: 0x5E5E5E)
        static let accent = Color(hex: 0xE5383B)
        static let accentMuted = Color(hex: 0xE5383B).opacity(0.14)
        static let positive = Color(hex: 0xF5F5F5)
        static let caution = Color(hex: 0xC9A227)
    }

    enum Radius {
        static let small: CGFloat = 4
        static let medium: CGFloat = 8
    }

    enum Spacing {
        static let xs: CGFloat = 4
        static let s: CGFloat = 8
        static let m: CGFloat = 16
        static let l: CGFloat = 24
        static let xl: CGFloat = 32
        static let xxl: CGFloat = 48
        static let gutter: CGFloat = 20
    }

    enum Typography {
        static func display(_ size: CGFloat = 44) -> Font {
            .system(size: size, weight: .bold).width(.condensed)
        }

        static func title(_ size: CGFloat = 28) -> Font {
            .system(size: size, weight: .semibold)
        }

        static let headline = Font.system(size: 17, weight: .semibold)
        static let body = Font.system(size: 16, weight: .regular)
        static let callout = Font.system(size: 15, weight: .regular)
        static let footnote = Font.system(size: 13, weight: .regular)

        /// Uppercase micro-label used for section headers and metadata.
        static let label = Font.system(size: 11, weight: .semibold).width(.expanded)

        static func score(_ size: CGFloat) -> Font {
            .system(size: size, weight: .heavy).width(.condensed).monospacedDigit()
        }

        static let wordmark = Font.system(size: 15, weight: .black).width(.expanded)
    }

    /// Colour for a 0-100 presentation score: white when strong, grey mid-range, red when weak.
    static func scoreColor(_ score: Int) -> Color {
        switch score {
        case 75...: Palette.textPrimary
        case 50..<75: Color(hex: 0xBDBDBD)
        default: Palette.accent
        }
    }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: opacity
        )
    }
}

extension View {
    /// Applies the standard RAWFACE screen background.
    func rawfaceScreen() -> some View {
        background(Theme.Palette.background.ignoresSafeArea())
            .foregroundStyle(Theme.Palette.textPrimary)
    }
}
