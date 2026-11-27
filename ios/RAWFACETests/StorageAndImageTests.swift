import Foundation
import ImageIO
import Testing
import UIKit
import UniformTypeIdentifiers
@testable import RAWFACE

@MainActor
struct HistoryStoreTests {
    /// The directory name contains spaces, like the real "Application Support" location.
    private func makeStore() -> (HistoryStore, URL) {
        let directory = FileManager.default.temporaryDirectory.appending(path: "RAWFACE Tests \(UUID().uuidString)", directoryHint: .isDirectory)
        return (HistoryStore(directory: directory), directory)
    }

    private func sampleResult(id: String = UUID().uuidString) throws -> AnalysisResult {
        let url = try #require(BundleToken.fixtureURL("analysis-adult"))
        var json = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        json["id"] = id
        let data = try JSONSerialization.data(withJSONObject: json)
        return try JSONCoding.makeDecoder().decode(AnalysisResult.self, from: data)
    }

    @Test func persistsAndReloadsHistory() throws {
        let (store, directory) = makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }
        try store.add(try sampleResult(id: "a"), photo: nil)
        try store.add(try sampleResult(id: "b"), photo: Data([0xFF, 0xD8, 0xFF, 0xD9]))

        let reloaded = HistoryStore(directory: directory)
        #expect(reloaded.records.count == 2)
        #expect(reloaded.storedPhotoCount == 1)
        #expect(reloaded.record(id: "b")?.photoFileName == "b.jpg")
    }

    @Test func deletesSingleAnalysisAndItsPhoto() throws {
        let (store, directory) = makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }
        try store.add(try sampleResult(id: "a"), photo: Data([1, 2, 3]))
        let record = try #require(store.record(id: "a"))
        #expect(store.photoData(for: record) != nil)

        try store.delete("a")
        #expect(store.records.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: directory.appending(path: "Photos/a.jpg").path(percentEncoded: false)))
    }

    @Test func deletesAllPhotosButKeepsAnalyses() throws {
        let (store, directory) = makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }
        try store.add(try sampleResult(id: "a"), photo: Data([1]))
        try store.add(try sampleResult(id: "b"), photo: Data([2]))

        try store.deleteAllPhotos()
        #expect(store.records.count == 2)
        #expect(store.storedPhotoCount == 0)
        #expect(HistoryStore(directory: directory).storedPhotoCount == 0)
    }

    @Test func deleteEverythingWipesDisk() throws {
        let (store, directory) = makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }
        try store.add(try sampleResult(), photo: Data([1]))
        store.deleteEverything()
        #expect(store.records.isEmpty)
        #expect(HistoryStore(directory: directory).records.isEmpty)
    }
}

struct ImagePreparationTests {
    /// Builds a large JPEG carrying GPS and camera metadata, like a photo from the library.
    private func jpegWithLocation(width: Int, height: Int) throws -> Data {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            return format
        }())
        let image = renderer.image { context in
            UIColor.darkGray.setFill()
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        }
        let cgImage = try #require(image.cgImage)
        let output = NSMutableData()
        let destination = try #require(CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil))
        let properties: [CFString: Any] = [
            kCGImagePropertyGPSDictionary: [
                kCGImagePropertyGPSLatitude: 51.5007,
                kCGImagePropertyGPSLatitudeRef: "N",
                kCGImagePropertyGPSLongitude: 0.1246,
                kCGImagePropertyGPSLongitudeRef: "W",
            ],
            kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFModel: "Test Camera"],
        ]
        CGImageDestinationAddImage(destination, cgImage, properties as CFDictionary)
        #expect(CGImageDestinationFinalize(destination))
        return output as Data
    }

    private func properties(of data: Data) throws -> [CFString: Any] {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        return (CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]) ?? [:]
    }

    @Test func stripsLocationMetadataAndDownsizes() throws {
        let original = try jpegWithLocation(width: 3000, height: 4000)
        #expect(try properties(of: original)[kCGImagePropertyGPSDictionary] != nil)

        let prepared = try ImagePreparation.prepareSync(original)
        let output = try properties(of: prepared.jpegData)
        #expect(output[kCGImagePropertyGPSDictionary] == nil)
        #expect(max(prepared.pixelWidth, prepared.pixelHeight) <= ImagePreparation.maxPixelSize)
        #expect(prepared.jpegData.count <= ImagePreparation.maxUploadBytes)
    }

    @Test func flagsPhotosWithoutAFaceAsBlocking() throws {
        let prepared = try ImagePreparation.prepareSync(try jpegWithLocation(width: 800, height: 1000))
        #expect(prepared.report.faceCount == 0)
        #expect(prepared.report.isBlocking)
    }

    @Test func rejectsUnreadableData() {
        #expect(throws: ImagePreparationError.self) {
            try ImagePreparation.prepareSync(Data("not an image".utf8))
        }
    }
}
