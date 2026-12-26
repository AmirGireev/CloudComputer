// Describes everything the browser and the host say to each other.
export const PACKET = { h264: 1, jpeg: 2, audio: 3 } as const;
export type Codec = "h264" | "jpeg";
export type PcStatus = "off" | "starting" | "on" | "busy" | "error";

export interface Person {
  id: string;
  name: string;
  color: string;
  host: boolean;
  mayStart: boolean;
  online: boolean;
  at: { pc: string; screen: number } | null;
}

export interface ScreenInfo {
  screen: number;
  person: string;
  width: number;
  height: number;
  phone: boolean;
  watchOnly: boolean;
  second: { width: number; height: number } | null;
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
  mayStart: boolean;
  mayStop: boolean;
  given: boolean;
}

export interface Settings {
  people: number;
  memoryGb: number;
  cpus: number;
  running: number;
  autostart: boolean;
}

export interface HostSettings extends Settings {
  most: { memoryGb: number; cpus: number };
  canAutostart: boolean;
}

export interface Sharing {
  home: boolean;
  internet: "off" | "starting" | "on";
  problem: string;
}

export interface MergeFile {
  path: string;
  action: "add" | "change" | "merge" | "delete" | "conflict";
  ours?: string | null;
  theirs?: string | null;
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
  notes: HelperNote[];
}

export type ToServer =
  | { t: "enter"; pc: string; width: number; height: number; phone: boolean; second?: boolean }
  | { t: "view"; pc: string; screen: number; second?: boolean }
  | { t: "away" }
  | { t: "codec"; codec: Codec }
  | { t: "sound"; on: boolean }
  | { t: "thumbs"; on: boolean }
  | { t: "size"; width: number; height: number }
  | { t: "pointer"; x: number; y: number; buttons: number; second?: boolean }
  | { t: "key"; sym: number; down: boolean }
  | { t: "paste"; text: string }
  | { t: "keyframe" }
  | { t: "watchOnly"; on: boolean };

export type ToClient =
  | { t: "state"; me: string; people: Person[]; pcs: Pc[]; invites: Record<string, string>; sharing: Sharing | null; settings: HostSettings | null; helper: Helper | null }
  | { t: "at"; pc: string; screen: number; second: boolean; width: number; height: number }
  | { t: "lost"; reason: string }
  | { t: "size"; width: number; height: number }
  | { t: "shape"; x: number; y: number; png: string }
  | { t: "cursors"; list: { person: string; x: number; y: number; down: boolean }[] }
  | { t: "clip"; text: string }
  | { t: "thumb"; pc: string; screen: number; jpg: string }
  | { t: "problem"; text: string };
