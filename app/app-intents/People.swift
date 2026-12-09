import AppIntents
internal import ExpoAppIntents

/// People in your circles; the app publishes the catalog from JavaScript.
struct PersonEntity: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Person"
  static let defaultQuery = PersonQuery()

  var id: String
  var name: String

  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }

  init(record: AppIntentEntityRecord) {
    self.id = record.id
    self.name = record.title
  }
}

struct PersonQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [PersonEntity] {
    try await AppIntentEntityStore.shared.entities(ofKind: "person", matching: identifiers)
      .map(PersonEntity.init(record:))
  }

  func entities(matching string: String) async throws -> [PersonEntity] {
    try await suggestedEntities().filter { $0.name.localizedCaseInsensitiveContains(string) }
  }

  func suggestedEntities() async throws -> [PersonEntity] {
    try await AppIntentEntityStore.shared.entities(ofKind: "person").map(PersonEntity.init(record:))
  }
}
