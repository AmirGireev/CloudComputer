// Describes everything the browser and the host say to each other.
export const PACKET = { h264: 1, jpeg: 2, audio: 3, thumb: 4 } as const;
export type Codec = "h264" | "jpeg";
export type Quality = "low" | "normal" | "high";
export type PcStatus = "off" | "starting" | "on" | "busy" | "error";

export interface Person {
  id: string;
  name: string;
  color: string;
  host: boolean;
  starts: string[];
  uses: string[];
  banned: string[];
  online: boolean;
  device: string;
  at: { pc: string; screen: number; part: number } | null;
}

export interface Part {
  part: number;
  width: number;
  height: number;
  watchOnly?: boolean;
}

export interface ScreenInfo {
  screen: number;
  person: string;
  parts: Part[];
  phone: boolean;
  own?: { title: string; steer: boolean; allowed: string[]; asked: string[]; sound: boolean; caught?: boolean };
}

export interface Pointer {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
}

export type Steer = { x: number; y: number; buttons: number } | { dx: number; dy: number; buttons: number } | { sym: number; down: boolean } | { gone: true };

export interface Rules {
  people: number;
  screens: number;
  memoryGb: number;
  cpus: number;
  card: boolean;
  cardPicture: boolean;
  quality: Quality;
  copies: number;
  start: boolean;
  programs: boolean;
  invite: boolean;
}

export interface Twin {
  mine: boolean;
  first: boolean;
  busy: string;
  at: number;
  beside: string[];
  problem: string;
  others: { key: string; name: string; online: boolean; on: boolean }[];
}

export interface Pc {
  id: string;
  name: string;
  root: string;
  parent: string | null;
  status: PcStatus;
  note: string;
  createdBy: string;
  createdAt: number;
  screens: ScreenInfo[];
  rules: Rules;
  may: { start: boolean; stop: boolean; copy: boolean; programs: boolean; invite: boolean; screens: number };
  own: boolean;
  given: boolean;
  wall: string;
  twin: Twin | null;
}

export interface Card {
  name: string;
  picture: boolean;
}

export interface Settings {
  running: number;
  autostart: boolean;
}

export interface HostSettings extends Settings {
  most: { memoryGb: number; cpus: number };
  card: Card;
  fresh: Rules;
  canAutostart: boolean;
}

export interface Sharing {
  home: boolean;
  internet: "off" | "starting" | "on";
  fixed: boolean;
  problem: string;
}

export interface MergeSide {
  at?: number;
  size?: number;
  picture?: string | null;
  more?: string[];
  less?: string[];
  added?: number;
  removed?: number;
}

export interface MergeFile {
  path: string;
  action: "add" | "change" | "merge" | "delete" | "conflict";
  ours?: MergeSide;
  theirs?: MergeSide;
  isNew?: boolean;
  oursGone?: boolean;
  theirsGone?: boolean;
}

export interface MergePlan {
  id: string;
  files: MergeFile[];
  programs: string[];
}

export type MergeChoice = "ours" | "theirs" | "both";

export interface MergeResult {
  counts: Record<MergeFile["action"], number>;
  skipped: string[];
  installed: string[];
  failed: string[];
  undo: string | null;
}

export interface Saved {
  id: string;
  at: number;
  label: string;
  kind: "auto" | "own" | "merge" | "back";
  count?: number;
  names?: string[];
  added?: string[];
  packages?: number;
}

export interface SavedChanges {
  count: number;
  files: { path: string; how: "comes back" | "goes away" | "changes" }[];
  removes: string[];
  installs: string[];
}

export interface FileList {
  path: string;
  items: { name: string; folder: boolean; size: number; changed: number }[];
}

export interface Setup {
  docker: "checking" | "missing" | "off" | "starting" | "ready";
  image: "missing" | "building" | "ready" | "failed";
  progress: number;
  step: string;
}

export type HelperProvider = "claude" | "openai" | "gemini";

export interface HelperNote {
  from: "you" | "helper" | "step" | "problem";
  text: string;
}

export interface Helper {
  name: string;
  maker: string;
  model: string;
  models: { id: string; about: string }[];
  limit: number;
  spent: number;
  pc: string;
  status: "idle" | "working";
  screen: number | null;
  mine: boolean;
  notes: HelperNote[];
}

export type ToServer =
  | { t: "enter"; pc: string; width: number; height: number; phone: boolean; part?: number | "new" }
  | { t: "view"; pc: string; screen: number; part?: number; side?: boolean }
  | { t: "away" }
  | { t: "codec"; codec: Codec }
  | { t: "sound"; on: boolean }
  | { t: "thumbs"; on: boolean }
  | { t: "size"; width: number; height: number }
  | { t: "pointer"; x: number; y: number; buttons: number; part?: number }
  | { t: "turn"; dx: number; dy: number; buttons: number }
  | { t: "key"; sym: number; down: boolean }
  | { t: "paste"; text: string }
  | { t: "keyframe" }
  | { t: "menu" }
  | { t: "watchOnly"; on: boolean; part?: number }
  | { t: "share"; pc: string; title: string; width: number; height: number; steer: boolean; sound?: boolean; whole?: boolean }
  | { t: "shared"; width: number; height: number; sound: boolean }
  | { t: "mouse"; x: number; y: number; down: boolean; caught?: boolean }
  | { t: "allow"; person: string; on: boolean }
  | { t: "ask" };

export type ToClient =
  | { t: "state"; me: string; people: Person[]; pcs: Pc[]; invites: Record<string, string>; sharing: Sharing | null; settings: HostSettings | null; helper: Helper | null }
  | { t: "at"; pc: string; screen: number; part: number; width: number; height: number }
  | { t: "lost"; reason: string }
  | { t: "size"; width: number; height: number }
  | { t: "shape"; x: number; y: number; png: string }
  | { t: "cursors"; list: { person: string; x: number; y: number; down: boolean }[] }
  | { t: "clip"; text: string }
  | { t: "thumb"; pc: string; screen: number; part: number; jpg: string }
  | { t: "wanted"; codecs: Codec[]; key: boolean; sound: boolean }
  | { t: "steer"; act: Steer }
  | { t: "problem"; text: string };
