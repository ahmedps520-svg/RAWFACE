import Foundation

/// Analysis returned by `POST /v1/analyses`. Mirrors `AnalysisResponse` in backend/src/analysis/present.ts.
/// The response never contains the user's exact age, only the age group.
struct AnalysisResult: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let createdAt: Date
    let promptVersion: String
    let model: String
    let ageGroup: AgeGroup
    let ageGroupLabel: String
    let depth: AnalysisDepth
    let presentationIndex: Int
    /// The headline number: the looks score for adults, the presentation score for teens.
    /// Optional because analyses saved before the looks score existed don't have it.
    let mainScore: MainScore?
    /// Adults only: the AI's looks assessment. Nil for teens and for older saved analyses.
    let appearance: Appearance?
    let scores: [DimensionScore]
    let headline: String
    let overview: String
    let overallAssessment: String
    let imageCheck: ImageCheck
    let observations: [VisualObservation]
    let strengths: [Strength]
    let improvements: [Improvement]
    let hairstyle: Hairstyle
    let grooming: [GroomingItem]
    let skincare: [SkincareItem]
    let photography: [PhotoTip]
    let actionPlan: [ActionStep]
    let safeguards: Safeguards
    let disclaimer: String

    func score(for key: ScoreKey) -> DimensionScore? {
        scores.first { $0.key == key }
    }

    var displayScore: Int { mainScore?.score ?? presentationIndex }
    var isLooksScore: Bool { mainScore?.kind == "looks" }
    var displayScoreLabel: String { mainScore?.label ?? "Presentation score" }
}

struct MainScore: Codable, Hashable, Sendable {
    let kind: String
    let label: String
    let score: Int
    let caption: String
}

struct ScoreDetail: Codable, Hashable, Sendable {
    let score: Int
    let rationale: String
}

struct Appearance: Codable, Hashable, Sendable {
    let overall: ScoreDetail
    let potential: ScoreDetail
    let confidence: String
    let dimensions: [AppearanceDimension]

    var confidenceLabel: String {
        switch confidence {
        case "high": "High confidence"
        case "medium": "Medium confidence"
        default: "Low confidence: photo limits the read"
        }
    }
}

struct AppearanceDimension: Codable, Hashable, Sendable, Identifiable {
    let key: String
    let label: String
    let description: String
    let score: Int
    let rationale: String

    var id: String { key }
}

enum AgeGroup: String, Codable, Sendable, CaseIterable {
    case teen
    case youngAdult = "young_adult"
    case adult

    /// Groups mirror the backend's: 13-17 teen, 18-24 young adult, 25+ adult.
    init(age: Int) {
        switch age {
        case ..<18: self = .teen
        case 18..<25: self = .youngAdult
        default: self = .adult
        }
    }

    var analysisLabel: String {
        switch self {
        case .teen: "Teen analysis"
        case .youngAdult: "Young adult analysis"
        case .adult: "Adult analysis"
        }
    }

    var shortLabel: String {
        switch self {
        case .teen: "Teen"
        case .youngAdult: "Young adult"
        case .adult: "Adult"
        }
    }
}

enum AnalysisDepth: String, Codable, Sendable {
    case standard
    case detailed
}

enum ScoreKey: String, Codable, Sendable, CaseIterable {
    case lighting
    case imageClarity = "image_clarity"
    case composition
    case grooming

    var shortLabel: String {
        switch self {
        case .lighting: "Lighting"
        case .imageClarity: "Clarity"
        case .composition: "Composition"
        case .grooming: "Grooming"
        }
    }
}

struct DimensionScore: Codable, Hashable, Sendable, Identifiable {
    let key: ScoreKey
    let label: String
    let description: String
    let score: Int
    let rationale: String

    var id: String { key.rawValue }
}

struct ImageCheck: Codable, Hashable, Sendable {
    let verdict: String
    let issues: [ImageIssue]
    let retakeGuidance: String

    var hasCaveats: Bool { verdict == "analyzable_with_caveats" || !issues.isEmpty }
}

struct ImageIssue: Codable, Hashable, Sendable {
    let type: String
    let severity: String
    let description: String
}

/// Named to avoid shadowing Apple's `Observation` module, which `@Observable` expands into.
struct VisualObservation: Codable, Hashable, Sendable {
    let area: String
    let label: String
    let observation: String
    let suggestion: String
}

struct Strength: Codable, Hashable, Sendable {
    let title: String
    let detail: String
}

enum Priority: String, Codable, Sendable {
    case high, medium, low, unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = Priority(rawValue: raw) ?? .unknown
    }
}

struct Improvement: Codable, Hashable, Sendable {
    let title: String
    let detail: String
    let priority: Priority
    let category: String
}

struct Hairstyle: Codable, Hashable, Sendable {
    let currentAssessment: String
    let suggestions: [HairstyleSuggestion]
}

struct HairstyleSuggestion: Codable, Hashable, Sendable {
    let name: String
    let rationale: String
    let howToAsk: String
    let maintenance: String
}

struct GroomingItem: Codable, Hashable, Sendable {
    let area: String
    let recommendation: String
}

struct SkincareItem: Codable, Hashable, Sendable {
    let recommendation: String
    let why: String
}

struct PhotoTip: Codable, Hashable, Sendable {
    let tip: String
    let why: String
}

enum Timeframe: String, Codable, Sendable, CaseIterable {
    case today
    case thisWeek = "this_week"
    case thisMonth = "this_month"
    case unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = Timeframe(rawValue: raw) ?? .unknown
    }

    var title: String {
        switch self {
        case .today: "Today"
        case .thisWeek: "This week"
        case .thisMonth: "This month"
        case .unknown: "Later"
        }
    }
}

struct ActionStep: Codable, Hashable, Sendable {
    let timeframe: Timeframe
    let action: String
}

struct Safeguards: Codable, Hashable, Sendable {
    let minorSafeguardsApplied: Bool
    let itemsRemoved: Int
}
