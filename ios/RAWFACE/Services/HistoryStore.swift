import Foundation
import Observation
import UIKit

/// A saved analysis. Photos are only kept when the user explicitly opted in for that analysis.
struct AnalysisRecord: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let result: AnalysisResult
    var photoFileName: String?

    var createdAt: Date { result.createdAt }
}

/// On-device analysis history. Everything is written with `.completeFileProtection`, so it is
/// encrypted by iOS Data Protection whenever the device is locked. Nothing here is uploaded.
@MainActor
@Observable
final class HistoryStore {
    private(set) var records: [AnalysisRecord] = []
    private(set) var loadError: String?

    private let directory: URL
    private let photosDirectory: URL
    private var indexURL: URL { directory.appending(path: "history.json") }
    private let thumbnailCache = NSCache<NSString, UIImage>()

    init(directory: URL? = nil) {
        let base = directory ?? URL.applicationSupportDirectory.appending(path: "RAWFACE", directoryHint: .isDirectory)
        self.directory = base
        photosDirectory = base.appending(path: "Photos", directoryHint: .isDirectory)
        prepareDirectories()
        load()
    }

    var storedPhotoCount: Int { records.filter { $0.photoFileName != nil }.count }

    /// Records sorted oldest to newest, for charts.
    var chronological: [AnalysisRecord] { records.sorted { $0.createdAt < $1.createdAt } }

    func record(id: String) -> AnalysisRecord? { records.first { $0.id == id } }

    func add(_ result: AnalysisResult, photo: Data?) throws {
        var record = AnalysisRecord(id: result.id, result: result, photoFileName: nil)
        if let photo {
            let fileName = "\(result.id).jpg"
            try photo.write(to: photosDirectory.appending(path: fileName), options: [.atomic, .completeFileProtection])
            record.photoFileName = fileName
        }
        records.removeAll { $0.id == result.id }
        records.insert(record, at: 0)
        try persist()
    }

    func delete(_ id: String) throws {
        guard let record = record(id: id) else { return }
        if let fileName = record.photoFileName {
            try? FileManager.default.removeItem(at: photosDirectory.appending(path: fileName))
            thumbnailCache.removeObject(forKey: fileName as NSString)
        }
        records.removeAll { $0.id == id }
        try persist()
    }

    /// Removes every saved photo but keeps the text analyses.
    func deleteAllPhotos() throws {
        try? FileManager.default.removeItem(at: photosDirectory)
        thumbnailCache.removeAllObjects()
        prepareDirectories()
        records = records.map { record in
            var updated = record
            updated.photoFileName = nil
            return updated
        }
        try persist()
    }

    /// Removes all local RAWFACE data (used for "delete all" and account deletion).
    func deleteEverything() {
        try? FileManager.default.removeItem(at: directory)
        thumbnailCache.removeAllObjects()
        records = []
        prepareDirectories()
    }

    func photoData(for record: AnalysisRecord) -> Data? {
        guard let fileName = record.photoFileName else { return nil }
        return try? Data(contentsOf: photosDirectory.appending(path: fileName))
    }

    func thumbnail(for record: AnalysisRecord) -> UIImage? {
        guard let fileName = record.photoFileName else { return nil }
        if let cached = thumbnailCache.object(forKey: fileName as NSString) { return cached }
        guard let data = photoData(for: record),
              let cgImage = ImagePreparation.thumbnail(from: data, maxPixelSize: 240)
        else { return nil }
        let image = UIImage(cgImage: cgImage)
        thumbnailCache.setObject(image, forKey: fileName as NSString)
        return image
    }

    // MARK: - Persistence

    private func prepareDirectories() {
        let manager = FileManager.default
        try? manager.createDirectory(at: photosDirectory, withIntermediateDirectories: true, attributes: [
            .protectionKey: FileProtectionType.complete,
        ])
        // Photos never leave the device, including through iCloud/iTunes backups.
        var photos = photosDirectory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? photos.setResourceValues(values)
    }

    private func load() {
        guard FileManager.default.fileExists(atPath: indexURL.path(percentEncoded: false)) else { return }
        do {
            let data = try Data(contentsOf: indexURL)
            records = try JSONCoding.makeDecoder().decode([AnalysisRecord].self, from: data)
                .sorted { $0.createdAt > $1.createdAt }
        } catch {
            loadError = "Your analysis history couldn't be read."
        }
    }

    private func persist() throws {
        let data = try JSONCoding.makeEncoder().encode(records)
        try data.write(to: indexURL, options: [.atomic, .completeFileProtection])
    }
}
