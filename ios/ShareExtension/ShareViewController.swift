import SwiftUI
import UIKit
import UniformTypeIdentifiers

// "Check with VeriChainX" in the Share menu: takes screenshots, text or a link from any app (Photos,
// Messenger, Facebook, Safari) and runs the Marketplace scam check without opening the app.
@objc(ShareViewController)
final class ShareViewController: UIViewController {
    private let model = ChatCheckModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        let host = UIHostingController(rootView: ShareRootView(model: model) { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil)
        })
        addChild(host)
        host.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(host.view)
        NSLayoutConstraint.activate([
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        host.didMove(toParent: self)

        Task {
            await loadAttachments()
            await model.run()
        }
    }

    private func loadAttachments() async {
        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        var images: [UIImage] = []
        var texts: [String] = []
        for p in providers {
            if p.hasItemConformingToTypeIdentifier(UTType.image.identifier), images.count < API.maxScreenshots {
                if let image = await loadImage(p) { images.append(image) }
            } else if p.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                if let url = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
                    texts.append(url.absoluteString)
                }
            } else if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                if let text = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
                    texts.append(text)
                }
            }
        }
        model.screenshots = images
        model.text = texts.joined(separator: "\n")
    }

    // Photos hands over a file URL, other apps a UIImage or raw data.
    private func loadImage(_ p: NSItemProvider) async -> UIImage? {
        guard let item = try? await p.loadItem(forTypeIdentifier: UTType.image.identifier) else { return nil }
        switch item {
        case let image as UIImage: return image
        case let url as URL: return (try? Data(contentsOf: url)).flatMap(UIImage.init(data:))
        case let data as Data: return UIImage(data: data)
        default: return nil
        }
    }
}

private struct ShareRootView: View {
    let model: ChatCheckModel
    let close: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if model.busy {
                        VStack(spacing: 12) {
                            ProgressView()
                            Text(model.screenshots.isEmpty ? "Checking the chat…" : "Reading \(model.screenshots.count) screenshot\(model.screenshots.count == 1 ? "" : "s")…")
                                .foregroundStyle(Theme.inkSoft)
                        }
                        .frame(maxWidth: .infinity, minHeight: 240)
                    } else if let result = model.result {
                        ChatCheckResultView(result: result)
                    } else if let error = model.error {
                        Card {
                            Text("Couldn't check this").font(.headline)
                            Text(error).foregroundStyle(Theme.inkSoft)
                        }
                    } else if !model.ready {
                        Card {
                            Text("Nothing to check").font(.headline)
                            Text("Share screenshots of a Marketplace listing, profile or chat, or the chat text.")
                                .foregroundStyle(Theme.inkSoft)
                        }
                    }
                }
                .padding()
            }
            .background(Theme.vellum)
            .navigationTitle("Scam check")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done", action: close) }
                if model.error != nil {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Try again") { Task { await model.run() } }
                    }
                }
            }
        }
    }
}
