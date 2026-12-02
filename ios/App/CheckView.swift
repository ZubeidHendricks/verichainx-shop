import PhotosUI
import SwiftUI

struct CheckView: View {
    @State private var model = ChatCheckModel()
    @State private var picked: [PhotosPickerItem] = []
    @FocusState private var editing: Bool

    private let example = """
    Them: Hi yes it's still available, lots of people are asking so first to pay gets it
    Me: Great, can I come see it tomorrow?
    Them: I'm out of town for work, my cousin will deliver it. Just send a $50 deposit by Zelle to hold it for you
    Them: Also I sent you a verification code to make sure you're real, can you send me the code?
    """

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        header
                        form
                        if let result = model.result {
                            ChatCheckResultView(result: result)
                                .id("result")
                                .transition(.opacity.combined(with: .move(edge: .bottom)))
                        }
                    }
                    .padding()
                    .animation(.easeOut(duration: 0.3), value: model.result)
                }
                .onChange(of: model.result) { _, r in
                    if r != nil { withAnimation { proxy.scrollTo("result", anchor: .top) } }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.vellum)
            .navigationTitle("Scam check")
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { editing = false }
                }
            }
        }
        .onChange(of: picked) { _, items in Task { await load(items) } }
        #if DEBUG
        // `-autoCheckExample YES` fills in the example and runs it, for screenshots and smoke tests.
        .task {
            if UserDefaults.standard.bool(forKey: "autoCheckExample"), model.result == nil {
                model.text = example
                print("DEMO sent \(Date().timeIntervalSince1970)")
                await model.run()
                print("DEMO results \(Date().timeIntervalSince1970)")
            }
        }
        #endif
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("FACEBOOK MARKETPLACE")
                .font(.caption.weight(.bold))
                .tracking(1.2)
                .foregroundStyle(Theme.inkSoft)
            Text("Check a chat before you pay.")
                .font(.largeTitle.weight(.bold))
            Text("Paste the messages or add screenshots of the listing, profile and chat. Tip: you can also share screenshots straight from Photos or Messenger to HeyBuddy.")
                .foregroundStyle(Theme.inkSoft)
        }
    }

    private var form: some View {
        Card {
            Text("Paste the chat")
                .font(.headline)
            Text("Start their lines with \"Them:\" and yours with \"Me:\" if you can, so only what they wrote is checked.")
                .font(.footnote)
                .foregroundStyle(Theme.inkSoft)
            TextEditor(text: $model.text)
                .focused($editing)
                .frame(minHeight: 140)
                .scrollContentBackground(.hidden)
                .padding(8)
                .background(Theme.vellum, in: RoundedRectangle(cornerRadius: 10))
                .overlay(alignment: .topLeading) {
                    if model.text.isEmpty {
                        Text("Them: Is this still available?\nMe: Yes…")
                            .foregroundStyle(Theme.muted)
                            .padding(16)
                            .allowsHitTesting(false)
                    }
                }
                .accessibilityLabel("Chat text")
            Button("Try an example") { model.text = example }
                .font(.footnote)

            Divider().padding(.vertical, 4)

            Text("Or add screenshots")
                .font(.headline)
            Text("Up to \(API.maxScreenshots): the listing, their profile (it shows when they joined and their ratings) and the chat.")
                .font(.footnote)
                .foregroundStyle(Theme.inkSoft)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(Array(model.screenshots.enumerated()), id: \.offset) { i, image in
                        Image(uiImage: image)
                            .resizable()
                            .scaledToFill()
                            .frame(width: 72, height: 112)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(alignment: .topTrailing) {
                                Button {
                                    model.screenshots.remove(at: i)
                                    if i < picked.count { picked.remove(at: i) }
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .font(.title3)
                                        .symbolRenderingMode(.palette)
                                        .foregroundStyle(.white, Theme.ink)
                                }
                                .offset(x: 6, y: -6)
                                .accessibilityLabel("Remove screenshot \(i + 1)")
                            }
                    }
                    if model.screenshots.count < API.maxScreenshots {
                        PhotosPicker(selection: $picked, maxSelectionCount: API.maxScreenshots, matching: .any(of: [.screenshots, .images])) {
                            VStack(spacing: 4) {
                                Image(systemName: "plus").font(.title2)
                                Text("Add").font(.caption)
                            }
                            .frame(width: 72, height: 112)
                            .foregroundStyle(Theme.inkSoft)
                            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.inkSoft, style: StrokeStyle(lineWidth: 1, dash: [4])))
                        }
                        .accessibilityLabel("Add screenshots")
                    }
                }
                .padding(.vertical, 6)
                .padding(.trailing, 6)
            }

            Button {
                editing = false
                Task { await model.run() }
            } label: {
                HStack {
                    if model.busy { ProgressView().tint(Theme.sheet) }
                    Text(model.busy ? (model.screenshots.isEmpty ? "Checking…" : "Reading screenshots…") : "Check for scam signs")
                }
                .frame(maxWidth: .infinity, minHeight: 48)
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .tint(Theme.ink)
            .disabled(!model.ready || model.busy)
            .padding(.top, 8)

            Text("We don't keep what you share.")
                .font(.footnote)
                .foregroundStyle(Theme.inkSoft)
                .frame(maxWidth: .infinity)

            if let error = model.error {
                Text(error)
                    .font(.footnote)
                    .foregroundStyle(Theme.fail)
            }
        }
    }

    private func load(_ items: [PhotosPickerItem]) async {
        var images: [UIImage] = []
        for item in items.prefix(API.maxScreenshots) {
            if let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) {
                images.append(image)
            }
        }
        model.screenshots = images
    }
}

#Preview {
    CheckView()
}
