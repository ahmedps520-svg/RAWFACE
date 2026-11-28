import Foundation
import Testing
@testable import RAWFACE

/// Decodes fixtures generated from the backend's own presenter code
/// (backend/scripts/export-contract-fixtures.ts), so a contract change breaks these tests.
struct ContractTests {
    private func fixture(_ name: String) throws -> Data {
        try Data(contentsOf: try #require(BundleToken.fixtureURL(name)))
    }

    @Test func decodesAdultAnalysis() throws {
        let result = try JSONCoding.makeDecoder().decode(AnalysisResult.self, from: fixture("analysis-adult"))
        #expect(result.ageGroup == .adult)
        #expect(result.ageGroupLabel == "Adult analysis")
        #expect(result.depth == .standard)
        // Adults: every score is about looks; there are no photo-quality scores.
        #expect(result.scores.isEmpty)
        #expect(result.isLooksScore)
        #expect(result.displayScore == 64)
        #expect(result.presentationIndex == 64)
        #expect(result.appearance?.potential.score == 72)
        #expect(result.appearance?.dimensions.map(\.key) == ["facial_harmony", "symmetry", "skin", "facial_definition", "eye_area", "grooming"])
        #expect(result.improvements.first?.priority == .high)
        #expect(result.actionPlan.first?.timeframe == .today)
        #expect(result.safeguards.minorSafeguardsApplied == false)
        #expect(result.disclaimer.contains("subjective opinion"))
        // Fractional-second ISO 8601 timestamps from the backend.
        #expect(abs(result.createdAt.timeIntervalSince1970 - 1_795_774_530.123) < 0.01)
    }

    @Test func decodesTeenAnalysisWithSafeguards() throws {
        let result = try JSONCoding.makeDecoder().decode(AnalysisResult.self, from: fixture("analysis-teen"))
        #expect(result.ageGroup == .teen)
        #expect(result.ageGroupLabel == "Teen analysis")
        #expect(result.safeguards.minorSafeguardsApplied)
        #expect(!result.observations.contains { $0.area == "symmetry" })
        // Teens never get a looks score.
        #expect(result.appearance == nil)
        #expect(!result.isLooksScore)
        #expect(result.displayScore == result.presentationIndex)
        #expect(result.scores.map(\.key) == [.lighting, .imageClarity, .composition, .grooming])
        #expect(result.presentationIndex == 71)
    }

    @Test func roundTripsThroughLocalStorageEncoding() throws {
        let original = try JSONCoding.makeDecoder().decode(AnalysisResult.self, from: fixture("analysis-adult"))
        let data = try JSONCoding.makeEncoder().encode(original)
        let decoded = try JSONCoding.makeDecoder().decode(AnalysisResult.self, from: data)
        #expect(decoded == original)
    }

    @Test func decodesErrorEnvelope() throws {
        let envelope = try JSONCoding.makeDecoder().decode(APIErrorEnvelope.self, from: fixture("error-image-rejected"))
        #expect(envelope.error.code == "image_rejected")
        #expect(envelope.error.details?.issues?.first?.type == "multiple_people")
        #expect(envelope.error.details?.retakeGuidance == "Use a photo with only you in it.")
    }

    @Test func decodesAnalysesSavedBeforeTheLooksScore() throws {
        var json = try #require(try JSONSerialization.jsonObject(with: fixture("analysis-adult")) as? [String: Any])
        json.removeValue(forKey: "mainScore")
        json.removeValue(forKey: "appearance")
        let result = try JSONCoding.makeDecoder().decode(AnalysisResult.self, from: JSONSerialization.data(withJSONObject: json))
        #expect(result.displayScore == result.presentationIndex)
        #expect(result.appearance == nil)
    }

    @Test func toleratesUnknownEnumValues() throws {
        let json = #"{"title":"t","detail":"d","priority":"critical","category":"new"}"#
        let item = try JSONCoding.makeDecoder().decode(Improvement.self, from: Data(json.utf8))
        #expect(item.priority == .unknown)
    }

    @Test(arguments: [(13, AgeGroup.teen), (17, .teen), (18, .youngAdult), (24, .youngAdult), (25, .adult), (80, .adult)])
    func ageGroupsMatchBackend(age: Int, expected: AgeGroup) {
        #expect(AgeGroup(age: age) == expected)
    }
}

/// Anchor class used to find the test bundle's resources.
final class BundleToken {
    static func fixtureURL(_ name: String) -> URL? {
        let bundle = Bundle(for: BundleToken.self)
        return bundle.url(forResource: name, withExtension: "json")
            ?? bundle.url(forResource: name, withExtension: "json", subdirectory: "Fixtures")
    }
}
