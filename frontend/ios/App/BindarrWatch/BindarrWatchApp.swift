import SwiftUI

@main
struct BindarrWatchApp: App {
    @StateObject private var phone = Phone()
    // `-page wishlist` opens it there, for the store's pictures (ios.yml). `-page card` is
    // the wishlist with its first card opened.
    @State private var page: String = {
        let asked = UserDefaults.standard.string(forKey: "page") ?? "collection"
        return asked == "card" ? "wishlist" : asked
    }()

    var body: some Scene {
        WindowGroup {
            TabView(selection: $page) {
                NavigationStack { CollectionPage(snapshot: phone.snapshot) }.tag("collection")
                WishlistPage(snapshot: phone.snapshot).tag("wishlist")
                NavigationStack { LifePage() }.tag("life")
            }
            .tabViewStyle(.page)
        }
    }
}

// Until the phone has sent something.
struct NoSnapshot: View {
    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: "iphone").font(.title2).foregroundStyle(.secondary)
            Text("Open Bindarr on your iPhone").multilineTextAlignment(.center)
        }
        .padding()
    }
}
