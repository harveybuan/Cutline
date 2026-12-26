// Which of the engine's preferences Cutline offers, in plain words. Only ones that change
// something in Cutline are listed.

/** Preference, name, help. */
export type Line = [string, string, string?];
export type Section = { title: string; help?: string; lines: Line[]; more?: string };

export const SECTIONS: Section[] = [
  { title: 'Appearance', lines: [] },
  {
    title: 'Timeline',
    lines: [
      ['timeline.videoTransitionDuration', 'Picture transition length'],
      ['timeline.audioTransitionDuration', 'Sound transition length'],
      ['timeline.stillImageDuration', 'Still picture length', 'For pictures added from now on.'],
      [
        'timeline.selectionFollowsPlayhead',
        'Select the clip under the playhead',
        'The selection moves with the playhead.',
      ],
      ['timeline.autoScroll', 'While playing, the timeline'],
      ['timeline.mouseScrolling', 'The mouse wheel scrolls'],
      [
        'timeline.snapPlayhead',
        'Let the playhead catch at cuts and marks',
        'While snapping is on.',
      ],
      ['timeline.returnToBeginning', 'Play from the start again when the end was reached'],
      [
        'timeline.clipMismatchWarning',
        'Ask when a clip and an empty sequence differ in size or speed',
      ],
      [
        'timeline.rippleDeleteClipUnderPlayhead',
        'Ripple delete also takes the clip under the playhead',
      ],
      ['timeline.playAfterRendering', 'Play when previews are rendered'],
      [
        'timeline.dropImportToTimeline',
        'Place files from the Finder where they are dropped on the timeline',
        'Otherwise they only go to Media.',
      ],
      ['timeline.restoreOpenSequences', 'Open the same sequences again with a project'],
    ],
  },
  {
    title: 'Trim',
    lines: [
      ['trim.largeTrimOffset', 'Big trim step', 'Frames moved by the large trim buttons.'],
      [
        'trim.playheadDeterminesLoop',
        'Loop the trim view around the playhead',
        'Otherwise it loops around the edit point.',
      ],
      [
        'trim.selectionToolRollRipple',
        'The selection tool also rolls and ripples',
        'Close to a cut it moves both sides, a little further one side with everything after it.',
      ],
    ],
  },
  {
    title: 'Playback',
    lines: [
      ['playback.prerollSeconds', 'Run-up', 'Played before the point when playing around it.'],
      ['playback.postrollSeconds', 'Run-on', 'Played after the point.'],
      ['playback.stepManyFrames', 'Big step', 'Frames moved by the big step keys.'],
      [
        'playback.startWaitSeconds',
        'Wait for the first picture',
        'At most this long, so that sound and picture begin together.',
      ],
      [
        'playback.draftDecode',
        'Read video faster while playing at half size or less',
        'Some moving pictures are a little rougher. Standing pictures and exports are not affected.',
      ],
    ],
  },
  {
    title: 'Sound card',
    help: 'For hearing the edit. Exports are not affected.',
    lines: [
      ['audioHardware.defaultOutput', 'Play through'],
      ['audioHardware.defaultInput', 'Record from', 'Unless voice recording names a microphone.'],
      [
        'audioHardware.bufferSize',
        'Samples at a time',
        'More of them if the sound crackles. Fewer react faster.',
      ],
      ['audioHardware.forceDocumentRate', 'Run the sound card at the rate of the sequence'],
      ['audioHardware.mapLeft', 'Output for the left side', 'Counted from 0.'],
      ['audioHardware.mapRight', 'Output for the right side', 'Counted from 0.'],
    ],
  },
  {
    title: 'Sound',
    lines: [
      ['audio.maintainPitchShuttling', 'Keep the pitch when playing faster or slower'],
      ['audio.mixdownType', 'Hear a 5.1 mix on two speakers as'],
      ['audio.scrubAudio', 'Hear sound while dragging the playhead'],
      ['audio.largeVolumeAdjustment', 'Big volume step'],
      ['audio.automatchTime', 'Return time after touching a fader'],
      [
        'audio.linearKeyframeThinning',
        'Keep fewer points in recorded moves',
        'Removes points that lie on a straight line.',
      ],
      ['audio.minimumTimeIntervalThinning', 'Leave a minimum gap between recorded points'],
      ['audio.minimumTimeMs', 'Smallest gap'],
    ],
  },
  {
    title: 'Speech to text',
    help: 'Recognition runs on this Mac.',
    lines: [
      ['mediaAnalysis.whisperModel', 'Speech model', 'Larger models are slower and more accurate.'],
      ['mediaAnalysis.languageAutoDetect', 'Work out the language by itself'],
      ['mediaAnalysis.defaultLanguage', 'Language'],
      ['mediaAnalysis.speakerLabeling', 'Name the speakers'],
      [
        'mediaAnalysis.autoTranscribe',
        'Transcribe by itself',
        'Only with a model that is on this Mac already.',
      ],
      ['mediaAnalysis.autoTranscribeScope', 'Which files'],
      ['mediaAnalysis.cacheResults', 'Keep results'],
    ],
  },
  {
    title: 'Colour',
    help: 'Colour is managed by each sequence, so it looks the same on every Mac. Its colour space is in the settings of the sequence.',
    lines: [],
  },
  {
    title: 'Label colours',
    help: 'Colours that files and clips get when they are added.',
    lines: [
      ['labels.defaults.movie', 'Video with sound'],
      ['labels.defaults.video', 'Video only'],
      ['labels.defaults.audio', 'Sound only'],
      ['labels.defaults.still', 'Still pictures'],
      ['labels.defaults.sequence', 'Sequences'],
    ],
  },
  {
    title: 'Media',
    lines: [
      ['media.enableProxies', 'Play proxies', 'Smaller copies of large files, made on request.'],
      ['media.defaultMediaScaling', 'Files of another size than the sequence'],
      ['media.findMedia', 'Look for files'],
      ['media.indeterminateTimebase', 'Speed of pictures in a row'],
      [
        'media.refreshGrowingFiles',
        'Follow files that are still being recorded',
        'Their new part appears by itself.',
      ],
      ['media.growingRefreshSeconds', 'Look every'],
      [
        'playback.hardwareDecoding',
        'Use the graphics chip to read video',
        'Turn it off if a file looks damaged.',
      ],
      ['general.defaultOutputFolder', 'Folder for exported frames', 'Empty: beside the project.'],
    ],
  },
  {
    title: 'Titles',
    lines: [
      ['graphics.defaultFont', 'Font of new titles and captions'],
      ['graphics.ligatures', 'Join letters where the font can'],
      ['graphics.smartQuotes', 'Turn typed quotes into curly ones'],
    ],
  },
  {
    title: 'Media cache',
    help: 'Files made to draw sound waves and previews faster. They can be made again.',
    lines: [
      ['mediaCache.location', 'Folder', 'Empty: with the data of Cutline.'],
      ['mediaCache.management', 'Clean up by itself'],
      ['mediaCache.olderThanDays', 'Age limit'],
      ['mediaCache.maxSizeGb', 'Size limit'],
    ],
  },
  {
    title: 'Memory',
    help: 'Pictures that were drawn once are kept, so going back to a moment shows it at once.',
    lines: [
      ['memory.frameCacheMb', 'Room for drawn pictures', 'More of it helps with long edits.'],
    ],
  },
  {
    title: 'Plug-ins',
    help: 'No plug-ins are installed. The engine has all of its effects built in and cannot load others yet.',
    lines: [],
  },
  {
    title: 'Auto save',
    help: 'The full edit is saved after every change. These keep older versions as well.',
    lines: [
      ['autoSave.enabled', 'Keep older versions'],
      ['autoSave.intervalMinutes', 'Make one every'],
      ['autoSave.maxVersions', 'Versions to keep'],
      ['autoSave.recoveryJournal', 'Recover unsaved work after a crash'],
      ['autoSave.recoveryIntervalSeconds', 'Write unsaved work down every'],
    ],
  },
];
