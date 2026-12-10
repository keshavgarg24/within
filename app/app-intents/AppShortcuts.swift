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
  }
}
