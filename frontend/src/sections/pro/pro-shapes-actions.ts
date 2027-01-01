// What a clip can be turned into, for the menus, the search and the shortcuts window.
import { defineActions } from './pro-actions';

export type Wanted = 'shapes' | 'film' | 'larger' | 'back';
export const WANTED = 'cutline-clip-into';
/** Opens the window for it, or does it at once when there is nothing to ask. */
export const turnInto = (wanted: Wanted) =>
  window.dispatchEvent(new CustomEvent(WANTED, { detail: wanted }));

const menu = ['Clip'];
defineActions([
  { id: 'app.clip.vectorize', label: 'Make shapes…', menu, run: () => turnInto('shapes') },
  { id: 'app.clip.rasterize', label: 'Rasterize…', menu, run: () => turnInto('film') },
  { id: 'app.clip.upscale', label: 'Upscale…', menu, run: () => turnInto('larger') },
  {
    id: 'app.clip.restoreEditable',
    label: 'Bring back original',
    menu,
    run: () => turnInto('back'),
  },
]);
