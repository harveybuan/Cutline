// Playing and shuttling the edit, as actions so that their keys can be changed. The Source
// monitor keeps its own handling of these keys while it has focus.
import { defineActions } from './pro-actions';
import { shuttled } from './pro-viewer-math';
import { play, read, pause, toggle, speedNow } from './engine';

const shuttle = (direction: -1 | 1) => async () => {
  const { playing } = read();
  const speed = shuttled(playing ? speedNow() : 0, direction);
  if (playing) await pause();
  await play({ speed });
};
const menu = ['Playback'];

defineActions([
  { id: 'app.playback.toggle', label: 'Play or pause', menu, key: 'Space', run: toggle },
  { id: 'app.playback.reverse', label: 'Shuttle backwards', menu, key: 'J', run: shuttle(-1) },
  { id: 'app.playback.stop', label: 'Stop', menu, key: 'K', run: pause },
  { id: 'app.playback.forward', label: 'Shuttle forwards', menu, key: 'L', run: shuttle(1) },
]);
