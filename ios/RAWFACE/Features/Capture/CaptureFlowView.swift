import PhotosUI
import SwiftUI

struct CaptureFlowView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var flow = CaptureFlowModel()

    var body: some View {
        NavigationStack {
            Group {
                switch flow.step {
                case .choose:
                    ChoosePhotoView(flow: flow)
                case .preparing:
                    PreparingView()
                case .review:
                    ReviewPhotoView(flow: flow)
                case .analyzing:
                    AnalyzingView(image: flow.previewImage) { flow.cancelAnalysis() }
                case let .result(result):
                    ResultsView(result: result, photo: nil, recordID: result.id, saveError: flow.saveError)
                }
            }
            .rawfaceScreen()
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Theme.Palette.background, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if flow.step != .analyzing {
                        Button {
                            dismiss()
                        } label: {
                            if case .result = flow.step {
                                Text("Done").fontWeight(.semibold)
                            } else {
                                Image(systemName: "xmark").font(.system(size: 15, weight: .semibold))
                            }
                        }
                        .accessibilityLabel(flow.step == .choose ? "Close" : "Done")
                    }
                }
                ToolbarItem(placement: .principal) { Wordmark(size: 13) }
            }
        }
        .interactiveDismissDisabled(flow.step == .analyzing)
        .animation(.easeInOut(duration: 0.3), value: flow.step)
        .tint(Theme.Palette.textPrimary)
        .preferredColorScheme(.dark)
    }
}

// MARK: - Choose

private struct ChoosePhotoView: View {
    @Bindable var flow: CaptureFlowModel
    @State private var pickerItem: PhotosPickerItem?
    @State private var showCamera = false
    @State private var showCameraDenied = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.l) {
                VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                    MicroLabel("Step 1 of 3 · Photo")
                    Text("Your photo")
                        .font(Theme.Typography.display(40))
                    Text("One clear photo of your face. It's compressed and stripped of location data before it leaves your phone.")
                        .font(Theme.Typography.body)
                        .foregroundStyle(Theme.Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Panel {
                    MicroLabel("For an accurate analysis")
                    GuidelineRow(icon: "person.fill", text: "Only you in the photo")
                    GuidelineRow(icon: "face.smiling", text: "Face clearly visible, looking at the camera")
                    GuidelineRow(icon: "sun.max", text: "Soft, even light: face a window")
                    GuidelineRow(icon: "eyeglasses", text: "No sunglasses, masks or hands covering your face")
                    GuidelineRow(icon: "camera.filters", text: "No beauty filters or heavy editing")
                    GuidelineRow(icon: "minus", text: "A relaxed, neutral expression")
                }

                if let error = flow.prepareError {
                    ErrorPanel(title: "Couldn't use that photo", message: error)
                }

                VStack(spacing: Theme.Spacing.s) {
                    Button("Take photo") { openCamera() }
                        .buttonStyle(.primary)
                        .disabled(!CameraPicker.isAvailable)

                    PhotosPicker(selection: $pickerItem, matching: .images, photoLibrary: .shared()) {
                        Text("Choose from library")
                    }
                    .buttonStyle(.secondary)

                    if !CameraPicker.isAvailable {
                        Text("The camera isn't available on this device. Choose a photo from your library instead.")
                            .font(Theme.Typography.footnote)
                            .foregroundStyle(Theme.Palette.textTertiary)
                    }
                }
            }
            .padding(.horizontal, Theme.Spacing.gutter)
            .padding(.vertical, Theme.Spacing.l)
        }
        .onChange(of: pickerItem) { _, item in
            guard let item else { return }
            Task {
                do {
                    if let data = try await item.loadTransferable(type: Data.self) {
                        flow.load(data)
                    } else {
                        flow.showPrepareError("This photo couldn't be loaded. Please choose another.")
                    }
                } catch {
                    flow.showPrepareError("This photo couldn't be loaded from your library. If it's stored in iCloud, check your connection.")
                }
                pickerItem = nil
            }
        }
        .fullScreenCover(isPresented: $showCamera) {
            CameraPicker { data in
                showCamera = false
                flow.load(data)
            } onCancel: {
                showCamera = false
            }
            .ignoresSafeArea()
        }
        .alert("Camera access is off", isPresented: $showCameraDenied) {
            Button("Open Settings") {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Allow camera access in Settings to take a photo, or choose one from your library.")
        }
    }

    private func openCamera() {
        switch CameraPermission.current {
        case .authorized:
            showCamera = true
        case .notDetermined:
            Task {
                if await CameraPermission.request() { showCamera = true } else { showCameraDenied = true }
            }
        case .denied:
            showCameraDenied = true
        }
    }
}

private struct GuidelineRow: View {
    let icon: String
    let text: String

    var body: some View {
        HStack(spacing: Theme.Spacing.m) {
            Image(systemName: icon)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Palette.textSecondary)
                .frame(width: 20)
            Text(text)
                .font(Theme.Typography.callout)
        }
        .padding(.vertical, 2)
    }
}

private struct PreparingView: View {
    var body: some View {
        VStack(spacing: Theme.Spacing.m) {
            ProgressView().tint(Theme.Palette.textSecondary)
            MicroLabel("Checking your photo")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Review

private struct ReviewPhotoView: View {
    @Bindable var flow: CaptureFlowModel
    @Environment(AppModel.self) private var app
    @Environment(SubscriptionStore.self) private var subscriptions
    @State private var showPaywall = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Theme.Spacing.l) {
                VStack(alignment: .leading, spacing: Theme.Spacing.s) {
                    MicroLabel("Step 2 of 3 · Review")
                    Text("Check your photo")
                        .font(Theme.Typography.display(40))
                }

                if let image = flow.previewImage {
                    PhotoFrame(image: image)
                }

                Button("Retake or replace photo") { flow.reset() }
                    .buttonStyle(.secondary)

                if let report = flow.prepared?.report {
                    QualityReportView(report: report)
                }

                if let error = flow.analysisError {
                    AnalysisErrorView(error: error) { showPaywall = true }
                }

                depthPicker
                consentSection

                Button("Analyse photo") { flow.analyze(using: app) }
                    .buttonStyle(.primary)
                    .disabled(!flow.canAnalyze)

                if let report = flow.prepared?.report, report.isBlocking {
                    Text("Fix the issues marked above, then retake or replace the photo.")
                        .font(Theme.Typography.footnote)
                        .foregroundStyle(Theme.Palette.accent)
                } else if !flow.processingConsent {
                    Text("Confirm consent above to continue.")
                        .font(Theme.Typography.footnote)
                        .foregroundStyle(Theme.Palette.textTertiary)
                }
            }
            .padding(.horizontal, Theme.Spacing.gutter)
            .padding(.vertical, Theme.Spacing.l)
        }
        .sheet(isPresented: $showPaywall) { PaywallView() }
    }

    private var depthPicker: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            MicroLabel("Analysis depth")
            HStack(spacing: Theme.Spacing.s) {
                DepthOption(title: "Standard", subtitle: "Key findings", selected: flow.depth == .standard) {
                    flow.depth = .standard
                }
                DepthOption(title: "Detailed", subtitle: subscriptions.isPro ? "Extended guidance" : "RAWFACE PRO", selected: flow.depth == .detailed) {
                    if subscriptions.isPro { flow.depth = .detailed } else { showPaywall = true }
                }
            }
        }
    }

    private var consentSection: some View {
        Panel {
            Toggle(isOn: $flow.processingConsent) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("I consent to RAWFACE processing this photo")
                        .font(Theme.Typography.callout.weight(.semibold))
                    Text("The photo is sent securely to RAWFACE and our AI provider to generate this analysis, then discarded. It is never stored on our servers or used for training.")
                        .font(Theme.Typography.footnote)
                        .foregroundStyle(Theme.Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Hairline().padding(.vertical, Theme.Spacing.xs)
            Toggle(isOn: $flow.savePhoto) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Save photo with this analysis")
                        .font(Theme.Typography.callout.weight(.semibold))
                    Text("Off by default. Saved photos stay encrypted on this device and can be deleted in Settings.")
                        .font(Theme.Typography.footnote)
                        .foregroundStyle(Theme.Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .toggleStyle(SwitchToggleStyle(tint: Theme.Palette.textPrimary))
    }
}

private struct DepthOption: View {
    let title: String
    let subtitle: String
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Theme.Typography.callout.weight(.semibold))
                Text(subtitle).font(Theme.Typography.footnote).foregroundStyle(Theme.Palette.textSecondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Theme.Spacing.m)
            .background(selected ? Theme.Palette.surfaceRaised : Theme.Palette.surface)
            .overlay(
                RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous)
                    .stroke(selected ? Theme.Palette.textPrimary : Theme.Palette.stroke, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

struct PhotoFrame: View {
    let image: UIImage

    var body: some View {
        // The frame is sized by the screen, not the photo: a fill-scaled image reports its own
        // (wider) size, which would stretch the whole page past the screen edges.
        Color.clear
            .frame(maxWidth: .infinity)
            .frame(height: 380)
            .overlay {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
            }
            .clipped()
            .overlay(
                CornerBrackets(length: 22)
                    .stroke(Theme.Palette.textPrimary.opacity(0.85), lineWidth: 1.5)
                    .padding(Theme.Spacing.m)
            )
            .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous))
            .accessibilityLabel("Selected photo")
    }
}

private struct QualityReportView: View {
    let report: QualityReport

    var body: some View {
        Panel {
            HStack {
                MicroLabel("On-device photo check")
                Spacer()
                if report.isBlocking {
                    Tag(text: "Needs a new photo", color: Theme.Palette.accent)
                } else if report.hasWarnings {
                    Tag(text: "Usable", color: Theme.Palette.caution)
                } else {
                    Tag(text: "Looks good", color: Theme.Palette.textPrimary)
                }
            }
            ForEach(report.checks) { check in
                HStack(alignment: .top, spacing: Theme.Spacing.m) {
                    Image(systemName: icon(for: check.status))
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(color(for: check.status))
                        .frame(width: 18)
                        .padding(.top, 2)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(check.title).font(Theme.Typography.callout.weight(.semibold))
                        Text(check.message)
                            .font(Theme.Typography.footnote)
                            .foregroundStyle(Theme.Palette.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.vertical, 2)
            }
        }
    }

    private func icon(for status: QualityCheck.Status) -> String {
        switch status {
        case .pass: "checkmark"
        case .warning: "exclamationmark.triangle"
        case .fail: "xmark"
        case .reminder: "circle"
        }
    }

    private func color(for status: QualityCheck.Status) -> Color {
        switch status {
        case .pass: Theme.Palette.textPrimary
        case .warning: Theme.Palette.caution
        case .fail: Theme.Palette.accent
        case .reminder: Theme.Palette.textTertiary
        }
    }
}

private struct AnalysisErrorView: View {
    let error: APIError
    let onUpgrade: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.s) {
            ErrorPanel(title: error.title, message: error.errorDescription ?? "Please try again.")
            if let issues = error.details?.issues, !issues.isEmpty {
                Panel {
                    MicroLabel("What Claude saw")
                    ForEach(issues, id: \.self) { issue in
                        FindingRow(title: issue.description, detail: nil, marker: issue.severity == "blocking" ? Theme.Palette.accent : Theme.Palette.textTertiary)
                    }
                    if let guidance = error.details?.retakeGuidance, !guidance.isEmpty {
                        Text(guidance)
                            .font(Theme.Typography.footnote)
                            .foregroundStyle(Theme.Palette.textSecondary)
                            .padding(.top, Theme.Spacing.xs)
                    }
                }
            }
            if error.code == "daily_limit_reached" || error.code == "pro_required" {
                Button("See RAWFACE PRO", action: onUpgrade)
                    .buttonStyle(.secondary)
            }
        }
    }
}
