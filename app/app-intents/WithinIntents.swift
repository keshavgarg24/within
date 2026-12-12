import AppIntents
internal import ExpoAppIntents

/// Answered by the server, without opening the app.
struct CheckInIntent: AppIntent {
  static let title: LocalizedStringResource = "Check In"
  static let description = IntentDescription("Tell your space you are safe.")
  static let openAppWhenRun: Bool = false
  // a locked phone in someone else's hand must not reveal where family are, or send "I am safe" for you
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

  func perform() async throws -> some IntentResult & ProvidesDialog {
    let answer = await SiriAPI.say("/v1/siri/checkin", method: "POST")
    return .result(dialog: "\(answer)")
  }
}

/// Opens the SOS countdown, so a misheard phrase can still be cancelled.
struct SOSIntent: AppIntent {
  static let title: LocalizedStringResource = "Send SOS"
  static let description = IntentDescription("Alert your space that you need help.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await AppIntentDispatcher.shared.dispatch(name: "sos")
    return .result(dialog: "Starting the SOS countdown.")
  }
}

/// "Where is Ayushi in Within?" Spoken from the server's answer: the place, since when, and battery.
struct FindPersonIntent: AppIntent {
  static let title: LocalizedStringResource = "Where Is Someone"
  static let description = IntentDescription("Hear where a space member is.")
  static let openAppWhenRun: Bool = false
  // a locked phone in someone else's hand must not reveal where family are, or send "I am safe" for you
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

  @Parameter(title: "Person", requestValueDialog: "Who are you looking for?")
  var person: PersonEntity

  static var parameterSummary: some ParameterSummary { Summary("Where is \(\.$person)") }

  func perform() async throws -> some IntentResult & ProvidesDialog {
    let id = person.id.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-"))) ?? ""
    let answer = await SiriAPI.say("/v1/siri/where/\(id)")
    return .result(dialog: "\(answer)")
  }
}

/// "When will Ayushi get home with Within?"
struct ArrivalIntent: AppIntent {
  static let title: LocalizedStringResource = "Time To Get Home"
  static let description = IntentDescription("Hear how long until someone gets home.")
  static let openAppWhenRun: Bool = false
  // a locked phone in someone else's hand must not reveal where family are, or send "I am safe" for you
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

  @Parameter(title: "Person", requestValueDialog: "Who do you mean?")
  var person: PersonEntity

  static var parameterSummary: some ParameterSummary { Summary("When will \(\.$person) get home") }

  func perform() async throws -> some IntentResult & ProvidesDialog {
    let id = person.id.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-"))) ?? ""
    let answer = await SiriAPI.say("/v1/siri/eta/\(id)?to=home")
    return .result(dialog: "\(answer)")
  }
}

struct FollowMeIntent: AppIntent {
  static let title: LocalizedStringResource = "Share My Journey"
  static let description = IntentDescription("Let your space follow you to a destination.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await AppIntentDispatcher.shared.dispatch(name: "journey")
    return .result(dialog: "Where are you going?")
  }
}

/// "Message Ayushi on Within": opens that chat.
struct MessagePersonIntent: AppIntent {
  static let title: LocalizedStringResource = "Message Someone"
  static let description = IntentDescription("Open a chat with someone from your spaces.")
  static let openAppWhenRun: Bool = true

  @Parameter(title: "Person", requestValueDialog: "Who do you want to message?")
  var person: PersonEntity

  static var parameterSummary: some ParameterSummary { Summary("Message \(\.$person)") }

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await AppIntentDispatcher.shared.dispatch(name: "messagePerson", params: ["id": .string(person.id)])
    return .result(dialog: "Opening your chat with \(person.name).")
  }
}

/// "Open my chats on Within".
struct OpenChatsIntent: AppIntent {
  static let title: LocalizedStringResource = "Open Chats"
  static let description = IntentDescription("Open your chats.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await AppIntentDispatcher.shared.dispatch(name: "openChats")
    return .result(dialog: "Opening your chats.")
  }
}

/// "Show the map on Within".
struct OpenMapIntent: AppIntent {
  static let title: LocalizedStringResource = "Open The Map"
  static let description = IntentDescription("See where everyone is.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await AppIntentDispatcher.shared.dispatch(name: "openMap")
    return .result(dialog: "Opening the map.")
  }
}

/// "Share my live location on Within": opens the live link screen.
struct LiveLinkIntent: AppIntent {
  static let title: LocalizedStringResource = "Share Live Location"
  static let description = IntentDescription("Create a link that lets someone follow you for a while.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await AppIntentDispatcher.shared.dispatch(name: "liveLink")
    return .result(dialog: "Let's make a live link.")
  }
}
