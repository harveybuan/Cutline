export type Asset = {
  Id: string;
  Name: string;
  Duration: number;
  Width: number;
  Height: number;
  HasAudio: boolean;
  Peaks: number[];
  /** The YouTube video this footage is from. Empty for ordinary files. */
  YouTube?: string;
  /** Seconds a moment falls later in the original than on YouTube. */
  Shift?: number;
  /** The user has lined their file up with the YouTube video. */
  Linked?: boolean;
  /** A picture, shown for as long as its clip lasts. */
  Still?: boolean;
  /** How the camera recorded it, if the user said so: dcinelike, dlog, or dlogm: and a table. */
  Profile?: string;
};
export type Clip = {
  Id: string;
  AssetId: string;
  Track: number;
  Start: number;
  Offset: number;
  Duration: number;
  Volume: number;
  FadeIn: number;
  FadeOut: number;
  X: number;
  Y: number;
  Scale: number;
  Text: string;
  Color: string;
  FontSize: number;
  /** Animations by name. Empty means none. */
  Enter?: string;
  Exit?: string;
  Drift?: string;
  /** Only the picture or only the sound of its source. Empty means both. */
  Part?: '' | 'video' | 'audio';
  /** Clips with the same link move and change together. */
  Link?: string;
};
export type Project = {
  Id: string;
  Name: string;
  Width: number;
  Height: number;
  Assets: Asset[];
  Clips: Clip[];
  In: number;
  Out: number;
};
