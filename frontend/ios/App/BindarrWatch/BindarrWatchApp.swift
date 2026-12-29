import SwiftUI

@main
struct BindarrWatchApp: App {
    @StateObject private var phone = Phone()
    // `-page wishlist` opens it there, for the store's pictures (ios.yml).
    @State private var page = UserDefaults.standard.string(forKey: "page") ?? "collection"

    var body: some Scene {
        WindowGroup {
            TabView(selection: $page) {
                NavigationStack { CollectionPage(snapshot: phone.snapshot) }.tag("collection")
                NavigationStack { WishlistPage(snapshot: phone.snapshot) }.tag("wishlist")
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
