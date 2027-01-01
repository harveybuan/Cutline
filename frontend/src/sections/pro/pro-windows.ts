// Which extra window of the full editor is open. Menus, panels and the search all open them here.
import { useSyncExternalStore } from 'react';

import { defineActions } from './pro-actions';
import { SECTIONS } from './pro-settings-list';

export type WindowName =
  | 'properties'
  | 'missing'
  | 'collect'
  | 'versions'
  | 'voice'
  | 'palette'
  | 'fonts'
  | 'events'
  | 'settings'
  | 'help'
  | 'about'
  | 'system'
  | 'report';
export type Opened = { name: WindowName; items?: number[]; section?: string };

let opened: Opened | undefined;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const read = () => opened;
export const useWindow = () => useSyncExternalStore(subscribe, read, read);
export function openWindow(name?: WindowName, items?: number[]) {
  opened = name && { name, items };
  listeners.forEach((fn) => fn());
}

/** The settings, open at one of their sections. */
export function openSettings(section?: string) {
  opened = { name: 'settings', section };
  listeners.forEach((fn) => fn());
}

defineActions(
  SECTIONS.map(({ title }) => ({
    id: `app.settings.${title.toLowerCase().replace(/ (.)/g, (_, c) => c.toUpperCase())}` as const,
    label: `${title}…`,
    menu: ['Edit', 'Settings'],
    run: () => openSettings(title),
  }))
);
defineActions([
  { id: 'app.help', label: 'Cutline help…', menu: ['Help'], run: () => openWindow('help') },
  {
    id: 'app.help.system',
    label: 'System info…',
    menu: ['Help'],
    run: () => openWindow('system'),
  },
  {
    id: 'app.help.report',
    label: 'What this Mac can do…',
    menu: ['Help'],
    run: () => openWindow('report'),
  },
  {
    id: 'app.help.update',
    label: 'Look for a newer version…',
    menu: ['Help'],
    // The window belongs to the app, which the simple editor reaches too.
    run: () => void window.dispatchEvent(new CustomEvent('cutline-update')),
  },
  { id: 'app.help.about', label: 'About Cutline', menu: ['Help'], run: () => openWindow('about') },
]);
defineActions([
  {
    id: 'app.file.versions',
    label: 'Older versions…',
    menu: ['File'],
    run: () => openWindow('versions'),
  },
  {
    id: 'app.file.missing',
    label: 'Find missing files…',
    menu: ['File'],
    run: () => openWindow('missing'),
  },
  {
    id: 'app.file.collect',
    label: 'Collect files into a folder…',
    menu: ['File'],
    run: () => openWindow('collect'),
  },
  {
    id: 'app.file.properties',
    label: 'Properties of the selected files',
    menu: ['File'],
    run: () => openWindow('properties'),
  },
  {
    id: 'app.view.events',
    label: 'Messages of the editor…',
    menu: ['View'],
    run: () => openWindow('events'),
  },
  {
    id: 'app.sound.voice',
    label: 'Voice recording settings…',
    menu: ['Edit'],
    run: () => openWindow('voice'),
  },
  {
    id: 'app.edit.palette',
    label: 'Colours of this project…',
    menu: ['Edit'],
    run: () => openWindow('palette'),
  },
  {
    id: 'app.graphics.fonts',
    label: 'Fonts in use…',
    menu: ['Graphics'],
    run: () => openWindow('fonts'),
  },
]);
