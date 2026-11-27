import SwiftUI

/// "First, how old are you?" Shown before the first photo, and from Settings to edit the age.
struct AgeEntryView: View {
    enum Mode { case initial, edit }

    let mode: Mode
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    /// `nil` = nothing chosen yet; `underMinimum` = the "Under 13" row.
    @State private var selection: Int?
    @State private var isConfirming = false

    private static let underMinimum = -1
    private var minimumAge: Int { model.configuration.minimumAge }
    private var ages: [Int] { Array(minimumAge...100) }
    private var chosenAge: Int? {
        guard let selection, selection != Self.underMinimum else { return nil }
        return selection
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Wordmark()
                Spacer()
                if mode == .edit {
                    Button("Cancel") { dismiss() }
                        .buttonStyle(.textLink)
                }
            }
            .padding(.top, Theme.Spacing.m)

            VStack(alignment: .leading, spacing: Theme.Spacing.m) {
                MicroLabel(mode == .initial ? "Before your first analysis" : "Profile")
                Text("First, how old are you?")
                    .font(Theme.Typography.display(40))
                    .fixedSize(horizontal: false, vertical: true)
                Text("We use your age to tailor feedback and recommendations appropriately.")
                    .font(Theme.Typography.body)
                    .foregroundStyle(Theme.Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.top, Theme.Spacing.xl)

            Picker("Age", selection: $selection) {
                Text("Select your age").tag(Int?.none)
                Text("Under \(minimumAge)").tag(Int?.some(Self.underMinimum))
                ForEach(ages, id: \.self) { age in
                    Text("\(age)").tag(Int?.some(age))
                }
            }
            .pickerStyle(.wheel)
            .frame(maxWidth: .infinity)
            .padding(.vertical, Theme.Spacing.m)
            .sensoryFeedback(.selection, trigger: selection)

            if selection == Self.underMinimum {
                ErrorPanel(
                    title: "Not available yet",
                    message: "RAWFACE is available to people aged \(minimumAge) and over. If you selected this by mistake, choose your correct age."
                )
            } else if let chosenAge {
                HStack(spacing: Theme.Spacing.s) {
                    Tag(text: AgeGroup(age: chosenAge).analysisLabel, color: Theme.Palette.textSecondary)
                    Text("Recommendations will be tailored to this age group.")
                        .font(Theme.Typography.footnote)
                        .foregroundStyle(Theme.Palette.textTertiary)
                }
            }

            Spacer()

            VStack(spacing: Theme.Spacing.s) {
                Button(mode == .initial ? "Continue" : "Save") { isConfirming = true }
                    .buttonStyle(.primary)
                    .disabled(chosenAge == nil)
                Text("Your exact age stays on this device. Results only show an age group. You can change it later in Settings.")
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(Theme.Palette.textTertiary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.bottom, Theme.Spacing.l)
        }
        .padding(.horizontal, Theme.Spacing.gutter)
        .rawfaceScreen()
        .onAppear {
            if selection == nil, mode == .edit { selection = model.age }
        }
        .alert("Confirm your age", isPresented: $isConfirming, presenting: chosenAge) { age in
            Button("Confirm \(age)") {
                model.setAge(age)
                if mode == .edit { dismiss() }
            }
            Button("Change", role: .cancel) {}
        } message: { age in
            Text("You entered \(age). Your analysis will be a \(AgeGroup(age: age).analysisLabel.lowercased()).")
        }
    }
}
