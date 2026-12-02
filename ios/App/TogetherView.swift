import SwiftUI

// "Shop together": HeyBuddy parties where friends fill one cart, chat and check out together.
struct TogetherView: View {
    @State private var session = TogetherSession()

    var body: some View {
        NavigationStack {
            Group {
                if PartyModel.demoMode {
                    #if DEBUG
                    PartyView(model: .demo(), session: session)
                    #endif
                } else if !session.signedIn {
                    HBSignInView(session: session)
                } else if let cartID = session.cartID, let token = session.token, let user = session.user {
                    PartyView(model: PartyModel(cartID: cartID, token: token, me: user), session: session)
                        .id(cartID)
                } else if session.user == nil {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    LobbyView(session: session)
                }
            }
            .background(Theme.vellum)
        }
        .task { await session.restore() }
    }
}

// MARK: Sign in

private struct HBSignInView: View {
    let session: TogetherSession
    @State private var creating = true
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""

    private var ready: Bool {
        email.contains("@") && password.count >= 8 && (!creating || name.trimmingCharacters(in: .whitespaces).count >= 2)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HBLogo()
                VStack(alignment: .leading, spacing: 6) {
                    Text("Shop with your friends.")
                        .font(.largeTitle.weight(.bold))
                    Text("Start a party, send your friends the code, and fill one cart together. Everyone sees changes as they happen, and you can split the bill at checkout.")
                        .foregroundStyle(Theme.inkSoft)
                }
                Card {
                    Picker("", selection: $creating) {
                        Text("New account").tag(true)
                        Text("Sign in").tag(false)
                    }
                    .pickerStyle(.segmented)
                    .padding(.bottom, 4)
                    if creating {
                        field("Your name", text: $name, content: .name)
                    }
                    field("Email", text: $email, content: .emailAddress, keyboard: .emailAddress)
                    SecureField("Password (8 characters or more)", text: $password)
                        .textContentType(creating ? .newPassword : .password)
                        .padding(12)
                        .background(Theme.vellum, in: RoundedRectangle(cornerRadius: 10))
                    Button {
                        Task {
                            await session.signIn(email: email.trimmingCharacters(in: .whitespaces), password: password,
                                                 name: creating ? name.trimmingCharacters(in: .whitespaces) : nil)
                        }
                    } label: {
                        HStack {
                            if session.busy { ProgressView().tint(Theme.sheet) }
                            Text(creating ? "Create account" : "Sign in")
                        }
                        .frame(maxWidth: .infinity, minHeight: 48)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.ink)
                    .disabled(!ready || session.busy)
                    .padding(.top, 6)
                    if let error = session.error {
                        Text(error).font(.footnote).foregroundStyle(Theme.fail)
                    }
                }
            }
            .padding()
        }
        .navigationTitle("Shop together")
        .scrollDismissesKeyboard(.interactively)
    }

    private func field(_ label: String, text: Binding<String>, content: UITextContentType, keyboard: UIKeyboardType = .default) -> some View {
        TextField(label, text: text)
            .textContentType(content)
            .keyboardType(keyboard)
            .textInputAutocapitalization(keyboard == .emailAddress ? .never : .words)
            .autocorrectionDisabled()
            .padding(12)
            .background(Theme.vellum, in: RoundedRectangle(cornerRadius: 10))
    }
}

// MARK: Start or join

private struct LobbyView: View {
    let session: TogetherSession
    @State private var partyName = ""
    @State private var code = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HBLogo()
                Text("Hi \(session.user?.displayName ?? "there") 👋")
                    .font(.largeTitle.weight(.bold))
                Card {
                    Label("Start a party", systemImage: "party.popper")
                        .font(.headline)
                    Text("You'll get a code to send your friends.")
                        .font(.footnote)
                        .foregroundStyle(Theme.inkSoft)
                    TextField("What are you shopping for?", text: $partyName)
                        .padding(12)
                        .background(Theme.vellum, in: RoundedRectangle(cornerRadius: 10))
                    Button {
                        let name = partyName.trimmingCharacters(in: .whitespaces)
                        Task { await session.startParty(named: name.isEmpty ? "\(session.user?.displayName ?? "My")'s party" : name) }
                    } label: {
                        Text("Start").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.ink)
                    .disabled(session.busy)
                }
                Card {
                    Label("Join a party", systemImage: "person.2")
                        .font(.headline)
                    TextField("Party code", text: $code)
                        .font(.title3.monospaced())
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .padding(12)
                        .background(Theme.vellum, in: RoundedRectangle(cornerRadius: 10))
                    Button {
                        Task { await session.join(code: code) }
                    } label: {
                        Text("Join").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.ink)
                    .disabled(session.busy || code.count < 6)
                }
                if session.busy { ProgressView().frame(maxWidth: .infinity) }
                if let error = session.error {
                    Text(error).font(.footnote).foregroundStyle(Theme.fail)
                }
            }
            .padding()
        }
        .navigationTitle("Shop together")
        .toolbar {
            Menu {
                Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) { session.signOut() }
            } label: {
                Image(systemName: "person.crop.circle")
            }
        }
    }
}

// MARK: The party

private struct PartyView: View {
    @State var model: PartyModel
    let session: TogetherSession
    @State private var pane = UserDefaults.standard.integer(forKey: "partyPane")
    @State private var picking = false
    @State private var splitting = UserDefaults.standard.bool(forKey: "openSplit")
    @State private var message = ""

    var body: some View {
        VStack(spacing: 0) {
            header
            Picker("", selection: $pane) {
                Text("Cart (\(model.activeItems.count))").tag(0)
                Text("Chat").tag(1)
            }
            .pickerStyle(.segmented)
            .padding(.horizontal)
            .padding(.bottom, 8)
            if pane == 0 { cartPane } else { chatPane }
        }
        .navigationTitle(model.cart?.sessionName ?? "Party")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            Menu {
                Button("Leave party", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                    Task {
                        await model.leave()
                        session.cartID = nil
                    }
                }
                Button("Sign out", role: .destructive) {
                    model.close()
                    session.signOut()
                }
            } label: {
                Image(systemName: "ellipsis.circle")
            }
        }
        .sheet(isPresented: $picking) { ProductPicker(model: model) }
        .sheet(isPresented: $splitting) { SplitBillView(model: model) }
        .task { await model.open() }
        .onDisappear { model.close() }
        .onChange(of: model.unauthorized) { _, bad in if bad { session.signOut() } }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: -8) {
                        ForEach(model.activePeople) { p in
                            Text(String(p.displayName.prefix(1)).uppercased())
                                .font(.subheadline.weight(.bold))
                                .frame(width: 34, height: 34)
                                .background(p.isHost ? Theme.brass : Theme.ink, in: Circle())
                                .foregroundStyle(Theme.sheet)
                                .overlay(Circle().stroke(Theme.vellum, lineWidth: 2))
                                .accessibilityLabel(p.displayName + (p.isHost ? ", host" : ""))
                        }
                    }
                }
                Spacer()
                Label(model.live ? "Live" : "Connecting", systemImage: "circle.fill")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(model.live ? Theme.pass : Theme.muted)
                    .labelStyle(.titleAndIcon)
                    .imageScale(.small)
            }
            if let code = model.inviteCode {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("PARTY CODE").font(.caption2.weight(.bold)).tracking(1).foregroundStyle(Theme.inkSoft)
                        Text(code).font(.title3.monospaced().weight(.bold)).textSelection(.enabled)
                            .accessibilityIdentifier("partyCode")
                    }
                    Spacer()
                    ShareLink(item: "Shop with me on HeyBuddy! Open the app, tap Shop together → Join, and enter code \(code)") {
                        Label("Invite", systemImage: "square.and.arrow.up")
                    }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.ink)
                }
                .padding(12)
                .background(Theme.sheet, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.rule))
            }
            if let error = model.error {
                Text(error).font(.footnote).foregroundStyle(Theme.fail)
            }
        }
        .padding()
    }

    private var cartPane: some View {
        List {
            if model.activeItems.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "cart").font(.largeTitle).foregroundStyle(Theme.muted)
                    Text("The cart is empty").font(.headline)
                    Text("Add something and everyone in the party sees it straight away.")
                        .font(.footnote).foregroundStyle(Theme.inkSoft).multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 30)
                .listRowBackground(Color.clear)
            }
            ForEach(model.activeItems) { item in
                CartRow(item: item, who: who(added: item.addedByUserId)) { q in
                    Task { await model.setQuantity(item, q) }
                }
                .swipeActions {
                    Button("Remove", systemImage: "trash", role: .destructive) { Task { await model.remove(item) } }
                    if let p = item.shownProduct {
                        Button("Share", systemImage: "bubble.left") {
                            model.send("", product: p)
                            pane = 1
                        }
                        .tint(Theme.brass)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 10) {
                if !model.activeItems.isEmpty {
                    HStack {
                        Text("Total").font(.headline)
                        Spacer()
                        Text(HBMoney.format(model.total, model.currency)).font(.headline).monospacedDigit()
                    }
                }
                HStack(spacing: 10) {
                    Button {
                        picking = true
                    } label: {
                        Label("Add products", systemImage: "plus").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .tint(Theme.ink)
                    if !model.activeItems.isEmpty || model.checkout?.started == true {
                        Button {
                            splitting = true
                        } label: {
                            Label(model.completed ? "Paid" : "Split the bill", systemImage: model.completed ? "checkmark.seal.fill" : "person.3.sequence")
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Theme.ink)
                    }
                }
                .buttonBorderShape(.capsule)
            }
            .padding()
            .background(.bar)
        }
    }

    private func who(added userID: String?) -> String? {
        guard let userID else { return nil }
        if userID == model.me.id { return "You" }
        return model.participants.first { $0.userId == userID }?.displayName
    }

    private var chatPane: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    if model.chat.isEmpty {
                        Text("Say hi. Messages aren't saved, so people who join later won't see earlier ones.")
                            .font(.footnote).foregroundStyle(Theme.inkSoft)
                            .frame(maxWidth: .infinity).multilineTextAlignment(.center).padding(.top, 30)
                    }
                    ForEach(model.chat) { line in
                        ChatBubble(line: line) { p in Task { await model.add(p) } }.id(line.id)
                    }
                }
                .padding()
            }
            .onChange(of: model.chat.count) {
                if let last = model.chat.last { withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) {
            HStack(spacing: 10) {
                TextField("Message the party…", text: $message, axis: .vertical)
                    .lineLimit(1...4)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(Theme.sheet, in: RoundedRectangle(cornerRadius: 22))
                    .overlay(RoundedRectangle(cornerRadius: 22).stroke(Theme.rule))
                Button {
                    model.send(message)
                    message = ""
                } label: {
                    Image(systemName: "arrow.up.circle.fill").font(.system(size: 34))
                }
                .tint(Theme.ink)
                .disabled(message.trimmingCharacters(in: .whitespaces).isEmpty || !model.live)
                .accessibilityLabel("Send")
            }
            .padding(.horizontal)
            .padding(.vertical, 8)
            .background(.bar)
        }
    }
}

private struct ProductThumb: View {
    let url: URL?
    var size: CGFloat = 56

    var body: some View {
        AsyncImage(url: url) { $0.resizable().scaledToFill() } placeholder: {
            Theme.rule.overlay(Image(systemName: "bag").foregroundStyle(Theme.muted))
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

private struct CartRow: View {
    let item: HBItem
    let who: String?
    let setQuantity: (Int) -> Void

    var body: some View {
        HStack(spacing: 12) {
            ProductThumb(url: item.shownProduct?.photo)
            VStack(alignment: .leading, spacing: 3) {
                Text(item.shownProduct?.title ?? "Item").font(.subheadline.weight(.semibold)).lineLimit(2)
                Text(HBMoney.format(item.totalPrice, item.currency)).font(.subheadline).monospacedDigit()
                if let who { Text("Added by \(who)").font(.caption).foregroundStyle(Theme.inkSoft) }
            }
            Spacer(minLength: 4)
            Stepper("Quantity \(item.quantity)", value: Binding(get: { item.quantity }, set: setQuantity), in: 0...99)
                .labelsHidden()
                .fixedSize()
            Text("\(item.quantity)").monospacedDigit().frame(minWidth: 18)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct ChatBubble: View {
    let line: ChatLine
    let add: (HBProduct) -> Void

    var body: some View {
        VStack(alignment: line.mine ? .trailing : .leading, spacing: 3) {
            if !line.mine { Text(line.sender).font(.caption.weight(.semibold)).foregroundStyle(Theme.inkSoft) }
            VStack(alignment: .leading, spacing: 8) {
                Text(line.text)
                if let p = line.product {
                    HStack(spacing: 10) {
                        ProductThumb(url: p.photo, size: 44)
                        VStack(alignment: .leading) {
                            Text(p.title).font(.footnote.weight(.semibold)).lineLimit(2)
                            if p.price > 0 { Text(p.priceText).font(.footnote).monospacedDigit() }
                        }
                        if !line.mine {
                            Button("Add") { add(p) }.buttonStyle(.bordered).buttonBorderShape(.capsule).font(.footnote)
                        }
                    }
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .foregroundStyle(line.mine ? Theme.sheet : Theme.ink)
            .background(line.mine ? Theme.ink : Theme.sheet, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .frame(maxWidth: .infinity, alignment: line.mine ? .trailing : .leading)
    }
}

private struct ProductPicker: View {
    let model: PartyModel
    @State private var search = ""
    @State private var added: Set<String> = []
    @Environment(\.dismiss) private var dismiss

    private var shown: [HBProduct] {
        let q = search.trimmingCharacters(in: .whitespaces)
        return q.isEmpty ? model.catalog : model.catalog.filter { $0.title.localizedCaseInsensitiveContains(q) }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 16) {
                    ForEach(shown) { p in
                        VStack(alignment: .leading, spacing: 6) {
                            Color.clear
                                .aspectRatio(1, contentMode: .fit)
                                .overlay { AsyncImage(url: p.photo) { $0.resizable().scaledToFill() } placeholder: { Theme.rule } }
                                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                            Text(p.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                            Text(p.priceText).font(.subheadline).monospacedDigit()
                            Button {
                                added.insert(p.id)
                                Task { await model.add(p) }
                            } label: {
                                Label(added.contains(p.id) ? "Added" : "Add to cart",
                                      systemImage: added.contains(p.id) ? "checkmark" : "plus")
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.bordered)
                            .buttonBorderShape(.capsule)
                            .tint(Theme.ink)
                        }
                    }
                }
                .padding()
                if model.catalogLoading { ProgressView().padding() }
                if !model.catalogLoading, model.catalog.isEmpty {
                    Text(model.error ?? "This store has no products yet.").foregroundStyle(Theme.inkSoft).padding()
                }
            }
            .background(Theme.vellum)
            .searchable(text: $search, prompt: "Search the store")
            .navigationTitle("Add products")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
            .task { await model.loadCatalog() }
        }
    }
}

// MARK: Logo

// The HeyBuddy mark and name, at the top of the Shop together screens.
struct HBLogo: View {
    var size: CGFloat = 44

    var body: some View {
        HStack(spacing: 10) {
            Image("HeyBuddyLogo")
                .resizable()
                .frame(width: size, height: size)
                .clipShape(RoundedRectangle(cornerRadius: size * 0.225, style: .continuous))
            Text("HeyBuddy")
                .font(.system(size: size * 0.5, weight: .heavy, design: .rounded))
                .foregroundStyle(Theme.ink)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("HeyBuddy")
    }
}

// MARK: Split the bill

// Everyone's share of the party's order. On the demo store each person pays their share here;
// on a Shopify store one person pays the order at the store and the others pay them back.
struct SplitBillView: View {
    let model: PartyModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    private var shares: [HBShare] { model.checkout?.shares ?? [] }
    private var billTotal: Double { shares.isEmpty ? model.total : shares.reduce(0) { $0 + $1.amount } }
    private var currency: String? { shares.first?.currency.uppercased() ?? model.currency }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    HBLogo(size: 32)
                    summary
                    if model.checkout?.started == true { people }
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
        }
        .task {
            await model.loadCheckout()
            #if DEBUG
            if UserDefaults.standard.bool(forKey: "autoSplit"), model.checkout?.started != true { await model.startCheckout() }
            #endif
        }
    }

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
                Text(model.completed ? (model.checkout?.atStore == true ? "Order paid and everyone's settled up 🎉" : "Everyone has paid 🎉")
                                     : "\(model.paidCount) of \(shares.count) paid")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(model.completed ? Theme.pass : Theme.inkSoft)
            } else {
                Text("Split \(model.activePeople.count) ways: \(HBMoney.format(billTotal / Double(max(model.activePeople.count, 1)), currency)) each")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.inkSoft)
            }
        }
    }

    // Says plainly how money moves, since HeyBuddy itself takes no payment.
    private var howItWorks: some View {
        Group {
            if model.checkout?.atStore == true {
                Label("One of you pays the whole order at the store's own checkout. Everyone else pays that person back their share, and HeyBuddy keeps track of who's settled up.",
                      systemImage: "storefront")
            } else {
                Label("This is HeyBuddy's demo store, so no money changes hands. Each person marks their share as paid, to show how splitting works.",
                      systemImage: "info.circle")
            }
        }
        .font(.footnote)
        .foregroundStyle(Theme.inkSoft)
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
                        Text(share.paid ? (share.status == "settled" ? "Paid back" : "Paid") : (model.checkout?.atStore == true ? "Owes their share" : "Not paid yet"))
                            .font(.caption)
                            .foregroundStyle(share.paid ? Theme.pass : Theme.inkSoft)
                    }
                    Spacer()
                    Text(HBMoney.format(share.amount, share.currency.uppercased())).monospacedDigit()
                    if model.checkout?.atStore == true, model.checkout?.payerId == model.me.id, !share.paid, share.userId != model.me.id {
                        Button("Paid me") { Task { await model.settle(share) } }
                            .buttonStyle(.bordered).controlSize(.small)
                    }
                    Image(systemName: share.paid ? "checkmark.circle.fill" : "clock")
                        .foregroundStyle(share.paid ? Theme.pass : Theme.muted)
                }
                .padding(12)
                .background(Theme.sheet, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.rule))
                .accessibilityElement(children: .combine)
            }
        }
    }

    @ViewBuilder private var actions: some View {
        VStack(spacing: 8) {
            if model.completed {
                Label("All paid", systemImage: "checkmark.seal.fill")
                    .font(.headline)
                    .foregroundStyle(Theme.pass)
                    .frame(maxWidth: .infinity, minHeight: 44)
            } else if model.checkout?.started != true {
                Button {
                    Task { await model.startCheckout() }
                } label: {
                    Text("Split it \(model.activePeople.count) ways").frame(maxWidth: .infinity, minHeight: 48)
                }
                .buttonStyle(.borderedProminent)
                .tint(Theme.ink)
            } else if model.checkout?.atStore == true {
                Button {
                    Task { if let url = await model.payAtStore() { openURL(url) } }
                } label: {
                    Text("I'll pay the store, friends pay me back").frame(maxWidth: .infinity, minHeight: 48)
                }
                .buttonStyle(.borderedProminent)
                .tint(Theme.ink)
            } else if let mine = model.myShare, !mine.paid {
                Button {
                    Task { await model.payMyShare() }
                } label: {
                    HStack {
                        if model.paying { ProgressView().tint(Theme.sheet) }
                        Text("Mark my share paid, \(HBMoney.format(mine.amount, mine.currency.uppercased()))")
                    }
                    .frame(maxWidth: .infinity, minHeight: 48)
                }
                .buttonStyle(.borderedProminent)
                .tint(Theme.ink)
                .disabled(model.paying)
                if model.paidCount == 0 {
                    Button("Keep shopping") { Task { await model.cancelCheckout() } }
                        .font(.footnote)
                }
            } else {
                Text("Your share is marked paid. Waiting for \(shares.count - model.paidCount) more.")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.inkSoft)
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
        }
        .buttonBorderShape(.capsule)
        .padding()
        .background(.bar)
    }
}
