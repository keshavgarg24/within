// What kinds of places the Android map knows about, how they are grouped and coloured, and how the raw tile data
// (OpenStreetMap through OpenFreeMap, and Overture Maps businesses) turns into something a person can read.
// Pure functions only, so they are covered by plain unit tests.

export type GroupId = 'food' | 'shop' | 'health' | 'learn' | 'stay' | 'worship' | 'civic' | 'move' | 'money' | 'fun' | 'nature' | 'service';

export const GROUPS: Record<GroupId, { label: string; color: string }> = {
  food: { label: 'Food & drink', color: '#E8710A' },
  shop: { label: 'Shopping', color: '#3B6FD4' },
  health: { label: 'Health', color: '#D93F4F' },
  learn: { label: 'Education', color: '#6C5CE7' },
  stay: { label: 'Stay', color: '#9B59B6' },
  worship: { label: 'Worship', color: '#B4863A' },
  civic: { label: 'Public services', color: '#4A6572' },
  move: { label: 'Transport', color: '#1E88E5' },
  money: { label: 'Banks & fuel', color: '#2E9E6B' },
  fun: { label: 'Fun & culture', color: '#D81B8F' },
  nature: { label: 'Parks & sport', color: '#3F9E4D' },
  service: { label: 'Services', color: '#7B8794' },
};

// ---- OpenStreetMap places (the `poi` layer of the OpenFreeMap tiles) ----
//
// Each class gets a tier that says how early it appears while zooming in: A are landmarks (hospitals, stations,
// museums), B everyday places (restaurants, shops, banks), C smaller things, D street furniture. Classes that are only
// clutter (gates, bins, bollards, bicycle racks) are not listed and never drawn.
export type Tier = 'a' | 'b' | 'c' | 'd';

const OSM: Record<string, [Tier, GroupId, string?]> = {
  // landmarks
  hospital: ['a', 'health'], college: ['a', 'learn'], airport: ['a', 'move'], railway: ['a', 'move'], stadium: ['a', 'fun'],
  zoo: ['a', 'fun'], museum: ['a', 'fun'], attraction: ['a', 'fun'], castle: ['a', 'fun'], monument: ['a', 'fun'],
  theme_park: ['a', 'fun', 'amusement_park'], harbor: ['a', 'move'], ferry_terminal: ['a', 'move', 'ferry'], park: ['a', 'nature'],
  // everyday
  restaurant: ['b', 'food'], cafe: ['b', 'food'], fast_food: ['b', 'food'], bar: ['b', 'food'], bakery: ['b', 'food'],
  ice_cream: ['b', 'food'], beer: ['b', 'food'], pharmacy: ['b', 'health'], doctors: ['b', 'health'], dentist: ['b', 'health'],
  bank: ['b', 'money'], atm: ['b', 'money', 'bank'], fuel: ['b', 'money'], grocery: ['b', 'shop'], shop: ['b', 'shop'],
  clothing_store: ['b', 'shop'], lodging: ['b', 'stay'], school: ['b', 'learn'], library: ['b', 'learn'], cinema: ['b', 'fun'],
  theatre: ['b', 'fun'], post: ['b', 'civic'], police: ['b', 'civic'], fire_station: ['b', 'civic'], town_hall: ['b', 'civic'],
  place_of_worship: ['b', 'worship'], garden: ['b', 'nature'], sports_centre: ['b', 'nature', 'pitch'], art_gallery: ['b', 'fun'],
  music: ['b', 'fun'], cemetery: ['b', 'civic'],
  // smaller
  hairdresser: ['c', 'service'], laundry: ['c', 'service'], veterinary: ['c', 'service'], playground: ['c', 'nature'],
  pitch: ['c', 'nature'], swimming_pool: ['c', 'nature', 'swimming'], swimming: ['c', 'nature'], bicycle_rental: ['c', 'move'],
  car: ['c', 'service'], bus: ['c', 'move'], alcohol_shop: ['c', 'shop'], butcher: ['c', 'shop'], bicycle: ['c', 'shop'],
  dog_park: ['c', 'nature'], golf: ['c', 'nature'], tennis: ['c', 'nature', 'tennis'], picnic_site: ['c', 'nature'],
  // street furniture, only when zoomed right in
  toilets: ['d', 'service'], parking: ['d', 'move'], drinking_water: ['d', 'service'], telephone: ['d', 'service'],
  office: ['d', 'service', 'suitcase'], information: ['d', 'service'], shelter: ['d', 'service'], recycling: ['d', 'service', 'dot_11'],
  motorcycle_parking: ['d', 'move', 'parking'],
};

/** Names of the icons in OpenFreeMap's sprite (the file that holds all map pictures). Only these can be drawn. */
export const SPRITE = new Set(
  ('aerialway airfield airport alcohol_shop american_football amusement_park aquarium art_gallery attraction bakery bank bar baseball basketball beer ' +
    'bicycle bicycle_rental building bus butcher cafe campsite car castle cemetery cinema clothing_store college commercial cricket dam dentist doctors ' +
    'dog_park drinking_water embassy entrance fast_food ferry fire_station florist fuel furniture garden gift golf grocery hairdresser harbor heart ' +
    'heliport hospital ice_cream industry information laundry library lighthouse lodging monument mountain museum music park parking parking_garage ' +
    'pharmacy picnic_site pitch place_of_worship playground police post prison railway ranger_station restaurant school shelter shop skiing soccer ' +
    'stadium suitcase swimming telephone tennis theatre toilets town_hall veterinary volcano warehouse waste_basket zoo dot_11').split(' '),
);

export function osmClasses(tier: Tier): string[] {
  return Object.entries(OSM).filter(([, v]) => v[0] === tier).map(([k]) => k);
}

/** [class, icon] pairs for a `match` expression: the sprite icon to draw for each class. */
export function osmIcons(): [string, string][] {
  const out: [string, string][] = [];
  for (const [cls, [, , icon]] of Object.entries(OSM)) {
    const name = icon ?? cls;
    if (SPRITE.has(name)) out.push([cls, name]);
  }
  return out;
}

export function osmGroup(cls: string | undefined): GroupId | undefined {
  return cls ? OSM[cls]?.[1] : undefined;
}

// ---- Overture Maps businesses (shops and services, with phone, website and address) ----
//
// Overture lists roughly 230 kinds of place and a lot of them are offices and suppliers nobody looks for on a family
// map. Only consumer-facing kinds are drawn.
const OVERTURE: Record<GroupId, string[]> = {
  food: ['restaurant', 'casual_eatery', 'fast_food_restaurant', 'cafe', 'coffee_shop', 'bar', 'lounge', 'dance_club', 'non_alcoholic_beverage_venue', 'food_and_beverage_store', 'convenience_store', 'food_service'],
  shop: ['shopping', 'fashion_and_apparel_store', 'electronics_store', 'hardware_home_and_garden_store', 'flowers_and_gifts_store', 'books_music_and_video_store', 'specialty_store', 'personal_care_and_beauty_store', 'sporting_goods_store', 'arts_crafts_and_hobby_store', 'animal_and_pet_store', 'toys_and_games_store', 'office_supply_store', 'shopping_mall', 'warehouse_club_store', 'musical_instrument_and_pro_audio_store', 'auto_dealer', 'vehicle_dealer'],
  health: ['hospital', 'pharmacy_and_drug_store', 'dental_clinic', 'diagnostics_imaging_or_lab_service', 'health_care', 'specialized_health_care', 'outpatient_care_facility', 'vision_or_eye_care_clinic', 'complementary_and_alternative_medicine', 'behavioral_or_mental_health_clinic', 'medical_service', 'surgery', 'physical_medicine_and_rehabilitation', 'reproductive_perinatal_and_womens_care', 'wellness_service', 'gym', 'fitness_studio', 'sport_or_fitness_facility'],
  learn: ['education', 'place_of_learning', 'specialty_school', 'college_university', 'high_school', 'preschool', 'elementary_school', 'tutoring_service', 'educational_service', 'library'],
  stay: ['hotel', 'lodging', 'resort'],
  worship: ['hindu_place_of_worship', 'christian_place_of_worship', 'muslim_place_of_worship', 'sikh_place_of_worship', 'buddhist_place_of_worship', 'jain_place_of_worship', 'jewish_place_of_worship', 'religious_organization'],
  civic: ['government_office', 'police_station', 'community_center', 'social_or_community_service', 'civic_organization', 'post_office'],
  move: ['train_station', 'public_transit_facility_or_service', 'air_transport_facility_or_service', 'taxi_or_ride_share_service', 'parking', 'travel_and_transportation'],
  money: ['bank_or_credit_union', 'atm', 'gas_station'],
  fun: ['historic_site', 'museum', 'monument', 'art_gallery', 'stadium_arena', 'movie_theater', 'music_venue', 'arts_and_entertainment', 'sports_and_recreation'],
  nature: ['park'],
  service: ['personal_or_beauty_service', 'laundry_service', 'automotive_service', 'animal_or_pet_service', 'rental_service', 'vehicle_parts_store'],
};

const OVERTURE_GROUP = new Map<string, GroupId>(Object.entries(OVERTURE).flatMap(([g, cats]) => cats.map((c) => [c, g as GroupId] as const)));

export function overtureGroup(category: string | undefined): GroupId | undefined {
  return category ? OVERTURE_GROUP.get(category) : undefined;
}

/** `[category, ...]` lists per group, in group order, for a `match` expression. */
export function overtureLists(): [GroupId, string[]][] {
  return (Object.keys(OVERTURE) as GroupId[]).map((g) => [g, OVERTURE[g]]);
}

export function overtureCategories(): string[] {
  return [...OVERTURE_GROUP.keys()];
}

// ---- what the card shows when a place is tapped ----

export type PlaceInfo = {
  name: string;
  category: string;
  group?: GroupId;
  lat: number;
  lng: number;
  address?: string;
  phone?: string;
  website?: string;
  brand?: string;
  source: 'osm' | 'overture';
};

/** "fashion_and_apparel_store" becomes "Fashion & apparel store". */
export function readable(id: string | undefined): string {
  if (!id) return 'Place';
  const s = id.replace(/_and_/g, ' & ').replace(/_or_/g, ' / ').replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function parse<T>(raw: unknown): T | undefined {
  if (raw == null) return undefined;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function cleanUrl(u: string | undefined): string | undefined {
  if (!u) return undefined;
  const v = u.trim();
  if (!/^https?:\/\//i.test(v)) return undefined; // never hand a non-web address to the phone
  return v;
}

type Props = Record<string, unknown>;

/** Turns a tapped map feature into a card, or null when it is not a place worth showing. */
export function describePlace(props: Props, lat: number, lng: number): PlaceInfo | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  // Overture business: carries a category taxonomy, phones and websites as JSON text
  if ('basic_category' in props || 'taxonomy' in props || 'confidence' in props) {
    const name = String(props['@name'] ?? parse<{ primary?: string }>(props.names)?.primary ?? '').trim();
    if (!name) return null;
    const cat = typeof props.basic_category === 'string' ? props.basic_category : parse<{ primary?: string }>(props.taxonomy)?.primary;
    const a = parse<{ freeform?: string; locality?: string; postcode?: string }[]>(props.addresses)?.[0];
    const address = [a?.freeform, a?.locality, a?.postcode].filter((x) => x && String(x).trim()).join(', ') || undefined;
    const phone = parse<string[]>(props.phones)?.[0];
    const website = cleanUrl(parse<string[]>(props.websites)?.[0]);
    const brand = parse<{ names?: { primary?: string } }>(props.brand)?.names?.primary;
    return { name, category: readable(cat), group: overtureGroup(cat), lat, lng, address, phone: phone?.trim() || undefined, website, brand, source: 'overture' };
  }
  // OpenStreetMap place
  const name = String(props.name_en ?? props['name:latin'] ?? props.name ?? '').trim();
  if (!name) return null;
  const cls = typeof props.class === 'string' ? props.class : undefined;
  const sub = typeof props.subclass === 'string' ? props.subclass : undefined;
  return { name, category: readable(sub && sub !== cls ? sub : cls), group: osmGroup(cls), lat, lng, source: 'osm' };
}
