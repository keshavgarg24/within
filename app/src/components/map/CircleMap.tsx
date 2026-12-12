// Android: MapLibre with free OpenStreetMap vector tiles, Overture Maps businesses, optional live traffic and Esri imagery.
// No Google service, no API key and no billing account is involved. See lib/map/style.ts for what the map shows.
import { Camera, CameraRef, GeoJSONSource, Layer, Map, MapRef, ViewAnnotation } from '@maplibre/maplibre-react-native';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SATELLITE_STYLE } from '@/lib/config';
import { describePlace, type PlaceInfo } from '@/lib/map/categories.ts';
import { PLACE_LAYERS, type Look } from '@/lib/map/style.ts';
import { latestPlacesUrl, mapStyle } from '@/lib/mapStyle';
import { useFlag, useFlags } from '@/store/flags';
import { useMapLayers } from '@/store/mapLayers';
import { useUi } from '@/store/ui';
import { useTheme } from '@/theme';
import { PersonMarker, PlaceDot, RouteDot } from './Marker';
import { PlaceCard } from './PlaceCard';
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
  { mapType = 'auto', people = [], places = [], route, trails, events, pin, onPressPerson, onPressMap, preview, bottomInset = 0, placeCard, traffic, buildings, pois },
  ref,
) {
  const t = useTheme();
  const camera = useRef<CameraRef>(null);
  const map = useRef<MapRef>(null);
  const [failed, setFailed] = useState(false);
  const [bearing, setBearing] = useState(0);
  const [tapped, setTapped] = useState<PlaceInfo | null>(null);
  const shown = useSmooth(people);

  // what to draw comes from the "Map details" switches, unless a screen decides otherwise
  const uiTraffic = useUi((s) => s.traffic);
  const uiPois = useUi((s) => s.pois);
  const uiBuildings = useUi((s) => s.buildings);
  const uiBusinesses = useUi((s) => s.businesses);
  const layers = useMapLayers();
  const placesSetting = useFlags((s) => s.config.map_places_url);
  const businessesAllowed = useFlag('map_businesses');
  const interactive = !preview;
  const wantBusinesses = interactive && uiBusinesses && businessesAllowed;
  const [placesUrl, setPlacesUrl] = useState<string | undefined>();
  useEffect(() => {
    if (!wantBusinesses) return;
    let live = true;
    void latestPlacesUrl(placesSetting).then((u) => live && setPlacesUrl(u));
    return () => {
      live = false;
    };
  }, [wantBusinesses, placesSetting]);
  useEffect(() => {
    if (interactive) void layers.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive]);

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
  const trafficUrl = (traffic ?? uiTraffic) && interactive ? layers.traffic : null;
  const showPois = pois ?? uiPois;
  const showBuildings = buildings ?? uiBuildings;
  useEffect(() => {
    let live = true;
    void mapStyle({ look, pois: showPois, buildings: showBuildings, businesses: wantBusinesses, placesUrl, trafficUrl }).then((s) => live && setDrawn(s));
    return () => {
      live = false;
    };
  }, [look, showPois, showBuildings, wantBusinesses, placesUrl, trafficUrl]);
  const style = mapType === 'satellite' ? SATELLITE_STYLE : (drawn ?? 'https://tiles.openfreemap.org/styles/liberty');
  const routePoints = route?.map(([lat, lng]) => ({ lat, lng }));
  const cardOn = (placeCard ?? true) && interactive && !onPressMap;

  const press = async (e: { nativeEvent: { lngLat: [number, number]; point: [number, number] } }) => {
    const [lng, lat] = e.nativeEvent.lngLat;
    if (cardOn && mapType !== 'satellite') {
      const [x, y] = e.nativeEvent.point;
      try {
        // a fingertip is bigger than a label: look in a small box around the touch
        const hits = await map.current?.queryRenderedFeatures([[x - 18, y - 18], [x + 18, y + 18]], { layers: PLACE_LAYERS });
        for (const f of hits ?? []) {
          if (f.geometry?.type !== 'Point') continue;
          const [fx, fy] = f.geometry.coordinates as [number, number];
          const info = describePlace((f.properties ?? {}) as Record<string, unknown>, fy, fx);
          if (info) {
            setTapped(info);
            return;
          }
        }
      } catch {
        /* a failed lookup is the same as tapping empty ground */
      }
      setTapped(null);
    }
    onPressMap?.({ lng, lat });
  };

  return (
    <>
    <Map
      ref={map}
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
      onRegionDidChange={(e) => {
        const b = e.nativeEvent.bearing;
        if (typeof b === 'number' && Math.abs(b - bearing) > 3) setBearing(b);
      }}
      dragPan={!preview}
      touchZoom={!preview}
      onPress={(e) => void press(e as never)}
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
      {trails?.some((x) => x.points.length > 1) ? (
        <GeoJSONSource id="trails" data={{ type: 'FeatureCollection', features: trails.filter((x) => x.points.length > 1).map((x) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: x.points.map(([lat, lng]) => [lng, lat]) } })) }}>
          <Layer id="trail-casing" type="line" paint={{ 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.9 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
          <Layer id="trail-line" type="line" paint={{ 'line-color': t.accent, 'line-width': 4.5 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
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
      {tapped ? <ViewAnnotation id="tapped" lngLat={[tapped.lng, tapped.lat]}><RouteDot /></ViewAnnotation> : null}
      {shown.map((p) => (
        <ViewAnnotation key={p.id} id={p.id} lngLat={[p.lng, p.lat]} anchor="bottom">
          <Pressable onPress={() => onPressPerson?.(p.id)}>
            <PersonMarker p={p} bearing={bearing} />
          </Pressable>
        </ViewAnnotation>
      ))}
    </Map>
    {tapped ? <PlaceCard place={tapped} bottom={bottomInset + 12} onClose={() => setTapped(null)} /> : null}
    {failed ? (
      <View pointerEvents="none" style={{ position: 'absolute', top: '40%', alignSelf: 'center', backgroundColor: t.surface, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 8 }}>
        <Text style={{ color: t.textDim, fontWeight: '600' }}>The map needs a connection. People and places are still listed below.</Text>
      </View>
    ) : null}
    </>
  );
});
