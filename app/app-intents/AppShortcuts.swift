import AppIntents

/// Siri phrases are compiled into the app; every one must contain the app name.
struct AppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: CheckInIntent(),
      phrases: ["Check in with \(.applicationName)", "Tell my family I am safe with \(.applicationName)", "\(.applicationName) check in"],
      shortTitle: "Check In",
      systemImageName: "checkmark.circle.fill"
    )
    AppShortcut(
      intent: SOSIntent(),
      phrases: ["Send an SOS with \(.applicationName)", "\(.applicationName) SOS", "I need help \(.applicationName)"],
      shortTitle: "SOS",
      systemImageName: "sos"
    )
    AppShortcut(
      intent: FindPersonIntent(),
      phrases: ["Where is \(\.$person) in \(.applicationName)", "Where is \(\.$person) on \(.applicationName)", "Ask \(.applicationName) where \(\.$person) is", "Find \(\.$person) with \(.applicationName)"],
      shortTitle: "Where Is",
      systemImageName: "location.fill"
    )
    AppShortcut(
      intent: ArrivalIntent(),
      phrases: ["When will \(\.$person) get home with \(.applicationName)", "Ask \(.applicationName) when \(\.$person) gets home"],
      shortTitle: "Get Home Time",
      systemImageName: "house.fill"
    )
    AppShortcut(
      intent: FollowMeIntent(),
      phrases: ["Share my journey with \(.applicationName)", "Follow me with \(.applicationName)"],
      shortTitle: "Share Journey",
      systemImageName: "car.fill"
    )
    AppShortcut(
      intent: MessagePersonIntent(),
      phrases: ["Message \(\.$person) on \(.applicationName)", "Text \(\.$person) with \(.applicationName)", "Chat with \(\.$person) on \(.applicationName)"],
      shortTitle: "Message",
      systemImageName: "bubble.left.fill"
    )
    AppShortcut(
      intent: OpenChatsIntent(),
      phrases: ["Open my chats in \(.applicationName)", "Show my messages in \(.applicationName)"],
      shortTitle: "Chats",
      systemImageName: "bubble.left.and.bubble.right.fill"
    )
    AppShortcut(
      intent: OpenMapIntent(),
      phrases: ["Show the map in \(.applicationName)", "Where is everyone in \(.applicationName)"],
      shortTitle: "Map",
      systemImageName: "map.fill"
    )
    AppShortcut(
      intent: LiveLinkIntent(),
      phrases: ["Share my live location with \(.applicationName)", "Make a live link in \(.applicationName)"],
      shortTitle: "Live Link",
      systemImageName: "location.circle.fill"
    )
  }
}
