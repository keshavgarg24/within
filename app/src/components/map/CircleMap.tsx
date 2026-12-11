// Android: MapLibre with free OpenStreetMap vector styles and Esri imagery (no API key or billing account).
import { Camera, CameraRef, GeoJSONSource, Layer, Map, ViewAnnotation } from '@maplibre/maplibre-react-native';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SATELLITE_STYLE } from '@/lib/config';
import { type Look, mapStyle } from '@/lib/mapStyle';
import { useTheme } from '@/theme';
import { PersonMarker, PlaceDot, RouteDot } from './Marker';
import type { CircleMapProps, LatLng, MapHandle } from './types';
import { useSmooth } from './useSmooth';

function ring(c: LatLng, meters: number): [number, number][] {
  const dLat = meters / 111320;
  const dLng = dLat / Math.cos((c.lat * Math.PI) / 180);
  return Array.from({ length: 49 }, (_, i) => {
    const a = (i / 48) * 2 * Math.PI;
    return [c.lng + dLng * Math.cos(a), c.lat + dLat * Math.sin(a)];
  });
}

const bounds = (pts: LatLng[]): [number, number, number, number] => [
  Math.min(...pts.map((p) => p.lng)), Math.min(...pts.map((p) => p.lat)), Math.max(...pts.map((p) => p.lng)), Math.max(...pts.map((p) => p.lat)),
];

export const CircleMap = forwardRef<MapHandle, CircleMapProps>(function CircleMap(
  { mapType = 'auto', people = [], places = [], route, events, pin, onPressPerson, onPressMap, preview, bottomInset = 0 },
  ref,
) {
  const t = useTheme();
  const camera = useRef<CameraRef>(null);
  const [failed, setFailed] = useState(false);
  const shown = useSmooth(people);

  useImperativeHandle(ref, () => ({
    focus: (p) => camera.current?.flyTo({ center: [p.lng, p.lat], zoom: 15.5, duration: 600 }),
    fit: (pts) => {
      if (pts.length === 1) camera.current?.flyTo({ center: [pts[0]!.lng, pts[0]!.lat], zoom: 14.5, duration: 600 });
      else if (pts.length > 1) camera.current?.fitBounds(bounds(pts), { padding: { top: 180, bottom: bottomInset + 60, left: 70, right: 70 }, duration: 700 });
    },
  }));

  const areas = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: [
        ...places.map((p) => ({ p, r: p.radius })),
        ...shown.filter((p) => p.bubble).map((p) => ({ p, r: p.bubble! })),
        // the doubt around a dot, for the person being followed
        ...shown.filter((p) => (p.pinned || p.selected) && p.accuracy && p.accuracy > 25 && p.accuracy < 400 && !p.bubble).map((p) => ({ p, r: p.accuracy! })),
        ...(pin?.radius ? [{ p: pin, r: pin.radius }] : []),
      ].map(({ p, r }) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [ring(p, r)] } })),
    }),
    [places, shown, pin],
  );

  // light only: dark map styles hide the very places and streets this map is for
  const look: Look = mapType === 'hybrid' ? 'hybrid' : mapType === 'terrain' ? 'terrain' : 'street';
  const [drawn, setDrawn] = useState<Awaited<ReturnType<typeof mapStyle>> | null>(null);
  useEffect(() => {
    let live = true;
    mapStyle(look).then((s) => live && setDrawn(s));
    return () => {
      live = false;
    };
  }, [look]);
  const style = mapType === 'satellite' ? SATELLITE_STYLE : (drawn ?? 'https://tiles.openfreemap.org/styles/liberty');
  const routePoints = route?.map(([lat, lng]) => ({ lat, lng }));

  return (
    <>
    <Map
      style={StyleSheet.absoluteFill}
      mapStyle={style as never}
      logo={false}
      compass={!preview}
      compassPosition={{ top: 112, right: 14 }}
      attribution
      // the credit the map data requires, kept above the sheet instead of hidden behind it
      attributionPosition={{ bottom: bottomInset + 8, left: 8 }}
      touchRotate={!preview}
      touchPitch={!preview}
      doubleTapZoom={!preview}
      onDidFailLoadingMap={() => setFailed(true)}
      onDidFinishLoadingMap={() => setFailed(false)}
      dragPan={!preview}
      touchZoom={!preview}
      onPress={(e) => onPressMap?.({ lng: e.nativeEvent.lngLat[0], lat: e.nativeEvent.lngLat[1] })}
    >
      <Camera
        ref={camera}
        initialViewState={routePoints?.length ? { bounds: bounds(routePoints), padding: { top: 30, bottom: 30, left: 30, right: 30 } } : pin ? { center: [pin.lng, pin.lat], zoom: 15 } : { center: [79, 22.6], zoom: 3.4 }}
      />
      <GeoJSONSource id="areas" data={areas}>
        <Layer id="areas-fill" type="fill" paint={{ 'fill-color': t.accent, 'fill-opacity': 0.14 }} />
        <Layer id="areas-line" type="line" paint={{ 'line-color': t.accent, 'line-width': 1.5, 'line-opacity': 0.6 }} />
      </GeoJSONSource>
      {route && route.length > 1 ? (
        <GeoJSONSource id="route" data={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route.map(([lat, lng]) => [lng, lat]) } }}>
          <Layer id="route-casing" type="line" paint={{ 'line-color': '#ffffff', 'line-width': 9 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
          <Layer id="route-line" type="line" paint={{ 'line-color': t.accent, 'line-width': 5 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
        </GeoJSONSource>
      ) : null}
      {routePoints?.length ? (
        <>
          <ViewAnnotation id="start" lngLat={[routePoints[0]!.lng, routePoints[0]!.lat]}><RouteDot /></ViewAnnotation>
          <ViewAnnotation id="end" lngLat={[routePoints[routePoints.length - 1]!.lng, routePoints[routePoints.length - 1]!.lat]}><RouteDot end /></ViewAnnotation>
        </>
      ) : null}
      {events?.map((e, i) => (
        <ViewAnnotation key={i} id={`ev${i}`} lngLat={[e.lng, e.lat]}><RouteDot event={e.kind} /></ViewAnnotation>
      ))}
      {places.map((p) => (
        <ViewAnnotation key={p.id} id={p.id} lngLat={[p.lng, p.lat]}><PlaceDot icon={p.icon} /></ViewAnnotation>
      ))}
      {pin ? <ViewAnnotation id="pin" lngLat={[pin.lng, pin.lat]}><RouteDot /></ViewAnnotation> : null}
      {shown.map((p) => (
        <ViewAnnotation key={p.id} id={p.id} lngLat={[p.lng, p.lat]} anchor="bottom">
          <Pressable onPress={() => onPressPerson?.(p.id)}>
            <PersonMarker p={p} />
          </Pressable>
        </ViewAnnotation>
      ))}
    </Map>
    {failed ? (
      <View pointerEvents="none" style={{ position: 'absolute', top: '40%', alignSelf: 'center', backgroundColor: t.surface, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 8 }}>
        <Text style={{ color: t.textDim, fontWeight: '600' }}>The map needs a connection. People and places are still listed below.</Text>
      </View>
    ) : null}
    </>
  );
});
