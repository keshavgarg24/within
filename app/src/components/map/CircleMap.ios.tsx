import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import MapView, { Circle, Marker, Polyline } from 'react-native-maps';
import { useUi } from '@/store/ui';
import { useTheme } from '@/theme';
import { PersonMarker, PlaceDot, RouteDot } from './Marker';
import type { CircleMapProps, MapHandle, MapPerson } from './types';
import { useSmooth } from './useSmooth';

/** Apple Maps, as on the system: Auto follows the phone, Street is always light, Satellite is hybrid imagery. */
export const CircleMap = forwardRef<MapHandle, CircleMapProps>(function CircleMap(
  { mapType = 'auto', people = [], places = [], route, trails, events, pin, onPressPerson, onPressMap, preview, bottomInset = 0, traffic: trafficProp, buildings: buildingsProp, pois: poisProp },
  ref,
) {
  const t = useTheme();
  // the "Map details" switches, unless a screen decides otherwise
  const uiTraffic = useUi((s) => s.traffic);
  const uiBuildings = useUi((s) => s.buildings);
  const uiPois = useUi((s) => s.pois);
  const traffic = trafficProp ?? uiTraffic;
  const buildings = buildingsProp ?? uiBuildings;
  const pois = poisProp ?? uiPois;
  const map = useRef<MapView>(null);
  const shown = useSmooth(people);
  const coords = route?.map(([latitude, longitude]) => ({ latitude, longitude }));

  useImperativeHandle(ref, () => ({
    focus: (p, meters = 700) => map.current?.animateCamera({ center: { latitude: p.lat, longitude: p.lng }, altitude: meters * 2 }, { duration: 600 }),
    fit: (pts) => {
      if (pts.length === 1) map.current?.animateCamera({ center: { latitude: pts[0]!.lat, longitude: pts[0]!.lng }, altitude: 1500 }, { duration: 600 });
      else if (pts.length > 1)
        map.current?.fitToCoordinates(pts.map((p) => ({ latitude: p.lat, longitude: p.lng })), { edgePadding: { top: 180, bottom: bottomInset + 60, left: 70, right: 70 }, animated: true });
    },
  }));

  const fitRoute = () => {
    if (coords?.length) map.current?.fitToCoordinates(coords, { edgePadding: { top: 30, bottom: 30, left: 30, right: 30 }, animated: false });
  };

  return (
    <MapView
      ref={map}
      style={StyleSheet.absoluteFill}
      mapType={mapType === 'satellite' ? 'satellite' : mapType === 'hybrid' ? 'hybrid' : 'standard'}
      userInterfaceStyle={mapType === 'street' || preview ? 'light' : t.scheme}
      initialRegion={coords?.length ? undefined : pin ? { latitude: pin.lat, longitude: pin.lng, latitudeDelta: 0.008, longitudeDelta: 0.008 } : { latitude: 22.6, longitude: 79, latitudeDelta: 28, longitudeDelta: 28 }}
      onMapReady={fitRoute}
      onLayout={fitRoute}
      showsCompass={false}
      showsTraffic={!preview && !!traffic}
      showsBuildings={buildings}
      showsPointsOfInterests={pois}
      pitchEnabled={!preview}
      rotateEnabled={!preview}
      scrollEnabled={!preview}
      zoomEnabled={!preview}
      mapPadding={{ top: 0, left: 0, right: 0, bottom: bottomInset }}
      onPress={(e) => onPressMap?.({ lat: e.nativeEvent.coordinate.latitude, lng: e.nativeEvent.coordinate.longitude })}
    >
      {trails?.map((x) => (x.points.length > 1 ? <Polyline key={`t${x.id}`} coordinates={x.points.map(([latitude, longitude]) => ({ latitude, longitude }))} strokeColor={t.accent} strokeWidth={5} lineCap="round" lineJoin="round" /> : null))}
      {places.map((p) => (
        <Circle key={`c${p.id}`} center={{ latitude: p.lat, longitude: p.lng }} radius={p.radius} strokeColor={t.accent + '55'} fillColor={t.accent + '18'} />
      ))}
      {places.map((p) => (
        <Marker key={p.id} coordinate={{ latitude: p.lat, longitude: p.lng }} anchor={{ x: 0.5, y: 0.5 }}>
          <PlaceDot icon={p.icon} />
        </Marker>
      ))}
      {shown.filter((p) => p.bubble).map((p) => (
        <Circle key={`b${p.id}`} center={{ latitude: p.lat, longitude: p.lng }} radius={p.bubble!} strokeColor={t.accent} fillColor={t.accent + '33'} />
      ))}
      {shown.map((p) => (
        <PersonPin key={p.id} p={p} onPress={() => onPressPerson?.(p.id)} />
      ))}
      {coords ? <Polyline coordinates={coords} strokeColor={t.accent} strokeWidth={5} /> : null}
      {coords?.length ? (
        <>
          <Marker coordinate={coords[0]!} anchor={{ x: 0.5, y: 0.5 }}><RouteDot /></Marker>
          <Marker coordinate={coords[coords.length - 1]!} anchor={{ x: 0.5, y: 0.5 }}><RouteDot end /></Marker>
        </>
      ) : null}
      {events?.map((e, i) => (
        <Marker key={i} coordinate={{ latitude: e.lat, longitude: e.lng }} anchor={{ x: 0.5, y: 0.5 }}><RouteDot event={e.kind} /></Marker>
      ))}
      {pin ? (
        <>
          {pin.radius ? <Circle center={{ latitude: pin.lat, longitude: pin.lng }} radius={pin.radius} strokeColor={t.accent} fillColor={t.accent + '22'} /> : null}
          <Marker coordinate={{ latitude: pin.lat, longitude: pin.lng }} />
        </>
      ) : null}
    </MapView>
  );
});

// Custom marker views are redrawn only while something about them changes; otherwise the map stays smooth.
function PersonPin({ p, onPress }: { p: MapPerson; onPress(): void }) {
  const [tracks, setTracks] = useState(true);
  const settle = () => setTimeout(() => setTracks(false), 800);
  useEffect(() => {
    setTracks(true);
    const id = setTimeout(() => setTracks(false), 2500);
    return () => clearTimeout(id);
  }, [p.name, p.avatarKey, p.battery, p.charging, p.caption, p.selected]);
  return (
    <Marker coordinate={{ latitude: p.lat, longitude: p.lng }} anchor={{ x: 0.5, y: 1 }} onPress={onPress} tracksViewChanges={tracks} zIndex={p.selected ? 10 : 5}>
      <PersonMarker p={p} onImage={settle} arrow={false} />
    </Marker>
  );
}
