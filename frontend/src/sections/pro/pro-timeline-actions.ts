// The timeline's own actions for the View menu, the search and the shortcuts. They never change
// the edit.
import { defineActions } from './pro-actions';
import { flip, sendMove, allHeights, stepHeight } from './pro-timeline-view';

const menu = ['View', 'Timeline'];

defineActions([
  {
    id: 'app.timeline.videoThumbnails',
    label: 'Show Video Thumbnails',
    menu,
    run: () => flip('thumbnails'),
  },
  {
    id: 'app.timeline.audioWaveforms',
    label: 'Show Audio Waveforms',
    menu,
    run: () => flip('waveforms'),
  },
  {
    id: 'app.timeline.videoNames',
    label: 'Show Video Names',
    menu,
    run: () => flip('videoNames'),
  },
  {
    id: 'app.timeline.audioNames',
    label: 'Show Audio Names',
    menu,
    run: () => flip('audioNames'),
  },
  {
    id: 'app.timeline.boostQuietWaveforms',
    label: 'Boost Quiet Audio Waveforms',
    menu,
    run: () => flip('boostQuiet'),
  },
  {
    id: 'app.timeline.dynamicWaveforms',
    label: 'Dynamic Audio Waveforms',
    menu,
    run: () => flip('dynamic'),
  },
  {
    id: 'app.timeline.expandTracks',
    label: 'Expand All Tracks',
    menu,
    key: 'Shift+=',
    run: () => allHeights(true),
  },
  {
    id: 'app.timeline.minimiseTracks',
    label: 'Minimise All Tracks',
    menu,
    key: 'Shift+-',
    run: () => allHeights(false),
  },
  {
    id: 'app.timeline.tallerVideo',
    label: 'Make Video Tracks Taller',
    menu,
    key: 'Cmd+=',
    run: () => stepHeight('video', 1),
  },
  {
    id: 'app.timeline.shorterVideo',
    label: 'Make Video Tracks Shorter',
    menu,
    key: 'Cmd+-',
    run: () => stepHeight('video', -1),
  },
  {
    id: 'app.timeline.tallerAudio',
    label: 'Make Audio Tracks Taller',
    menu,
    key: 'Alt+=',
    run: () => stepHeight('audio', 1),
  },
  {
    id: 'app.timeline.shorterAudio',
    label: 'Make Audio Tracks Shorter',
    menu,
    key: 'Alt+-',
    run: () => stepHeight('audio', -1),
  },
  {
    id: 'app.timeline.nextScreen',
    label: 'Show Next Screen of the Timeline',
    menu,
    key: 'PageDown',
    panel: 'Timeline',
    run: () => sendMove('nextScreen'),
  },
  {
    id: 'app.timeline.previousScreen',
    label: 'Show Previous Screen of the Timeline',
    menu,
    key: 'PageUp',
    panel: 'Timeline',
    run: () => sendMove('previousScreen'),
  },
  {
    id: 'app.timeline.zoomIn',
    label: 'Zoom Timeline In',
    menu,
    key: '=',
    run: () => sendMove('zoomIn'),
  },
  {
    id: 'app.timeline.zoomOut',
    label: 'Zoom Timeline Out',
    menu,
    key: '-',
    run: () => sendMove('zoomOut'),
  },
  {
    id: 'app.timeline.zoomToFit',
    label: 'Fit Sequence in Timeline',
    menu,
    key: '\\',
    run: () => sendMove('fit'),
  },
]);
