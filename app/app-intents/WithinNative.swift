import Foundation
import MapKit
internal import ExpoModulesCore

/// Apple's own place search and live-traffic travel times, plus the Siri key store, exposed to the app.
final class WithinNative: Module {
  private var completers: [PlaceCompleter] = []

  public func definition() -> ModuleDefinition {
    Name("WithinNative")

    Function("setSiriConfig") { (apiUrl: String, token: String) in
      SiriStore.save(apiUrl: apiUrl, token: token)
    }

    Function("clearSiriConfig") {
      SiriStore.clear()
    }

    AsyncFunction("suggest") { (query: String, lat: Double, lng: Double, radius: Double, promise: Promise) in
      // only the newest keystroke matters: finish older requests with nothing
      self.completers.forEach { $0.finish([]) }
      let completer = PlaceCompleter { [weak self] done, results in
        self?.completers.removeAll { $0 === done }
        promise.resolve(results)
      }
      self.completers.append(completer)
      completer.start(query: query, region: Self.region(lat, lng, radius))
    }.runOnQueue(.main)

    AsyncFunction("resolve") { (title: String, subtitle: String, lat: Double, lng: Double, promise: Promise) in
      let request = MKLocalSearch.Request()
      request.naturalLanguageQuery = subtitle.isEmpty ? title : "\(title), \(subtitle)"
      if lat != 0 || lng != 0 { request.region = Self.region(lat, lng, 50_000) }
      MKLocalSearch(request: request).start { response, _ in
        guard let item = response?.mapItems.first else { return promise.resolve(nil) }
        let at = item.placemark.coordinate
        promise.resolve(["name": item.name ?? title, "subtitle": subtitle, "lat": at.latitude, "lng": at.longitude] as [String: Any])
      }
    }.runOnQueue(.main)

    AsyncFunction("eta") { (fromLat: Double, fromLng: Double, toLat: Double, toLng: Double, promise: Promise) in
      let request = MKDirections.Request()
      request.source = MKMapItem(placemark: MKPlacemark(coordinate: .init(latitude: fromLat, longitude: fromLng)))
      request.destination = MKMapItem(placemark: MKPlacemark(coordinate: .init(latitude: toLat, longitude: toLng)))
      request.transportType = .automobile
      request.departureDate = Date()
      MKDirections(request: request).calculateETA { response, _ in
        guard let response else { return promise.resolve(nil) }
        promise.resolve(["seconds": response.expectedTravelTime, "meters": response.distance] as [String: Any])
      }
    }.runOnQueue(.main)
  }

  private static func region(_ lat: Double, _ lng: Double, _ radius: Double) -> MKCoordinateRegion {
    guard lat != 0 || lng != 0 else { return MKCoordinateRegion(MKMapRect.world) }
    let span = max(radius, 5_000) * 2
    return MKCoordinateRegion(center: .init(latitude: lat, longitude: lng), latitudinalMeters: span, longitudinalMeters: span)
  }
}

final class PlaceCompleter: NSObject, MKLocalSearchCompleterDelegate {
  private let completer = MKLocalSearchCompleter()
  private var done: ((PlaceCompleter, [[String: String]]) -> Void)?

  init(done: @escaping (PlaceCompleter, [[String: String]]) -> Void) {
    self.done = done
    super.init()
    completer.delegate = self
    completer.resultTypes = [.address, .pointOfInterest, .query]
  }

  func start(query: String, region: MKCoordinateRegion) {
    completer.region = region
    completer.queryFragment = query
  }

  func finish(_ results: [[String: String]]) {
    guard let done else { return }
    self.done = nil
    completer.cancel()
    done(self, results)
  }

  func completerDidUpdateResults(_ completer: MKLocalSearchCompleter) {
    finish(completer.results.prefix(8).map { ["title": $0.title, "subtitle": $0.subtitle] })
  }

  func completer(_ completer: MKLocalSearchCompleter, didFailWithError error: Error) {
    finish([])
  }
}
