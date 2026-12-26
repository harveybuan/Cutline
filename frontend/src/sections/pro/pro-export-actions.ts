// Export without going through the window first, and the way to its queue.
import { defineActions } from './pro-actions';
import { quickExport } from './pro-export-run';

/** The app's top bar opens the export window when it hears this. */
export const OPEN_EXPORT = 'cutline-export';
let queueWanted = false;
/** Whether the window was asked for to look at the queue. Asking once clears it. */
export function takeQueueWish() {
  const wanted = queueWanted;
  queueWanted = false;
  return wanted;
}
function openQueue() {
  queueWanted = true;
  window.dispatchEvent(new CustomEvent(OPEN_EXPORT, { detail: 'queue' }));
}

defineActions([
  {
    id: 'app.export.quick',
    label: 'Quick export…',
    menu: ['File'],
    run: () => quickExport(),
  },
  {
    id: 'app.export.queue',
    label: 'Export queue…',
    menu: ['File'],
    run: openQueue,
  },
]);
