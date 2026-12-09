import AppIntents
internal import ExpoAppIntents

struct CheckInIntent: AppIntent {
  static let title: LocalizedStringResource = "Check In"
  static let description = IntentDescription("Tell your circle you are safe.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await AppIntentDispatcher.shared.dispatch(name: "checkIn")
    return .result(dialog: "Checking you in.")
  }
}

/// Opens the SOS countdown, so a misheard phrase can still be cancelled.
struct SOSIntent: AppIntent {
  static let title: LocalizedStringResource = "Send SOS"
  static let description = IntentDescription("Alert your circle that you need help.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await AppIntentDispatcher.shared.dispatch(name: "sos")
    return .result(dialog: "Starting the SOS countdown.")
  }
}

struct FindPersonIntent: AppIntent {
  static let title: LocalizedStringResource = "Find Someone"
  static let description = IntentDescription("Show a circle member on the map.")
  static let openAppWhenRun: Bool = true

  @Parameter(title: "Person", requestValueDialog: "Who are you looking for?")
  var person: PersonEntity

  static var parameterSummary: some ParameterSummary { Summary("Find \(\.$person)") }

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await AppIntentDispatcher.shared.dispatch(name: "findPerson", params: ["id": .string(person.id)])
    return .result(dialog: "Showing \(person.name).")
  }
}

struct FollowMeIntent: AppIntent {
  static let title: LocalizedStringResource = "Share My Journey"
  static let description = IntentDescription("Let your circle follow you to a destination.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await AppIntentDispatcher.shared.dispatch(name: "journey")
    return .result(dialog: "Where are you going?")
  }
}
