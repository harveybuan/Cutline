// The look, language and size of the app as actions, so they are in the menus and can have keys.
import { defineActions } from './pro-actions';
import { LANGUAGES } from '../../ui/languages';
import {
  LOOKS,
  nextLook,
  nextZoom,
  LOOK_NAMES,
  appearance,
  setAppearance,
} from '../../ui/appearance';

const VIEW = ['View', 'Appearance'];
defineActions([
  ...LOOKS.map((look) => ({
    id: `app.look.${look}` as const,
    label: LOOK_NAMES[look],
    menu: VIEW,
    run: () => setAppearance({ look }),
  })),
  {
    id: 'app.look.next',
    label: 'Next shade',
    menu: VIEW,
    run: () => setAppearance({ look: nextLook(appearance().look) }),
  },
  {
    id: 'app.zoom.in',
    label: 'Bigger interface',
    menu: VIEW,
    key: 'Cmd+Alt+=',
    run: () => setAppearance({ zoom: nextZoom(appearance().zoom, 1) }),
  },
  {
    id: 'app.zoom.out',
    label: 'Smaller interface',
    menu: VIEW,
    key: 'Cmd+Alt+-',
    run: () => setAppearance({ zoom: nextZoom(appearance().zoom, -1) }),
  },
  {
    id: 'app.zoom.reset',
    label: 'Usual size of the interface',
    menu: VIEW,
    run: () => setAppearance({ zoom: 1 }),
  },
  ...LANGUAGES.map(([code, name]) => ({
    id: `app.language.${code}` as const,
    label: name,
    menu: ['Edit', 'Language'],
    run: () => setAppearance({ language: code }),
  })),
]);
