// What the Script panel adds to the app's own actions. The open panel does the work.
import { notify } from './engine';
import { defineActions } from './pro-actions';

export type ScriptTask =
  | 'playTake'
  | 'recordMarks'
  | 'addMark'
  | 'offscreen'
  | 'lineColour'
  | 'pictureBack'
  | 'pictureForward'
  | 'find';

let panel: ((task: ScriptTask) => void) | undefined;
/** The panel on screen says it is there. */
export function onScriptTask(fn: (task: ScriptTask) => void) {
  panel = fn;
  return () => {
    if (panel === fn) panel = undefined;
  };
}
export function scriptTask(task: ScriptTask) {
  if (panel) panel(task);
  else notify('Open the Script panel to do this', true);
}

// No first keys: Shift+Left and Shift+Right belong to Step Five Frames everywhere else. The Script
// panel reads them itself.
defineActions([
  {
    id: 'app.script.playTake',
    label: 'Script: play the take',
    run: () => scriptTask('playTake'),
  },
  {
    id: 'app.script.recordMarks',
    label: 'Script: record marks while the take plays',
    run: () => scriptTask('recordMarks'),
  },
  {
    id: 'app.script.addMark',
    label: 'Script: mark this line',
    run: () => scriptTask('addMark'),
  },
  {
    id: 'app.script.offscreen',
    label: 'Script: mark or clear offscreen',
    run: () => scriptTask('offscreen'),
  },
  {
    id: 'app.script.lineColour',
    label: 'Script: apply the line colour',
    run: () => scriptTask('lineColour'),
  },
  {
    id: 'app.script.pictureBack',
    label: 'Script: picture one frame back',
    run: () => scriptTask('pictureBack'),
  },
  {
    id: 'app.script.pictureForward',
    label: 'Script: picture one frame forward',
    run: () => scriptTask('pictureForward'),
  },
  {
    id: 'app.script.find',
    label: 'Script: find in the script',
    run: () => scriptTask('find'),
  },
]);
