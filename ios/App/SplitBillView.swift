import SwiftUI

// Paying for the party's order, and splitting it.
//
// A Shopify store: one person pays the whole order at the store's own checkout, inside the app
// (Shopify takes the payment). Everyone else then owes that person their share and pays them back
// with PayPal, Venmo, Cash App or PayShap. HeyBuddy never holds the money.
//
// HeyBuddy's demo store: no money moves; each person marks their share paid, to show how it works.
struct SplitBillView: View {
    let model: PartyModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var checkoutLink: CheckoutLink?
    @State private var editingAddress = false
    @State private var editingPayback = false
    @State private var payAfterDetails = false
    @State private var copied = false

    private var shares: [HBShare] { model.checkout?.shares ?? [] }
    private var atStore: Bool { model.checkout?.atStore == true }
    private var billTotal: Double { shares.isEmpty ? model.total : shares.reduce(0) { $0 + $1.amount } }
    private var currency: String? { shares.first?.currency.uppercased() ?? model.currency }
    private var payerName: String { model.iAmPayer ? "you" : (model.payer?.displayName ?? "the payer") }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    HBLogo(size: 32)
                    summary
                    if model.checkout?.started == true { people }
                    if atStore, model.storePaid, !model.iAmPayer, let mine = model.myShare, mine.status == "owed" {
                        payBack(mine)
                    }
                    if atStore, model.storePaid, model.iAmPayer { myPaybackDetails }
                    howItWorks
                    if let error = model.error {
                        Text(error).font(.footnote).foregroundStyle(Theme.fail)
                    }
                }
                .padding()
            }
            .background(Theme.vellum)
            .navigationTitle("Split the bill")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .safeAreaInset(edge: .bottom) { actions }
            .animation(.easeOut(duration: 0.25), value: model.checkout)
            .sheet(item: $checkoutLink) { link in
                StoreCheckoutView(link: link) {
                    checkoutLink = nil
                    // The store, not the app, says whether the order was paid.
                    Task { await model.loadCheckout() }
                }
            }
            .sheet(isPresented: $editingAddress) { AddressForm(model: model) }
            .sheet(isPresented: $editingPayback, onDismiss: {
                if payAfterDetails, !PaybackHandles.mine.isEmpty { Task { await payStore() } }
                payAfterDetails = false
            }) { PaybackForm() }
            .onChange(of: model.needsAddress) { _, need in if need { editingAddress = true } }
        }
        .task {
            await model.loadCheckout()
            #if DEBUG
            if UserDefaults.standard.bool(forKey: "autoSplit"), model.checkout?.started != true { await model.startCheckout() }
            #endif
        }
    }

    private func payStore() async {
        if let url = await model.payAtStore() { checkoutLink = CheckoutLink(url: url) }
    }

    // MARK: Parts

    private var summary: some View {
        Card {
            Text(model.cart?.sessionName ?? "Party").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.inkSoft)
            HStack(alignment: .firstTextBaseline) {
                Text(HBMoney.format(billTotal, currency)).font(.largeTitle.weight(.bold)).monospacedDigit()
                Spacer()
                Text("\(model.activeItems.count) item\(model.activeItems.count == 1 ? "" : "s")").foregroundStyle(Theme.inkSoft)
            }
            if model.checkout?.started == true {
                ProgressView(value: Double(model.paidCount), total: Double(max(shares.count, 1)))
                    .tint(Theme.pass)
                Text(status)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(model.paidCount == shares.count ? Theme.pass : Theme.inkSoft)
            } else {
                Text("Split \(model.activePeople.count) ways: \(HBMoney.format(billTotal / Double(max(model.activePeople.count, 1)), currency)) each")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.inkSoft)
            }
        }
    }

    private var status: String {
        let settled = model.paidCount == shares.count
        if !atStore { return settled ? "Everyone has paid 🎉" : "\(model.paidCount) of \(shares.count) paid" }
        if !model.storePaid {
            return model.checkout?.payerId == nil ? "Not paid yet" : "\(payerName.capitalizedFirst) is paying the store…"
        }
        let owing = shares.count - model.paidCount
        return settled ? "Order paid and everyone's settled up 🎉"
                       : "Order paid by \(payerName). \(owing) still to pay \(model.iAmPayer ? "you" : "them") back"
    }

    private var people: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Who's paid").font(.headline)
            ForEach(shares) { share in
                HStack(spacing: 12) {
                    Text(String(share.displayName.prefix(1)).uppercased())
                        .font(.subheadline.weight(.bold))
                        .frame(width: 36, height: 36)
                        .background(share.paid ? Theme.pass : Theme.ink, in: Circle())
                        .foregroundStyle(Theme.sheet)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(share.userId == model.me.id ? "You" : share.displayName).font(.body.weight(.semibold))
                        Text(label(for: share))
                            .font(.caption)
                            .foregroundStyle(share.paid ? Theme.pass : Theme.inkSoft)
                    }
                    Spacer()
                    Text(HBMoney.format(share.amount, share.currency.uppercased())).monospacedDigit()
                    if model.storePaid, model.iAmPayer, share.status == "owed" {
                        Button("Paid me") { Task { await model.settle(share) } }
                            .buttonStyle(.bordered).controlSize(.small)
                    } else {
                        Image(systemName: share.paid ? "checkmark.circle.fill" : "clock")
                            .foregroundStyle(share.paid ? Theme.pass : Theme.muted)
                    }
                }
                .padding(12)
                .background(Theme.sheet, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.rule))
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func label(for share: HBShare) -> String {
        switch share.status {
        case "settled": return "Paid back"
        case "owed": return "Owes \(model.iAmPayer ? "you" : (model.payer?.displayName ?? "the payer"))"
        case "paid": return atStore ? "Paid the store" : "Paid"
        default: return "Not paid yet"
        }
    }

    // A friend paying the payer back with the details the payer shared in the party chat.
    private func payBack(_ mine: HBShare) -> some View {
        let name = model.payer?.displayName ?? "them"
        let links = model.paybacks[model.checkout?.payerId ?? ""]?
            .links(amount: mine.amount, currency: mine.currency, note: "HeyBuddy: \(model.cart?.sessionName ?? "party")") ?? []
        return Card {
            Text("Pay \(name) back \(HBMoney.format(mine.amount, mine.currency.uppercased()))").font(.headline)
            if links.isEmpty {
                Text("\(name) hasn't shared how to pay them back yet.")
                    .font(.footnote).foregroundStyle(Theme.inkSoft)
                Button("Ask \(name) in the chat") { model.askForPaybackDetails() }
                    .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(Theme.ink)
            } else {
                ForEach(links) { link in
                    Button {
                        if let url = link.url {
                            openURL(url)
                        } else if let text = link.copy {
                            UIPasteboard.general.string = text
                            copied = true
                        }
                    } label: {
                        HStack {
                            Label(link.title, systemImage: link.symbol).font(.body.weight(.semibold))
                            Spacer()
                            Text(link.url == nil ? (copied ? "Copied" : "Copy \(link.detail)") : link.detail)
                                .font(.footnote).foregroundStyle(Theme.inkSoft)
                            Image(systemName: link.url == nil ? "doc.on.doc" : "arrow.up.right")
                                .font(.footnote).foregroundStyle(Theme.inkSoft)
                        }
                        .padding(.vertical, 6)
                    }
                    .tint(Theme.ink)
                }
                if links.contains(where: { $0.url == nil }) {
                    Text("PayShap: open your banking app and pay the ShapID.")
                        .font(.caption).foregroundStyle(Theme.muted)
                }
                Menu("I've paid \(name) back") {
                    ForEach(links) { link in Button(link.title) { model.toldPaidBack(with: link.title) } }
                    Button("Another way") { model.toldPaidBack(with: "another way") }
                }
                .font(.footnote.weight(.semibold))
                Text("This tells \(name) in the chat, so they can mark it paid.")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
        }
    }

    private var myPaybackDetails: some View {
        let mine = PaybackHandles.mine
        return Card {
            Text("How friends pay you back").font(.headline)
            Text(mine.isEmpty ? "Add PayPal, Venmo, Cash App or PayShap so your friends get a pay button." : mine.summary)
                .font(.footnote).foregroundStyle(Theme.inkSoft)
            HStack {
                Button(mine.isEmpty ? "Add details" : "Edit") { editingPayback = true }
                if !mine.isEmpty {
                    Button("Share in chat again") { model.sharePaybackDetails() }
                }
            }
            .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(Theme.ink).controlSize(.small)
        }
    }

    // Says plainly how money moves.
    private var howItWorks: some View {
        Group {
            if atStore {
                Label("One of you pays the whole order at the store's own checkout, here in the app: Apple Pay, Shop Pay or a card. The store takes that payment. Everyone else pays that person back their share with PayPal, Venmo, Cash App or PayShap. HeyBuddy never holds your money.",
                      systemImage: "storefront")
            } else {
                Label("This is HeyBuddy's demo store, so no money changes hands. Each person marks their share as paid, to show how splitting works.",
                      systemImage: "info.circle")
            }
        }
        .font(.footnote)
        .foregroundStyle(Theme.inkSoft)
    }

    @ViewBuilder private var actions: some View {
        VStack(spacing: 8) {
            if model.checkout?.started != true {
                primary("Split it \(model.activePeople.count) ways") { await model.startCheckout() }
            } else if atStore {
                if model.storePaid {
                    if model.paidCount == shares.count {
                        done("All settled up")
                    } else if model.iAmPayer {
                        Text("Tap \"Paid me\" as friends pay you back.")
                            .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.inkSoft)
                            .frame(maxWidth: .infinity, minHeight: 44)
                    } else if model.myShare?.status == "settled" {
                        done("You're settled up")
                    } else {
                        Text("Pay \(payerName) back with one of the options above.")
                            .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.inkSoft)
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                } else if model.checkout?.payerId == nil || model.iAmPayer {
                    primary(model.iAmPayer ? "Continue to checkout" : "I'll pay the store") {
                        if PaybackHandles.mine.isEmpty {
                            payAfterDetails = true
                            editingPayback = true
                        } else {
                            await payStore()
                        }
                    }
                    Text("Your friends then pay you back their share.").font(.caption).foregroundStyle(Theme.muted)
                    if model.paidCount == 0, model.checkout?.payerId == nil {
                        Button("Keep shopping") { Task { await model.cancelCheckout() } }.font(.footnote)
                    }
                } else {
                    Text("\(payerName.capitalizedFirst) is paying the store. You'll pay them back after.")
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.inkSoft)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
            } else if model.completed || model.paidCount == shares.count {
                done("All paid")
            } else if let mine = model.myShare, !mine.paid {
                primary("Mark my share paid, \(HBMoney.format(mine.amount, mine.currency.uppercased()))") { await model.payMyShare() }
                if model.paidCount == 0 {
                    Button("Keep shopping") { Task { await model.cancelCheckout() } }.font(.footnote)
                }
            } else {
                Text("Your share is marked paid. Waiting for \(shares.count - model.paidCount) more.")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.inkSoft)
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
        }
        .buttonBorderShape(.capsule)
        .padding()
        .background(.bar)
    }

    private func primary(_ title: String, _ action: @escaping () async -> Void) -> some View {
        Button {
            Task { await action() }
        } label: {
            HStack {
                if model.paying { ProgressView().tint(Theme.sheet) }
                Text(title)
            }
            .frame(maxWidth: .infinity, minHeight: 48)
        }
        .buttonStyle(.borderedProminent)
        .tint(Theme.ink)
        .disabled(model.paying)
    }

    private func done(_ title: String) -> some View {
        Label(title, systemImage: "checkmark.seal.fill")
            .font(.headline)
            .foregroundStyle(Theme.pass)
            .frame(maxWidth: .infinity, minHeight: 44)
    }
}

private extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

// Where a store order is delivered. Shopify needs it before it can price shipping.
private struct AddressForm: View {
    let model: PartyModel
    @Environment(\.dismiss) private var dismiss
    @State private var a = HBAddress()
    @State private var saving = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $a.name).textContentType(.name)
                    TextField("Street address", text: $a.line1).textContentType(.streetAddressLine1)
                    TextField("Apartment, suite (optional)", text: $a.line2).textContentType(.streetAddressLine2)
                    TextField("City", text: $a.city).textContentType(.addressCity)
                    TextField("Province or state", text: $a.province).textContentType(.addressState)
                    TextField("Postal code", text: $a.postcode).textContentType(.postalCode)
                    TextField("Country", text: $a.country).textContentType(.countryName)
                    TextField("Phone (optional)", text: $a.phone).textContentType(.telephoneNumber).keyboardType(.phonePad)
                } footer: {
                    Text("Where the party's order goes. Everyone in the party can see it.")
                }
            }
            .navigationTitle("Delivery address")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        model.needsAddress = false
                        dismiss()
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        saving = true
                        Task {
                            if await model.saveAddress(a) { dismiss() }
                            saving = false
                        }
                    }
                    .disabled(!a.complete || saving)
                }
            }
            .task { if let stored = await model.loadAddress() { a = stored } }
        }
    }
}

// Your PayPal, Venmo, Cash App and PayShap details, kept on this phone and shared in the party
// chat when you pay for an order.
struct PaybackForm: View {
    @Environment(\.dismiss) private var dismiss
    @State private var h = PaybackHandles.mine

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    field("PayPal.Me name", "paypal.me/", $h.paypal)
                    field("Venmo username", "@", $h.venmo)
                    field("Cash App $cashtag", "$", $h.cashApp)
                } header: {
                    Text("Worldwide and US")
                }
                Section {
                    field("PayShap ShapID", "", $h.payShap, keyboard: .phonePad)
                } header: {
                    Text("South Africa")
                } footer: {
                    Text("Add at least one. When you pay for the party's order, these are shared in the party chat so friends get a button that pays you their share.")
                }
            }
            .navigationTitle("How friends pay you back")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        PaybackHandles.mine = h
                        dismiss()
                    }
                    .disabled(h.cleaned.isEmpty)
                }
            }
        }
    }

    private func field(_ title: String, _ prefix: String, _ text: Binding<String>, keyboard: UIKeyboardType = .default) -> some View {
        HStack(spacing: 2) {
            if !prefix.isEmpty { Text(prefix).foregroundStyle(Theme.muted) }
            TextField(title, text: text)
                .keyboardType(keyboard)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
        }
    }
}
