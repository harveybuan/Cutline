// What the editing engine sends. Times are ticks, 254 016 000 000 to the second, unless a name
// says seconds.
export const TICKS = 254_016_000_000;
export const seconds = (ticks: number) => ticks / TICKS;
export const ticks = (time: number) => Math.round(time * TICKS);

export type State = {
  revision: number;
  dirty: boolean;
  /** What undo and redo would do next. */
  undo: string | null;
  redo: string | null;
  /** Seconds. */
  playhead: number;
  duration: number;
  path: string | null;
  /** The microphone is being recorded. */
  recording: boolean;
  /** Files that turned out not to be readable once their picture was asked for. */
  unreadable?: number;
};
export type Command = {
  id: string;
  label: string;
  /** Where it sits in the menus. Empty for commands without a menu entry. */
  menu: string[];
  shortcut: string | null;
  /** Its input, described for people. */
  params: string;
  query: boolean;
  /** Why it cannot run now. */
  blocked: string | null;
};
export type Segment = {
  clip: number;
  /** The file it shows, an item of the bin. */
  item: number;
  name: string;
  start: number;
  duration: number;
  end: number;
  sourceIn: number;
  sourceOut: number;
  speed: number;
  reverse: boolean;
  enabled: boolean;
  gainDb: number;
  link: number | null;
  label: string;
  customLabelColor: string | null;
  effects: { effect: string; enabled: boolean }[];
};
export type Transition = {
  id: number;
  effect: string;
  start: number;
  duration: number;
  from: number | null;
  to: number | null;
  reverse: boolean;
  align: string;
  params: Record<string, unknown>;
};
export type Track = {
  id: number;
  name: string;
  locked: boolean;
  syncLock: boolean;
  enabled: boolean;
  muted: boolean;
  solo: boolean;
  label: string | null;
  items: Segment[];
  transitions: Transition[];
};
export type Marker = {
  id: number;
  start: number;
  duration: number;
  kind: string;
  name: string;
  comment: string;
  color: string;
};
export type Sequence = {
  id: number;
  name: string;
  settings: {
    width: number;
    height: number;
    frame_rate: { num: number; den: number };
    sample_rate: number;
  };
  duration: number;
  in: number | null;
  out: number | null;
  markers: Marker[];
  /** V1 first. Later ones are drawn above. */
  video: Track[];
  audio: Track[];
  selection: number[];
  transitionSelection: number[];
  gapSelection: { track: number; start: number; end: number } | null;
};
export type BinItem = {
  item: number;
  name: string;
  /** Movie, Audio, Still, Sequence, Bin and others. */
  type: string;
  duration: number;
  label: string;
  children?: BinItem[];
};
export type ProjectView = {
  name: string;
  activeSequence: number | null;
  root: { id: number; name: string; children: BinItem[] };
};
/** A value of an effect, tagged with its kind. */
export type Value =
  | { Float: number }
  | { Vec2: { x: number; y: number } | [number, number] }
  | { Color: [number, number, number, number] }
  | { Bool: boolean }
  | { Choice: number }
  | { Text: string }
  | { Curve: [number, number][] }
  | { Path: unknown };
export type Keyframe = { time: number; value: Value; interp: string };
export type Param = { value: Value; keyframes?: Keyframe[] };
export type Effect = {
  effect: string;
  enabled: boolean;
  params: Record<string, Param>;
  masks?: unknown[];
};
export type ClipDetail = {
  track: number;
  clip: {
    id: number;
    item: number;
    name: string;
    start: number;
    duration: number;
    source_in: number;
    speed: number;
    enabled: boolean;
    effects: Effect[];
  };
  /** Of its own picture, and how wide its pixels are beside those of the edit. */
  size?: { width: number; height: number; par: number } | null;
  /** Every parameter at the playhead, by effect. */
  now: Record<string, Value>[];
  /** The playhead inside the file. Keyframes are placed in this time. */
  mediaTime: number;
};
export type ParamInfo = {
  id: string;
  label: string;
  type: string;
  default: Value;
  animatable: boolean;
  group?: string;
  min?: number;
  max?: number;
  softMin?: number;
  softMax?: number;
  unit?: string;
  options?: string[];
};
export type EffectInfo = {
  id: string;
  name: string;
  kind: 'Video' | 'Audio' | 'VideoTransition' | 'AudioTransition';
  /** "Video Effects/Blur & Sharpen" */
  path: string;
  folder: string;
  paramInfo: ParamInfo[];
};
export type Job = { id: number; label: string; progress?: number; [key: string]: unknown };
