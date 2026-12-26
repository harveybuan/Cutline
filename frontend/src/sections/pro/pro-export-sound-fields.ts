// The settings of the sound, the captions, the overlays and the file's details.
import type { Ctx, Field, Choice } from './pro-export-context';

import {
  read,
  video,
  picks,
  named,
  codec,
  soundOn,
  hasSound,
  container,
  AUDIO_ONLY,
} from './pro-export-context';

const PLACES: Choice[] = [
  ['topLeft', 'Top left'],
  ['topCenter', 'Top centre'],
  ['topRight', 'Top right'],
  ['centerLeft', 'Middle left'],
  ['center', 'Centre'],
  ['centerRight', 'Middle right'],
  ['bottomLeft', 'Bottom left'],
  ['bottomCenter', 'Bottom centre'],
  ['bottomRight', 'Bottom right'],
];

/** Movie files that hold a title and the like. */
const tagged = (c: Ctx) =>
  ['h264', 'hevc', 'av1', 'prores', 'dnxhr', 'apv', 'mjpeg', 'uncompressed', 'aac'].includes(
    c.format
  ) && container(c) !== 'mkv';
const overlay = (path: string, label: string, text?: string): Field[] => {
  const on = (c: Ctx) => video(c) && read(c.settings, `${path}.enabled`) === true;
  const parts: (Field | false)[] = [
    { path: `${path}.enabled`, group: 'effects', label, kind: 'switch', show: video },
    text !== undefined && {
      path: `${path}.text`,
      group: 'effects',
      label: text,
      kind: 'text',
      show: on,
    },
    path === 'effects.image_overlay' && {
      path: `${path}.path`,
      group: 'effects',
      label: 'Picture file',
      kind: 'image',
      show: on,
    },
    {
      path: `${path}.placement`,
      group: 'effects',
      label: `${label}: place`,
      kind: 'choice',
      choices: picks(...PLACES),
      show: on,
    },
    {
      path: `${path}.size_percent`,
      group: 'effects',
      label: `${label}: size, %`,
      kind: 'number',
      number: { min: 1, max: 100 },
      show: on,
    },
    {
      path: `${path}.opacity`,
      group: 'effects',
      label: `${label}: opacity, %`,
      kind: 'number',
      number: { min: 0, max: 100 },
      show: on,
    },
  ];
  return parts.filter((f): f is Field => !!f);
};

const tag = (name: string, label: string): Field => ({
  path: `metadata.${name}`,
  group: 'details',
  label,
  kind: 'text',
  show: tagged,
});

export const OTHER_FIELDS: Field[] = [
  {
    path: 'includeAudio',
    group: 'sound',
    label: 'Include sound',
    kind: 'switch',
    show: (c) => hasSound(c) && !AUDIO_ONLY.includes(c.format),
  },
  {
    path: 'audio.codec',
    group: 'sound',
    label: 'Sound codec',
    help: 'AAC is small; PCM and FLAC lose nothing',
    kind: 'choice',
    choices: (c) => {
      const all: Choice[] = [
        ['auto', 'Automatic'],
        ['aac', 'AAC'],
        ['pcm', 'PCM (uncompressed)'],
        ['flac', 'FLAC (lossless)'],
      ];
      return container(c) === 'mp4' ? all.filter(([v]) => v !== 'pcm') : all;
    },
    show: (c) => soundOn(c) && !AUDIO_ONLY.includes(c.format) && !c.format.startsWith('mxf'),
  },
  {
    path: 'audio.bitrate_kbps',
    group: 'sound',
    label: 'Sound data rate',
    kind: 'choice',
    choices: () => named([96, 128, 160, 192, 256, 320], (v) => `${v} kilobits a second`),
    show: (c) => soundOn(c) && ['aac', 'mp3'].includes(codec(c)),
  },
  {
    path: 'audio.sample_rate',
    group: 'sound',
    label: 'Sample rate',
    help: 'Sound readings each second',
    kind: 'choice',
    choices: (c) => [
      [null, 'Same as the sequence'],
      ...named(c.format === 'mp3' ? [44100, 48000] : [44100, 48000, 96000], (v) => `${v} Hz`),
    ],
    show: soundOn,
  },
  {
    path: 'audio.channels',
    group: 'sound',
    label: 'Channels',
    kind: 'choice',
    choices: (c) => {
      const all: Choice[] = [
        [1, 'Mono'],
        [2, 'Stereo'],
        [6, '5.1 surround'],
      ];
      return codec(c) === 'mp3' ? all.slice(0, 2) : all;
    },
    show: soundOn,
  },
  {
    path: 'audio.bits',
    group: 'sound',
    label: 'Bit depth',
    help: 'Steps of loudness; 16 is CD quality',
    kind: 'choice',
    choices: () => named([16, 24, 32], (v) => `${v} bit`),
    show: (c) => soundOn(c) && ['pcm', 'flac'].includes(codec(c)),
  },
  {
    path: 'audio.float',
    group: 'sound',
    label: 'Floating point',
    help: 'Keeps peaks above full level',
    kind: 'switch',
    show: (c) =>
      soundOn(c) &&
      codec(c) === 'pcm' &&
      read(c.settings, 'audio.bits') === 32 &&
      !c.format.startsWith('mxf'),
  },
  {
    path: 'audio.flac_level',
    group: 'sound',
    label: 'FLAC level, 0 to 8',
    help: 'Higher is smaller and slower; the sound is the same',
    kind: 'number',
    number: { min: 0, max: 8, whole: true },
    show: (c) => soundOn(c) && codec(c) === 'flac',
  },
  {
    path: 'effects.loudness.enabled',
    group: 'sound',
    label: 'Set an overall loudness',
    kind: 'switch',
    show: soundOn,
  },
  {
    path: 'effects.loudness.target_lufs',
    group: 'sound',
    label: 'Loudness target, LUFS',
    help: '-14 suits video sites, -23 television',
    kind: 'number',
    number: { min: -36, max: -5 },
    show: (c) => soundOn(c) && read(c.settings, 'effects.loudness.enabled') === true,
  },
  {
    path: 'effects.loudness.true_peak_dbtp',
    group: 'sound',
    label: 'Highest peak, dBTP',
    help: 'Peaks are held below this',
    kind: 'number',
    number: { min: -9, max: 0 },
    show: (c) => soundOn(c) && read(c.settings, 'effects.loudness.enabled') === true,
  },
  {
    path: 'burnCaptions',
    group: 'captions',
    label: 'Burn captions into the picture',
    kind: 'switch',
    show: video,
  },
  {
    path: 'captionSidecar',
    group: 'captions',
    label: 'Caption file beside the export',
    kind: 'choice',
    choices: picks([null, 'None'], ['srt', 'SRT'], ['vtt', 'VTT']),
    show: () => true,
  },
  ...overlay('effects.image_overlay', 'Picture overlay'),
  ...overlay('effects.name_overlay', 'Name overlay', 'Text'),
  ...overlay('effects.timecode_overlay', 'Timecode overlay', 'Text before the time'),
  {
    path: 'effects.video_limiter.enabled',
    group: 'effects',
    label: 'Video limiter',
    help: 'Keeps brightness inside broadcast limits',
    kind: 'switch',
    show: video,
  },
  {
    path: 'effects.video_limiter.min_percent',
    group: 'effects',
    label: 'Darkest, %',
    kind: 'number',
    number: { min: 0, max: 100 },
    show: (c) => video(c) && read(c.settings, 'effects.video_limiter.enabled') === true,
  },
  {
    path: 'effects.video_limiter.max_percent',
    group: 'effects',
    label: 'Brightest, %',
    kind: 'number',
    number: { min: 0, max: 100 },
    show: (c) => video(c) && read(c.settings, 'effects.video_limiter.enabled') === true,
  },
  tag('title', 'Title'),
  tag('creator', 'Creator'),
  tag('description', 'Description'),
  tag('copyright', 'Copyright'),
  tag('comment', 'Comment'),
  {
    path: 'timecodeTrack',
    group: 'details',
    label: 'Write a timecode track',
    help: 'The sequence time inside the movie, for editors',
    kind: 'switch',
    show: (c) => ['h264', 'hevc', 'prores', 'dnxhr'].includes(c.format) && container(c) !== 'mkv',
  },
];
