import SwiftUI

struct HistoryView: View {
    @Binding var path: [HomeRoute]
    @Environment(HistoryStore.self) private var history
    @Environment(SubscriptionStore.self) private var subscriptions
    @State private var showPaywall = false
    @State private var errorMessage: String?

    var body: some View {
        List {
            Section {
                if history.records.isEmpty {
                    EmptyStatePanel(title: "No analyses yet", message: "Completed analyses are stored privately on this device.")
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                } else {
                    ForEach(history.records) { record in
                        NavigationLink(value: HomeRoute.record(record.id)) {
                            AnalysisRow(record: record)
                        }
                        .listRowBackground(Theme.Palette.background)
                        .listRowSeparatorTint(Theme.Palette.stroke)
                        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                            Button("Delete", systemImage: "trash", role: .destructive) { delete(record) }
                        }
                    }
                }
            } header: {
                HStack {
                    MicroLabel("\(history.records.count) analyses on this device")
                    Spacer()
                    if history.records.count >= 2 {
                        Button(subscriptions.isPro ? "Compare" : "Compare · PRO") {
                            if subscriptions.isPro { path.append(.compare) } else { showPaywall = true }
                        }
                        .font(Theme.Typography.footnote.weight(.semibold))
                        .foregroundStyle(Theme.Palette.textPrimary)
                    }
                }
            } footer: {
                if !history.records.isEmpty {
                    Text("Swipe left to delete an analysis. Saved photos are deleted with it.")
                        .font(Theme.Typography.footnote)
                        .foregroundStyle(Theme.Palette.textTertiary)
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .rawfaceScreen()
        .navigationTitle("History")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $showPaywall) { PaywallView() }
        .alert("Couldn't delete", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
    }

    private func delete(_ record: AnalysisRecord) {
        do {
            try history.delete(record.id)
        } catch {
            errorMessage = "This analysis couldn't be deleted. Please try again."
        }
    }
}
