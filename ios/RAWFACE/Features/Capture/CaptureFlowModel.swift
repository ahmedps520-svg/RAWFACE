import Foundation
import Observation
import UIKit

/// Drives the photo → checks → consent → analysis → results flow.
@MainActor
@Observable
final class CaptureFlowModel {
    enum Step: Equatable {
        case choose
        case preparing
        case review
        case analyzing
        case result(AnalysisResult)
    }

    private(set) var step: Step = .choose
    private(set) var previewImage: UIImage?
    private(set) var prepared: PreparedPhoto?
    private(set) var prepareError: String?
    private(set) var analysisError: APIError?
    private(set) var saveError: String?

    var processingConsent = false
    var savePhoto = false
    var depth: AnalysisDepth = .standard

    private var work: Task<Void, Never>?

    var canAnalyze: Bool {
        guard let prepared else { return false }
        return processingConsent && !prepared.report.isBlocking
    }

    func load(_ data: Data) {
        work?.cancel()
        step = .preparing
        prepareError = nil
        analysisError = nil
        work = Task {
            do {
                let photo = try await ImagePreparation.prepare(data)
                guard !Task.isCancelled else { return }
                prepared = photo
                previewImage = UIImage(data: photo.jpegData)
                step = .review
            } catch {
                prepareError = (error as? LocalizedError)?.errorDescription ?? "This photo couldn't be read."
                step = .choose
            }
        }
    }

    func analyze(using model: AppModel) {
        guard canAnalyze, let prepared, let age = model.age else { return }
        analysisError = nil
        saveError = nil
        step = .analyzing
        let body = AnalysisRequestBody(
            image: .init(data: prepared.jpegData.base64EncodedString(), mediaType: "image/jpeg"),
            age: age,
            consent: .init(processing: processingConsent),
            depth: depth
        )
        let keepPhoto = savePhoto
        work = Task {
            do {
                let result = try await model.api.analyze(body)
                do {
                    try model.history.add(result, photo: keepPhoto ? prepared.jpegData : nil)
                } catch {
                    saveError = "The analysis couldn't be saved to your history."
                }
                step = .result(result)
                if !keepPhoto { discardPhoto() }
                await model.refreshAccount()
            } catch let error as APIError {
                switch error {
                case .cancelled:
                    step = .review
                case .unauthorized:
                    model.handleSessionExpired()
                default:
                    analysisError = error
                    step = .review
                    if error.code == "daily_limit_reached" || error.code == "pro_required" {
                        await model.refreshAccount()
                    }
                }
            } catch {
                analysisError = .invalidResponse
                step = .review
            }
        }
    }

    func cancelAnalysis() {
        work?.cancel()
        work = nil
        step = .review
    }

    /// Clears the photo and starts again (retake / replace).
    func reset() {
        work?.cancel()
        discardPhoto()
        processingConsent = false
        analysisError = nil
        prepareError = nil
        step = .choose
    }

    func showPrepareError(_ message: String) {
        prepareError = message
        step = .choose
    }

    /// Drops every in-memory copy of the photo once it is no longer needed.
    private func discardPhoto() {
        prepared = nil
        previewImage = nil
    }
}
