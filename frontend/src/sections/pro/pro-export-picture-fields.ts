// The settings of the size and the picture.
import type { Ctx, Field, Choice } from './pro-export-context';

import { MKV, same, video, picks, named, encoder, mp4Video, container } from './pro-export-context';

export const SIZES: Choice[] = [
  [null, 'Same as the sequence'],
  ...named(
    [
      [1920, 1080],
      [3840, 2160],
      [1280, 720],
      [1080, 1920],
      [1080, 1080],
      [1080, 1350],
    ],
    (size) => (size as number[]).join(' × ')
  ),
];
const RATES: Choice[] = [
  [null, 'Same as the sequence'],
  ...(
    [
      [10, 1],
      [12, 1],
      [15, 1],
      [24000, 1001],
      [24, 1],
      [25, 1],
      [30000, 1001],
      [30, 1],
      [50, 1],
      [60000, 1001],
      [60, 1],
      [120000, 1001],
      [120, 1],
    ] as const
  ).map(
    ([num, den]): Choice => [{ num, den }, `${Math.round((num / den) * 1000) / 1000} a second`]
  ),
];
const PIXELS: Choice[] = [
  [null, 'Square (normal)'],
  [[10, 11], 'DV NTSC (0.91)'],
  [[59, 54], 'DV PAL (1.09)'],
  [[4, 3], 'Anamorphic HD (1.33)'],
  [[3, 2], 'DVCPRO HD (1.5)'],
  [[2, 1], 'Anamorphic 2:1'],
];
const rated = (c: Ctx) => ['h264', 'hevc', 'av1'].includes(encoder(c));
const h264 = (c: Ctx) => encoder(c) === 'h264';
const mode = (c: Ctx) => c.settings.bitrateMode as string;
const byBitrate = (c: Ctx) => rated(c) && ['cbr', 'vbr1Pass', 'vbr2Pass'].includes(mode(c));
const alphaCapable = (c: Ctx) =>
  ['png', 'tiff', 'tga', 'exr', 'gif'].includes(c.format) ||
  (c.format === 'prores' &&
    container(c) !== 'mkv' &&
    String(c.settings.proresProfile).startsWith('4444'));
const otherShape = (c: Ctx) => {
  const size = c.settings.frameSize as number[] | null;
  const scale = (c.settings.scale as number) || 1;
  const [width, height] = size ?? [c.sequence.width * scale, c.sequence.height * scale];
  return Math.abs(width / height - c.sequence.width / c.sequence.height) > 0.005;
};

export const PICTURE_FIELDS: Field[] = [
  {
    path: 'frameSize',
    group: 'main',
    label: 'Size',
    kind: 'choice',
    choices: (c) => {
      const now = c.settings.frameSize as number[] | null;
      return SIZES.some(([v]) => same(v, now)) ? SIZES : [...SIZES, [now, now!.join(' × ')]];
    },
    show: video,
  },
  {
    path: 'scaling',
    group: 'main',
    label: 'When the shape differs',
    kind: 'choice',
    choices: picks(
      ['scaleToFit', 'Show everything, with black bars'],
      ['scaleToFill', 'Fill the frame, cutting the edges'],
      ['stretchToFill', 'Stretch to the frame']
    ),
    show: (c) => video(c) && otherShape(c),
  },
  {
    path: 'frameRate',
    group: 'video',
    label: 'Frame rate',
    help: 'Pictures shown each second',
    kind: 'choice',
    choices: (c) => {
      const now = c.settings.frameRate;
      return RATES.some(([v]) => same(v, now))
        ? RATES
        : [...RATES, [now, `${JSON.stringify(now)}`]];
    },
    show: video,
  },
  {
    path: 'multiplexer',
    group: 'video',
    label: 'File type',
    help: 'The wrapper around picture and sound',
    kind: 'choice',
    choices: (c) => {
      const all: Choice[] = [
        ['mp4', 'MP4'],
        ['mov', 'QuickTime (MOV)'],
        ['mkv', 'Matroska (MKV)'],
      ];
      if (c.format === 'av1') return [all[0], all[2]];
      return mp4Video(c.format) ? all : all.slice(1);
    },
    show: (c) => MKV.includes(c.format),
  },
  {
    path: 'mxfVideoCodec',
    group: 'video',
    label: 'Picture codec in MXF',
    kind: 'choice',
    choices: picks(['dnxhr', 'DNxHR'], ['proRes', 'ProRes'], ['h264', 'H.264']),
    show: (c) => c.format.startsWith('mxf'),
  },
  {
    path: 'proresProfile',
    group: 'video',
    label: 'ProRes kind',
    help: 'Higher kinds keep more detail and make larger files; 4444 is 12-bit',
    kind: 'choice',
    choices: picks(
      ['', 'From the preset (422 HQ)'],
      ['proxy', '422 Proxy (smallest, 10-bit)'],
      ['lt', '422 LT (10-bit)'],
      ['standard', '422 (10-bit)'],
      ['hq', '422 HQ (10-bit)'],
      ['4444', '4444 (12-bit, can keep transparency)'],
      ['4444xq', '4444 XQ (best)']
    ),
    show: (c) => encoder(c) === 'prores',
  },
  {
    path: 'dnxProfile',
    group: 'video',
    label: 'DNxHR kind',
    help: 'Higher kinds keep more detail; HQX is 10-bit',
    kind: 'choice',
    choices: picks(
      ['', 'From the preset (HQ)'],
      ['lb', 'LB (smallest, 8-bit)'],
      ['sq', 'SQ (8-bit)'],
      ['hq', 'HQ (8-bit)'],
      ['hqx', 'HQX (10-bit)']
    ),
    show: (c) => encoder(c) === 'dnxhr',
  },
  {
    path: 'apvProfile',
    group: 'video',
    label: 'APV kind',
    help: 'Colour detail and bit depth',
    kind: 'choice',
    choices: () => [
      ['', 'From the preset (422-10)'],
      ...named(
        ['422-10', '422-12', '444-10', '444-12', '4444-10', '4444-12', '400-10'],
        (v) => v as string
      ),
    ],
    show: (c) => c.format === 'apv',
  },
  {
    path: 'uncompressedPixelFormat',
    group: 'video',
    label: 'Pixel layout',
    kind: 'choice',
    choices: picks(['uyvy8', '8-bit 4:2:2'], ['v210', '10-bit 4:2:2'], ['rgb24', 'RGB, 8-bit']),
    show: (c) => c.format === 'uncompressed',
  },
  {
    path: 'exrCompression',
    group: 'video',
    label: 'Compression',
    help: 'All of these keep every detail',
    kind: 'choice',
    choices: picks(
      ['none', 'None'],
      ['rle', 'RLE'],
      ['zips', 'ZIP, line by line'],
      ['zip', 'ZIP, 16 lines']
    ),
    show: (c) => c.format === 'exr',
  },
  {
    path: 'quality',
    group: 'video',
    label: 'Quality, 0 to 100',
    kind: 'number',
    number: { min: 0, max: 100, whole: true },
    show: (c) => c.format === 'mjpeg' || c.format === 'jpg',
  },
  {
    path: 'bitrateMode',
    group: 'video',
    label: 'How quality is set',
    help: 'By data rate, or by a fixed picture quality',
    kind: 'choice',
    choices: (c) => {
      const all: Choice[] = [
        ['vbr1Pass', 'Varying data rate'],
        ['vbr2Pass', 'Varying, two passes (slower, better)'],
        ['cbr', 'Constant data rate'],
        ['crf', 'Constant quality (CRF)'],
        ['cqp', 'Constant quantiser (QP)'],
      ];
      const hardware = c.settings.hardwareEncoding === 'auto';
      const allowed = h264(c)
        ? ['vbr1Pass', 'vbr2Pass', 'cbr', 'crf', ...(hardware ? ['cqp'] : [])]
        : ['vbr1Pass', 'cbr', 'cqp'];
      return all.filter(([v]) => allowed.includes(v as string));
    },
    show: rated,
  },
  {
    path: 'bitrateKbps',
    group: 'video',
    label: 'Data rate, megabits a second',
    help: 'More gives a better picture and a larger file',
    kind: 'number',
    number: { min: 0.1, max: 2000, scale: 1000 },
    show: byBitrate,
  },
  {
    path: 'maxBitrateKbps',
    group: 'video',
    label: 'Highest data rate, megabits a second',
    help: 'For busy moments',
    kind: 'number',
    number: { min: 0.1, max: 3000, scale: 1000 },
    show: (c) => byBitrate(c) && mode(c) !== 'cbr',
  },
  {
    path: 'crf',
    group: 'video',
    label: 'CRF, 0 to 51',
    help: 'Lower is better; 18 looks like the original',
    kind: 'number',
    number: { min: 0, max: 51 },
    show: (c) => rated(c) && mode(c) === 'crf',
  },
  {
    path: 'qp',
    group: 'video',
    label: 'QP, 0 to 51',
    help: 'Lower is better',
    kind: 'number',
    number: { min: 0, max: 51, whole: true },
    show: (c) => rated(c) && mode(c) === 'cqp',
  },
  {
    path: 'h264Profile',
    group: 'video',
    label: 'Profile',
    help: 'Which players can read it; High suits nearly all',
    kind: 'choice',
    choices: picks(
      ['baseline', 'Baseline (old devices)'],
      ['main', 'Main'],
      ['high', 'High (8-bit)'],
      ['high10', 'High 10 (10-bit)']
    ),
    show: h264,
  },
  {
    path: 'h264Level',
    group: 'video',
    label: 'Level',
    help: 'A limit some devices need; leave automatic',
    kind: 'choice',
    choices: () => [
      [null, 'Automatic'],
      ...named([30, 31, 40, 41, 42, 50, 51, 52], (v) => (Number(v) / 10).toFixed(1)),
    ],
    show: h264,
  },
  {
    path: 'h264IntraOnly',
    group: 'video',
    label: 'Every frame complete',
    help: 'Easier to edit later, much larger',
    kind: 'switch',
    show: h264,
  },
  {
    path: 'keyframeDistance',
    group: 'video',
    label: 'Frames between keyframes',
    help: 'Empty means every two seconds',
    kind: 'number',
    number: { min: 1, max: 1000, whole: true },
    show: (c) => rated(c) && !(h264(c) && c.settings.h264IntraOnly === true),
  },
  {
    path: 'hardwareEncoding',
    group: 'video',
    label: 'Video chip',
    help: 'Faster, but not the same on every Mac',
    kind: 'choice',
    choices: picks(['off', 'Do not use it'], ['auto', 'Use it when it can']),
    show: h264,
  },
  {
    path: 'alpha',
    group: 'video',
    label: 'Keep transparency',
    kind: 'switch',
    show: alphaCapable,
  },
  {
    path: 'pixelAspect',
    group: 'video',
    label: 'Pixel shape',
    help: 'Only for old broadcast formats',
    kind: 'choice',
    choices: picks(...PIXELS),
    show: (c) => c.format === 'h264',
  },
  {
    path: 'maxRenderQuality',
    group: 'video',
    label: 'Best resizing (slower)',
    kind: 'switch',
    show: video,
  },
  {
    path: 'sdr',
    group: 'video',
    label: 'Convert HDR to standard colour',
    help: 'Changes nothing for a standard sequence',
    kind: 'switch',
    show: (c) => ['h264', 'hevc', 'prores'].includes(c.format),
  },
];
