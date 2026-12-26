// Moving about the editor's panels: showing, moving and closing them, one of them over the whole
// editor, the next one, and its search box. The editor itself answers the events sent from here.
import { say } from '../../ui/words/say';
import { anywhere } from './pro-pages';
import { PANELS } from './pro-panels';
import { defineActions } from './pro-actions';

const NAMES = ['Library', 'Stage', 'Adjustments', 'Timeline'] as const;
type Name = (typeof NAMES)[number];
const panels = () =>
  NAMES.flatMap((name) => {
    const found = document.querySelector<HTMLElement>(`main > section[data-area="${name}"]`);
    return found ? [found] : [];
  });

/** The panel last clicked or typed in. */
let last: Name = 'Stage';
let wide: HTMLElement | undefined;
if (typeof window !== 'undefined')
  for (const event of ['pointerdown', 'focusin'])
    window.addEventListener(
      event,
      ({ target }) => {
        const found = (target as Element).closest?.('main > section')?.getAttribute('data-area');
        if (NAMES.includes(found as Name)) last = found as Name;
      },
      true
    );
/** A panel came forward without a click, from a menu for example. */
export const nowIn = (name: Name) => {
  last = name;
};
const current = () => panels().find((p) => p.dataset.area === last);

export type PanelDo = 'left' | 'right' | 'side' | 'close' | 'float';
/** Move or close the open panel of the area last used. */
const ask = (what: PanelDo) =>
  window.dispatchEvent(new CustomEvent('cutline-panel-do', { detail: { section: last, what } }));

/** Give a panel all the room, or put it back. The other panels keep running underneath. */
function maximise() {
  // A column that was closed away took its mark with it.
  if (wide?.isConnected) {
    wide.removeAttribute('data-wide');
    wide = undefined;
    return;
  }
  wide = current();
  wide?.setAttribute('data-wide', '');
}
/** The area the pointer is over. */
let under: Name | undefined;
if (typeof window !== 'undefined')
  window.addEventListener('pointerover', ({ target }) => {
    const found = (target as Element).closest?.('main > section')?.getAttribute('data-area');
    under = NAMES.find((name) => name === found);
  });
function step(by: 1 | -1) {
  const all = panels();
  const at = all.findIndex((p) => p === current());
  const next = all[(at + by + all.length) % all.length];
  if (!next) return;
  if (wide) maximise();
  next.tabIndex = -1;
  next.focus();
}

const SEARCHES = [
  'Search',
  'Search effects',
  'Search markers',
  'Search templates',
  'Search script',
  'Search words',
  'Find in captions',
  'Search project files',
];
/** Whether a box is for searching, in the language it is shown in. */
const searches = (box: HTMLInputElement) => {
  const names = [
    box.placeholder,
    box.ariaLabel,
    ...[...(box.labels ?? [])].map((l) => l.textContent),
  ];
  return box.type === 'search' || SEARCHES.some((text) => names.includes(say(text)));
};

defineActions(
  PANELS.map(({ id, label }) => ({
    id: `app.show.${id}` as const,
    label: `Open ${label}`,
    menu: ['View', 'Panels'],
    run: () => window.dispatchEvent(new CustomEvent('cutline-panel', { detail: id })),
  }))
);

defineActions([
  {
    id: 'app.panel.moveLeft',
    label: 'Move this panel left',
    menu: ['View', 'Panels'],
    run: () => ask('left'),
  },
  {
    id: 'app.panel.moveRight',
    label: 'Move this panel right',
    menu: ['View', 'Panels'],
    run: () => ask('right'),
  },
  {
    id: 'app.panel.otherSide',
    label: 'Move this panel to the other side',
    menu: ['View', 'Panels'],
    run: () => ask('side'),
  },
  {
    id: 'app.panel.float',
    label: 'Put this panel in a window of its own',
    menu: ['View', 'Panels'],
    run: () => ask('float'),
  },
  {
    id: 'app.panel.media',
    label: 'Another media panel',
    menu: ['View', 'Panels'],
    run: () => window.dispatchEvent(new CustomEvent('cutline-panel-media')),
  },
  {
    id: 'app.panel.close',
    label: 'Close this panel',
    menu: ['View', 'Panels'],
    run: () => ask('close'),
  },
  {
    id: 'app.panel.maximise',
    label: 'Maximise or restore this panel',
    menu: ['View', 'Panels'],
    key: 'Shift+`',
    run: maximise,
  },
  {
    id: 'app.panel.maximiseUnder',
    label: 'Maximise or restore the panel under the pointer',
    menu: ['View', 'Panels'],
    key: '`',
    run: () => {
      if (!wide && under) last = under;
      maximise();
    },
  },
  {
    id: 'app.panel.otherMonitor',
    label: 'Change between source and edit monitor',
    menu: ['View', 'Panels'],
    run: () => {
      const source = anywhere('[data-monitor="source"]');
      window.dispatchEvent(
        new CustomEvent('cutline-panel', { detail: source ? 'edit' : 'source' })
      );
    },
  },
  {
    id: 'app.panel.next',
    label: 'Next panel',
    menu: ['View', 'Panels'],
    key: 'Ctrl+Shift+.',
    run: () => step(1),
  },
  {
    id: 'app.panel.previous',
    label: 'Previous panel',
    menu: ['View', 'Panels'],
    key: 'Ctrl+Shift+,',
    run: () => step(-1),
  },
  {
    id: 'app.panel.find',
    label: 'Go to the search box of this panel',
    menu: ['View', 'Panels'],
    key: 'Shift+F',
    run: () =>
      [...(current()?.querySelectorAll<HTMLInputElement>('input') ?? [])].find(searches)?.focus(),
  },
]);
