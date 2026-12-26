// Links, the log and the project file: what opens outside the window.
import { defineActions } from './pro-actions';
import { read, notify } from './engine';
import { call, errorText } from '../studio/studio-api';

export type Link = 'code' | 'issues' | 'releases' | 'licences';
const outside = (command: string, input: Record<string, unknown> = {}) =>
  void call(command, input).catch((e) => notify(errorText(e), true));
/** Opens in the user's own browser. */
export const openLink = (name: Link) => outside('open_link', { name });

/** The project an open edit belongs to. Its file is named after it. */
export const projectOf = (path?: string | null) => /([^/]+)\.fcproj$/.exec(path ?? '')?.[1];

defineActions([
  {
    id: 'app.help.issue',
    label: 'Report a problem…',
    menu: ['Help'],
    run: () => openLink('issues'),
  },
  {
    id: 'app.help.log',
    label: 'Show the log in Finder',
    menu: ['Help'],
    run: () => outside('show_log'),
  },
  {
    id: 'app.file.reveal',
    label: 'Show the file of this edit in Finder',
    menu: ['File'],
    run: () => {
      const project = projectOf(read().state?.path);
      if (project) outside('show_edit', { project });
    },
  },
]);
