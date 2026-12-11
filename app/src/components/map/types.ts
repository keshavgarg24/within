export type MapType = 'auto' | 'street' | 'satellite' | 'hybrid' | 'terrain';
export type LatLng = { lat: number; lng: number };

export type MapPerson = LatLng & {
  id: string;
  name: string;
  avatarKey: string | null;
  battery: number;
  charging: boolean;
  caption?: string; // "here for 1 day, 11 hrs"
  captionIcon?: string;
  bubble?: number; // radius in metres when only an area is shared
  selected?: boolean;
  /** metres of doubt around the dot */
  accuracy?: number;
  /** the last position is old: shown faded */
  stale?: boolean;
  /** the person the landing page is following */
  pinned?: boolean;
};

export type MapPlace = LatLng & { id: string; name: string; icon: string; radius: number };

export type MapHandle = {
  focus(p: LatLng, meters?: number): void;
  fit(points: LatLng[]): void;
};

export type CircleMapProps = {
  mapType?: MapType;
  people?: MapPerson[];
  places?: MapPlace[];
  route?: [number, number][]; // [lat, lng]
  events?: (LatLng & { kind: string })[];
  pin?: LatLng & { radius?: number };
  onPressPerson?(id: string): void;
  onPressMap?(p: LatLng): void;
  /** static preview inside a card */
  preview?: boolean;
  traffic?: boolean;
  buildings?: boolean;
  pois?: boolean;
  bottomInset?: number;
};
