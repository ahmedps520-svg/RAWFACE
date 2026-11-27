import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

/// Result of preparing a photo for upload: a compressed, metadata-free JPEG plus on-device quality checks.
struct PreparedPhoto: Sendable {
    let jpegData: Data
    let pixelWidth: Int
    let pixelHeight: Int
    let report: QualityReport
}

struct QualityCheck: Identifiable, Sendable, Hashable {
    enum Status: Sendable, Hashable {
        case pass, warning, fail, reminder
    }

    let id: String
    let title: String
    let message: String
    let status: Status
}

struct QualityReport: Sendable, Hashable {
    let faceCount: Int
    let checks: [QualityCheck]

    /// Blocking problems that make an analysis pointless (no face, several people, far too dark or small).
    var isBlocking: Bool { checks.contains { $0.status == .fail } }
    var hasWarnings: Bool { checks.contains { $0.status == .warning } }
}

enum ImagePreparationError: LocalizedError {
    case unreadable
    case encodingFailed

    var errorDescription: String? {
        switch self {
        case .unreadable: "This image couldn't be read. Please choose a different photo."
        case .encodingFailed: "This image couldn't be prepared for upload. Please try another photo."
        }
    }
}

enum ImagePreparation {
    /// Long edge sent to the backend. Claude downsizes anything larger, so bigger uploads only add latency.
    static let maxPixelSize = 1568
    static let maxUploadBytes = 1_500_000

    /// Prepares photo data off the main thread: downsamples (applying EXIF orientation), re-encodes as
    /// JPEG without any metadata (this strips GPS/location and device information), and runs Vision checks.
    static func prepare(_ data: Data) async throws -> PreparedPhoto {
        try await Task.detached(priority: .userInitiated) {
            try prepareSync(data)
        }.value
    }

    static func prepareSync(_ data: Data) throws -> PreparedPhoto {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary) else {
            throw ImagePreparationError.unreadable
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw ImagePreparationError.unreadable
        }
        let jpeg = try encodeJPEG(image)
        let report = analyzeQuality(image)
        return PreparedPhoto(jpegData: jpeg, pixelWidth: image.width, pixelHeight: image.height, report: report)
    }

    /// Encodes without copying any source properties, so EXIF, GPS and TIFF metadata are dropped.
    static func encodeJPEG(_ image: CGImage) throws -> Data {
        for quality in [0.82, 0.72, 0.6, 0.5] {
            let output = NSMutableData()
            guard let destination = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil) else {
                throw ImagePreparationError.encodingFailed
            }
            CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
            guard CGImageDestinationFinalize(destination) else { throw ImagePreparationError.encodingFailed }
            if output.length <= maxUploadBytes || quality == 0.5 {
                return output as Data
            }
        }
        throw ImagePreparationError.encodingFailed
    }

    /// Downsampled thumbnail for list rows.
    static func thumbnail(from data: Data, maxPixelSize: Int) -> CGImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }

    // MARK: - Quality checks

    static func analyzeQuality(_ image: CGImage) -> QualityReport {
        let faceRequest = VNDetectFaceRectanglesRequest()
        let qualityRequest = VNDetectFaceCaptureQualityRequest()
        let handler = VNImageRequestHandler(cgImage: image, orientation: .up, options: [:])
        try? handler.perform([faceRequest, qualityRequest])

        let faces = (faceRequest.results ?? []).filter { $0.confidence > 0.6 }
        // Ignore tiny background faces only when they are much smaller than the main face.
        let largest = faces.map { $0.boundingBox.width * $0.boundingBox.height }.max() ?? 0
        let significantFaces = faces.filter { $0.boundingBox.width * $0.boundingBox.height > largest * 0.15 }
        let face = significantFaces.max { ($0.boundingBox.width * $0.boundingBox.height) < ($1.boundingBox.width * $1.boundingBox.height) }

        var checks: [QualityCheck] = []

        switch significantFaces.count {
        case 0:
            checks.append(.init(id: "face", title: "Face", message: "No face detected. Make sure your whole face is visible and in focus.", status: .fail))
        case 1:
            checks.append(.init(id: "face", title: "Face", message: "One face detected.", status: .pass))
        default:
            checks.append(.init(id: "face", title: "One person only", message: "\(significantFaces.count) faces detected. RAWFACE analyses one person at a time.", status: .fail))
        }

        if let face {
            let area = face.boundingBox.width * face.boundingBox.height
            if area < 0.03 {
                checks.append(.init(id: "size", title: "Framing", message: "Your face is too small in the frame. Move closer or crop the photo.", status: .fail))
            } else if area < 0.07 {
                checks.append(.init(id: "size", title: "Framing", message: "Your face is quite small in the frame. A closer photo gives a better analysis.", status: .warning))
            } else {
                checks.append(.init(id: "size", title: "Framing", message: "Face is well sized in the frame.", status: .pass))
            }

            let yaw = abs(face.yaw.map { Double(truncating: $0 as NSNumber) } ?? 0)
            let roll = abs(face.roll.map { Double(truncating: $0 as NSNumber) } ?? 0)
            if yaw > 0.45 || roll > 0.35 {
                checks.append(.init(id: "angle", title: "Angle", message: "Face the camera directly and keep your head level.", status: .warning))
            } else {
                checks.append(.init(id: "angle", title: "Angle", message: "Facing the camera.", status: .pass))
            }

            let brightness = averageLuminance(of: image, in: face.boundingBox)
            if brightness < 0.16 {
                checks.append(.init(id: "light", title: "Lighting", message: "Your face is too dark to assess. Face a window or a soft light source.", status: .fail))
            } else if brightness < 0.27 {
                checks.append(.init(id: "light", title: "Lighting", message: "Lighting is dim. Brighter, even light will improve the result.", status: .warning))
            } else if brightness > 0.86 {
                checks.append(.init(id: "light", title: "Lighting", message: "The face looks overexposed. Move away from direct light.", status: .warning))
            } else {
                checks.append(.init(id: "light", title: "Lighting", message: "Lighting looks adequate.", status: .pass))
            }

            let captureQuality = qualityRequest.results?.first?.faceCaptureQuality.map { Double(truncating: $0 as NSNumber) }
            if let captureQuality, captureQuality < 0.3 {
                checks.append(.init(id: "clarity", title: "Clarity", message: "The photo may be blurry, noisy or poorly lit. A sharper photo gives a better analysis.", status: .warning))
            } else {
                checks.append(.init(id: "clarity", title: "Clarity", message: "Image looks clear enough to analyse.", status: .pass))
            }
        }

        checks.append(.init(id: "filters", title: "No filters or sunglasses", message: "Use an unfiltered photo without sunglasses, masks or hands covering your face.", status: .reminder))
        checks.append(.init(id: "expression", title: "Neutral expression", message: "A relaxed, neutral expression gives the most consistent results.", status: .reminder))

        return QualityReport(faceCount: significantFaces.count, checks: checks)
    }

    /// Average luminance (0-1) inside a normalised Vision bounding box.
    static func averageLuminance(of image: CGImage, in normalizedRect: CGRect) -> Double {
        let ciImage = CIImage(cgImage: image)
        let extent = ciImage.extent
        // Vision uses a lower-left origin with normalised coordinates, which matches Core Image.
        let rect = CGRect(
            x: extent.minX + normalizedRect.minX * extent.width,
            y: extent.minY + normalizedRect.minY * extent.height,
            width: normalizedRect.width * extent.width,
            height: normalizedRect.height * extent.height
        ).intersection(extent)
        guard !rect.isEmpty,
              let filter = CIFilter(name: "CIAreaAverage", parameters: [kCIInputImageKey: ciImage, kCIInputExtentKey: CIVector(cgRect: rect)]),
              let output = filter.outputImage
        else { return 0.5 }

        var pixel = [UInt8](repeating: 0, count: 4)
        let context = CIContext(options: [.workingColorSpace: NSNull()])
        context.render(output, toBitmap: &pixel, rowBytes: 4, bounds: CGRect(origin: output.extent.origin, size: CGSize(width: 1, height: 1)), format: .RGBA8, colorSpace: nil)
        let red = Double(pixel[0]) / 255, green = Double(pixel[1]) / 255, blue = Double(pixel[2]) / 255
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue
    }
}
