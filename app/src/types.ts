// Shapes returned by the Within server (see server/README.md).
export type Person = { id: string; username: string; display_name: string; avatar_key: string | null; status?: string };
export type Me = Person & { email?: string; phone?: string; bio: string; status: string; discoverable?: boolean };

export type Point = {
  ts: string;
  lat: number;
  lng: number;
  accuracy: number;
  speed: number;
  heading: number;
  battery: number; // 0-100, -1 unknown
  charging: boolean;
  activity: string;
  phone_use?: boolean;
};

export type Circle = {
  id: string;
  name: string;
  kind: 'family' | 'friends' | 'other';
  invite_code?: string;
  role: 'admin' | 'member';
  sharing: boolean;
  members: number;
  room_id: string;
};

export type Member = {
  user: Me;
  role: 'admin' | 'member';
  label: string;
  sharing: boolean;
  online: boolean;
  location: Point | null;
  since: string | null;
  place: PlaceRef | null;
  place_alerts: boolean;
  bubble: { until: string; radius: number } | null;
};

export type PlaceRef = { id: string; name: string; icon: string };

export type Place = { id: string; circle_id: string; name: string; lat: number; lng: number; radius: number; created_by: string; icon: string };

export type CircleEvent = { id: number; user_id: string; kind: string; data: Record<string, unknown>; created_at: string };

export type Room = {
  id: string;
  kind: 'dm' | 'group' | 'circle';
  name: string;
  circle_id: string | null;
  members: string[];
  unread: number;
  last_message: { id: number; sender_id: string; body: string; kind: string; created_at: string } | null;
};

export type Message = {
  id: number;
  room_id: string;
  sender_id: string;
  body: string;
  media_key: string | null;
  kind: 'text' | 'image' | 'video' | 'voice' | 'snap' | 'location';
  view_once: boolean;
  viewed: boolean;
  reply_to: number | null;
  client_id?: string;
  created_at: string;
  expires_at: string | null;
  reactions: { user_id: string; emoji: string }[];
};

export type Post = {
  id: number;
  author: Person;
  caption: string;
  media_keys: string[];
  visibility: string;
  circle_id: string | null;
  created_at: string;
  likes: number;
  comments: number;
  liked_by_me: boolean;
};

export type Comment = { id: number; post_id: number; author: Person; body: string; created_at: string };
export type StoryGroup = {
  user: Person;
  stories: { id: number; media_key: string; caption: string; created_at: string; expires_at: string; viewed: boolean }[];
  has_unseen: boolean;
};
export type Friend = Person & { status: 'pending' | 'accepted'; direction: 'incoming' | 'outgoing' | 'mutual' };
export type Notif = { id: number; kind: string; data: Record<string, unknown>; read: boolean; created_at: string };
export type ListT = { id: string; title: string; kind: string; items: { id: number; text: string; done: boolean; assigned_to: string | null }[] };
export type Contact = { id: string; name: string; phone: string };

export type DriveEvent = { kind: 'speeding' | 'hard_brake' | 'rapid_accel' | 'phone_use'; ts: string; lat: number; lng: number; value: number };
export type Segment = {
  type: 'stay' | 'drive' | 'walk';
  start: string;
  end: string;
  ongoing?: boolean;
  lat: number;
  lng: number;
  end_lat: number;
  end_lng: number;
  distance_m: number;
  max_speed: number;
  events?: DriveEvent[];
  path?: [number, number][]; // [lat, lng]
  place?: PlaceRef;
};
export type DriveStats = { drives: number; distance_m: number; max_speed: number; speeding: number; phone_use: number; rapid_accel: number; hard_brake: number };
export type MemberDriving = { user_id: string; week: DriveStats; previous: DriveStats };
export type Pet = { id: string; circle_id: string; name: string; species: string; care: { id: number; user_id: string; kind: string; note: string; created_at: string }[] };
export type Gathering = { id: string; circle_id: string; title: string; place: string; starts_at: string; created_by: string };
export type Journey = { id: string; user_id: string; circle_id: string; name: string; lat: number; lng: number; total_m: number; eta_at: string | null; started_at: string };
