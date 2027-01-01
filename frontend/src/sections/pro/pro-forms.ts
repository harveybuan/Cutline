// Hand-made forms for the common commands: order, plain labels, starting values and file kinds.
import type { BinItem, Sequence } from './engine-types';
import type { Field, Values } from './pro-commands';

import { filesOf } from './pro-tree';
import { formFields } from './pro-commands';

type Choice = [string, string];
/** name, label, starting value, choices. */
type Line = [string, string, string?, Choice[]?];
const named = (values: string): Choice[] =>
  values.split(' ').map((v) => [v, v.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase()]);
const SPACES: Choice[] = [
  ['rec709', 'Standard (Rec. 709)'],
  ['rec2100-pq', 'HDR, PQ'],
  ['rec2100-hlg', 'HDR, HLG'],
];
const PROXIES: Choice[] = [
  ['prores_proxy_quarter', 'ProRes Proxy, quarter size'],
  ['prores_proxy_half', 'ProRes Proxy, half size'],
  ['prores_lt_half', 'ProRes LT, half size'],
  ['h264_quarter', 'H.264, quarter size'],
  ['h264_half', 'H.264, half size'],
];
const LANGUAGES: Choice[] = [
  ['en', 'English'],
  ['auto', 'Work it out'],
];
const ATTRIBUTES: Line[] = [
  ['motion', 'Motion'],
  ['opacity', 'Opacity'],
  ['timeRemapping', 'Speed changes over time'],
  ['volume', 'Volume'],
  ['channelVolume', 'Channel volume'],
  ['panner', 'Panning'],
  ['effects', 'Effects'],
];
const MARKER: Line[] = [
  ['name', 'Name'],
  ['comment', 'Comment'],
  ['color', 'Colour'],
];
const INTERCHANGE: Line[] = [
  ['path', 'Save as'],
  ['audio', 'Sound'],
  ['audioFormat', 'Sound file type'],
  ['sampleRate', 'Sound samples per second'],
  ['bitDepth', 'Bits per sample'],
  ['trimAudio', 'Keep only the parts that are used'],
  ['handles', 'Spare frames at each end'],
  ['renderAudioEffects', 'Apply sound effects to the files'],
  ['breakoutToMono', 'Split into mono files'],
];
const TRANSCRIBE: Line[] = [
  ['language', 'Language', undefined, LANGUAGES],
  ['diarize', 'Tell speakers apart'],
  ['maxSpeakers', 'Most speakers'],
];
const HAND: Record<string, Line[]> = {
  'clip.speedDuration': [
    ['speed', 'Speed, percent'],
    ['reverse', 'Reverse'],
    ['ripple', 'Move later clips'],
    ['maintainPitch', 'Keep the pitch of the sound'],
    ['interpolation', 'Frames in between'],
  ],
  'clip.audioGain': [
    ['mode', 'Change', 'set'],
    ['db', 'Decibels', '0'],
  ],
  'file.newSequence': [
    ['name', 'Name', 'Sequence'],
    ['width', 'Width'],
    ['height', 'Height'],
    ['fps', 'Frames per second'],
    ['sampleRate', 'Sound samples per second'],
    ['video', 'Picture tracks'],
    ['audio', 'Sound tracks'],
    ['mix', 'Sound mix'],
  ],
  'sequence.settings': [
    ['name', 'Name'],
    ['width', 'Width'],
    ['height', 'Height'],
    ['fps', 'Frames per second'],
    ['sampleRate', 'Sound samples per second'],
    ['mix', 'Sound mix'],
    ['scaleMotion', 'Scale motion with the frame'],
  ],
  'sequence.addTracks': [
    ['video', 'Picture tracks to add'],
    ['audio', 'Sound tracks to add'],
    ['submix', 'Submix tracks to add'],
    ['audioType', 'Sound track type'],
  ],
  'file.newOfflineFile': [
    ['name', 'Name'],
    ['fileName', 'File name it stands for'],
    ['tapeName', 'Tape name'],
    ['video', 'Has picture'],
    ['audio', 'Has sound'],
    ['width', 'Width'],
    ['height', 'Height'],
    ['fps', 'Frames per second'],
    ['channels', 'Sound channels'],
    ['seconds', 'Length in seconds'],
    ['description', 'Description'],
  ],
  'file.newBarsAndTone': [['seconds', 'Length in seconds']],
  'file.newBlackVideo': [['seconds', 'Length in seconds', '5']],
  'project.matteColor': [
    ['item', 'Colour matte'],
    ['color', 'Colour', '#000000'],
  ],
  'file.exportMedia': [
    ['path', 'Save as'],
    ['preset', 'Preset'],
    [
      'range',
      'What to export',
      'entire',
      [
        ['entire', 'Everything'],
        ['inOut', 'In to Out'],
      ],
    ],
    ['burnCaptions', 'Draw the captions into the picture'],
  ],
  'file.exportAaf': [...INTERCHANGE, ['mixdownVideo', 'Include one mixed-down picture file']],
  'file.exportOmf': [['title', 'Title'], ...INTERCHANGE],
  'file.saveAsTemplate': [['name', 'Name of the template']],
  'file.import': [['paths', 'Files']],
  'edit.pasteAttributes': [
    ...ATTRIBUTES,
    ['label', 'Label colour'],
    ['markers', 'Markers'],
    ['scaleTimes', 'Stretch keyframes to the clip length'],
  ],
  'edit.removeAttributes': [...ATTRIBUTES, ['markers', 'Markers']],
  'edit.find': [
    ['text', 'Find'],
    ['scope', 'Look in', 'project', named('project timeline markers')],
    ['operator', 'Match', 'contains', named('contains matches beginsWith endsWith doesNotContain')],
    ['caseSensitive', 'Match capital letters'],
  ],
  'clip.rename': [['name', 'New name']],
  'clip.makeSubclip': [
    ['name', 'Name'],
    ['restrictTrims', 'Keep trims inside the subclip'],
  ],
  'clip.editSubclip': [
    ['start', 'Start, seconds'],
    ['end', 'End, seconds'],
    ['restrictTrims', 'Keep trims inside the subclip'],
    ['convertToMaster', 'Turn into a full clip'],
  ],
  'clip.editOffline': [
    ['mediaName', 'File name it stands for'],
    ['tapeName', 'Tape name'],
    ['description', 'Description'],
    ['scene', 'Scene'],
    ['shot', 'Shot'],
    ['logNote', 'Log note'],
  ],
  'clip.audioChannels': [['format', 'Channels']],
  'clip.interpretFootage': [
    [
      'colorSpace',
      'Colour space of the file',
      undefined,
      [
        ['auto', 'Read it from the file'],
        ['rec709', 'Standard (Rec. 709)'],
        ['dlog-dgamut', 'DJI D-Log'],
      ],
    ],
  ],
  'clip.modifyTimecode': [
    ['timecode', 'Start timecode, HH:MM:SS:FF'],
    ['tapeName', 'Tape name'],
    ['reset', 'Go back to the timecode of the file'],
  ],
  'clip.fieldOptions': [
    ['reverseFieldDominance', 'Swap the field order'],
    ['processing', 'Processing'],
  ],
  'clip.remix.properties': [
    ['seconds', 'Target length in seconds'],
    ['segments', 'Longer or shorter pieces, 0 to 100'],
    ['variations', 'Variation, 0 to 100'],
  ],
  'clip.mergeClips': [
    ['name', 'Name'],
    ['method', 'Line up by', 'audio'],
    ['marker', 'Marker name'],
    ['offset', 'Offset in frames'],
    ['removeVideoAudio', 'Drop the camera sound'],
  ],
  'clip.automateToSequence': [
    ['ordering', 'Order', 'selection'],
    ['placement', 'Where', 'sequentially'],
    ['method', 'How', 'insert'],
    ['overlapFrames', 'Overlap in frames'],
    ['videoTransition', 'Add picture transitions'],
    ['audioTransition', 'Add sound transitions'],
    ['ignoreAudio', 'Leave the sound out'],
    ['ignoreVideo', 'Leave the picture out'],
  ],
  'sequence.normalizeMixTrack': [['db', 'Loudest peak in decibels', '0']],
  'sequence.transcribe': TRANSCRIBE,
  'transcript.generate': [...TRANSCRIBE, ['inOut', 'Only from In to Out']],
  'sequence.simplify': [
    ['name', 'Name of the copy'],
    ['removeDisabled', 'Remove disabled clips'],
    ['removeEmptyTracks', 'Remove empty tracks'],
    ['closeGaps', 'Close gaps'],
    ['moveClipsDown', 'Move clips to lower tracks'],
    ['removeVideoEffects', 'Remove picture effects'],
    ['removeAudioEffects', 'Remove sound effects'],
    ['removeText', 'Remove titles'],
    [
      'keep',
      'Keep',
      'both',
      [
        ['both', 'Picture and sound'],
        ['video', 'Picture'],
        ['audio', 'Sound'],
      ],
    ],
  ],
  'sequence.deleteTracks': [
    ['video', 'Picture tracks'],
    ['audio', 'Sound tracks'],
    ['captions', 'Caption tracks'],
  ],
  'sequence.colorSettings': [
    ['workingSpace', 'Colour space', undefined, SPACES],
    ['wideGamut', 'Wide gamut'],
    ['autoToneMap', 'Tone map HDR files'],
  ],
  'multicam.editCameras': [['audio', 'Sound from']],
  'graphics.newFromFile': [['path', 'Picture or video file']],
  'graphics.template.export': [
    ['name', 'Name of the template'],
    ['category', 'Folder', 'My Templates'],
    ['description', 'Description'],
  ],
  'file.replaceFonts': [
    ['from', 'Font to replace'],
    ['to', 'New font'],
  ],
  'media.replaceFootage': [
    ['item', 'File to replace'],
    ['path', 'New file'],
  ],
  'media.attachProxies': [
    ['item', 'File'],
    ['path', 'Proxy file'],
  ],
  'media.reconnectFullRes': [
    ['item', 'File'],
    ['path', 'Full size file'],
  ],
  'media.createProxies': [
    ['preset', 'Proxy type', 'prores_proxy_half', PROXIES],
    ['attach', 'Use them for these files'],
  ],
  'markers.addChapter': MARKER,
  'markers.addFlashCue': MARKER,
  'captions.export': [
    ['path', 'Save as'],
    ['format', 'File format'],
  ],
  'transcript.export': [
    ['path', 'Save as'],
    ['timecodes', 'Include times'],
    ['speakers', 'Include speaker names'],
  ],
  'transcript.createCaptions': [
    ['maxChars', 'Most letters in a line'],
    ['lines', 'Lines at a time'],
    ['minSeconds', 'Shortest caption in seconds'],
    ['maxSeconds', 'Longest caption in seconds'],
    ['gapFrames', 'Frames between captions'],
  ],
  'markers.edit': [
    ['marker', 'Marker'],
    ['name', 'Name'],
    ['comment', 'Comment'],
    ['durationFrames', 'Length in frames'],
    ['color', 'Colour'],
    ['kind', 'Kind'],
  ],
  'file.newColorMatte': [
    ['color', 'Colour', '#000000'],
    ['seconds', 'Length in seconds'],
  ],
  'file.newAdjustmentLayer': [['seconds', 'Length in seconds']],
  'clip.sceneEditDetection': [
    ['sensitivity', 'Sensitivity, 0 to 100'],
    ['minShotFrames', 'Shortest shot in frames'],
    ['applyCuts', 'Cut the clip at each scene'],
    ['createSubclips', 'Make subclips'],
    ['generateMarkers', 'Add markers'],
  ],
  'clip.nest': [['name', 'Name of the nested sequence']],
  'clip.frameHoldOptions': [
    ['enabled', 'Hold a frame'],
    ['holdOn', 'Hold the frame at'],
    ['holdFilters', 'Hold effects too'],
  ],
  'clip.createMulticam': [
    ['name', 'Name'],
    ['method', 'Line up by', 'audio'],
    ['audio', 'Sound from', 'camera1'],
    ['cameraNames', 'Camera names', 'clip'],
    ['processedBin', 'Move the clips into a bin'],
  ],
  'clip.synchronize': [
    ['method', 'Line up by', 'audio'],
    ['track', 'Reference track'],
    ['marker', 'Marker name'],
    ['offset', 'Offset in frames'],
  ],
};

export const SIZES: [string, number, number][] = [
  ['16:9 1080p', 1920, 1080],
  ['9:16 vertical', 1080, 1920],
  ['1:1 square', 1080, 1080],
  ['4:5 portrait', 1080, 1350],
  ['4K 16:9', 3840, 2160],
];
export const sized = (id: string) => id === 'file.newSequence' || id === 'sequence.settings';

/** The fields of a command's form, in the order and words people expect. */
export function formOf(command: { id: string; params: string }): Field[] {
  const fields = formFields(command);
  const lines = HAND[command.id];
  if (!lines) return fields;
  return lines.flatMap(([name, label, start, choices]) => {
    const field =
      fields.find((f) => f.name === name) ??
      (name === 'marker' ? ({ name, kind: 'id', required: true } as Field) : undefined);
    if (!field) return [];
    const offered: Partial<Field> = choices
      ? { kind: 'choice', choices: choices.map((c) => c[0]) }
      : {};
    return [{ ...field, ...offered, label, default: start ?? field.default }];
  });
}

export type Context = {
  sequence?: Sequence;
  files?: BinItem[];
  fonts?: string[];
  presets?: string[];
};
const pairs = (names: string[]): Choice[] => names.map((n) => [n, n]);

/** Choices that depend on the project, or plain names for fixed ones. */
export function choicesFor(id: string, name: string, context: Context): Choice[] | undefined {
  const hand = HAND[id]?.find((l) => l[0] === name)?.[3];
  if (hand) return hand;
  const { sequence, files, fonts, presets } = context;
  if (name === 'item' && files) return filesOf(files).map((f): Choice => [String(f.item), f.name]);
  if (id === 'sequence.deleteTracks') {
    const tracks = name === 'video' ? sequence?.video : name === 'audio' ? sequence?.audio : [];
    return [
      ['', 'Keep all'],
      ['empty', 'All empty tracks'],
      ...(tracks ?? []).map((t): Choice => [String(t.id), t.name]),
    ];
  }
  if (id === 'file.replaceFonts') return pairs(fonts ?? []);
  if (id === 'file.exportMedia' && name === 'preset') return pairs(presets ?? []);
  if (id === 'sequence.settings' || id === 'file.newSequence') return undefined;
  if (id === 'file.projectSettings.general' && name === 'renderer')
    return [
      ['', 'Default'],
      ['gpu', 'Graphics chip'],
      ['software', 'Processor'],
    ];
  return undefined;
}

export function startValues(id: string, fields: Field[], sequence?: Sequence): Values {
  const values: Values = {};
  for (const field of fields)
    if (field.default !== undefined)
      values[field.name] = field.kind === 'bool' ? field.default === 'true' : field.default;
  if (id === 'sequence.settings' && sequence) {
    const { width, height, frame_rate: rate, sample_rate: sample } = sequence.settings;
    Object.assign(values, {
      name: sequence.name,
      width: String(width),
      height: String(height),
      fps: String(+(rate.num / rate.den).toFixed(3)),
      sampleRate: String(sample),
    });
  }
  // What is selected says which file or name is meant.
  const clip = [...(sequence?.video ?? []), ...(sequence?.audio ?? [])]
    .flatMap((t) => t.items)
    .find((s) => sequence!.selection.includes(s.clip));
  if (clip && fields.some((f) => f.name === 'item')) values.item = String(clip.item);
  if (clip && id === 'clip.rename') values.name = clip.name;
  return values;
}

const MEDIA =
  'mp4 mov m4v mkv webm avi mxf mp3 wav aac m4a flac aif aiff ogg png jpg jpeg tif tiff bmp gif webp';
const EXTENSIONS: [RegExp, string][] = [
  [/^captions\./, 'srt vtt scc mcc stl ttml dfxp xml'],
  [/importAaf|exportAaf/, 'aaf'],
  [/exportEdl/, 'edl'],
  [/exportOmf/, 'omf'],
  [/exportOtio/, 'otio'],
  [/exportAle/, 'ale'],
  [/exportFcp7Xml/, 'xml'],
  [/exportFcpxml/, 'fcpxml'],
  [/exportInterchange/, 'xml edl fcpxml otio aaf omf'],
  [/exportSelectionProject/, 'fcproj'],
  [/exportCsv/, 'csv'],
  [/exportFrame/, 'png jpg tiff bmp'],
  [/transcript\.export/, 'txt docx hwpx'],
  [/graphics\.template/, 'fcgt'],
  [/shortcuts|labels/, 'json'],
  [/presets/, 'json epr'],
  [/lut|lumetri/, 'cube 3dl'],
  [/export/, 'mp4 mov mxf wav mp3 png jpg gif'],
];
export const extensionsFor = (id: string) =>
  (EXTENSIONS.find(([test]) => test.test(id))?.[1] ?? MEDIA).split(' ');
export const mediaExtensions = MEDIA.split(' ');
/** Commands whose path names a file to be written. */
export const writes = (id: string) =>
  /export(?!\.presets\.import)|save/i.test(id) && !/import/i.test(id);
