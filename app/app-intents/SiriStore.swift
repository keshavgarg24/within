import Foundation
import Security

/// The narrow key Siri uses to ask the server questions. It only works on the Siri endpoints, is replaced by the app
/// each time it opens, and is removed on sign-out. Kept in the Keychain, readable after the first unlock so Siri can
/// answer while the phone is locked in a pocket.
enum SiriStore {
  private static let service = "com.keshavgarg.within.siri"

  private static func query() -> [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "config"]
  }

  static func save(apiUrl: String, token: String) {
    guard let data = try? JSONEncoder().encode(["url": apiUrl, "token": token]) else { return }
    SecItemDelete(query() as CFDictionary)
    var item = query()
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(item as CFDictionary, nil)
  }

  static func clear() {
    SecItemDelete(query() as CFDictionary)
  }

  static func load() -> (url: String, token: String)? {
    var q = query()
    q[kSecReturnData as String] = true
    q[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: AnyObject?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data,
      let map = try? JSONDecoder().decode([String: String].self, from: data), let url = map["url"], let token = map["token"]
    else { return nil }
    return (url, token)
  }
}

/// Asks the Within server for one spoken sentence.
enum SiriAPI {
  private struct Reply: Decodable { let text: String }

  static func say(_ path: String, method: String = "GET") async -> String {
    guard let config = SiriStore.load(), let url = URL(string: config.url + path) else {
      return "Open Within once and sign in, then ask me again."
    }
    var request = URLRequest(url: url, timeoutInterval: 8)
    request.httpMethod = method
    request.setValue("Bearer \(config.token)", forHTTPHeaderField: "Authorization")
    request.setValue("ios", forHTTPHeaderField: "X-Platform")
    do {
      let (data, response) = try await URLSession.shared.data(for: request)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      if status == 401 { return "Please open Within to refresh Siri access, then ask again." }
      if status == 429 { return "That is a lot of questions. Try again in a minute." }
      guard status == 200, let reply = try? JSONDecoder().decode(Reply.self, from: data) else {
        return "Within could not answer that just now."
      }
      return reply.text
    } catch {
      return "I could not reach Within. Check your connection."
    }
  }
}
