export type Asset = {
  Id: string;
  Name: string;
  Duration: number;
  Width: number;
  Height: number;
  HasAudio: boolean;
  Peaks: number[];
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
