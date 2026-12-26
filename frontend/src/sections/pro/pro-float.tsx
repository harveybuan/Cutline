// A panel in a window of its own. The window holds an empty page of this app. The panel stays part
// of the editor and is only drawn over there, so nothing about it has to be kept in step.
import type { ReactNode } from 'react';
import type { Theme } from '@mui/material/styles';

import createCache from '@emotion/cache';
import { createPortal } from 'react-dom';
import { CacheProvider } from '@emotion/react';
import { useRef, useMemo, useEffect, useContext, createContext } from 'react';

import Box from '@mui/material/Box';
import CssBaseline from '@mui/material/CssBaseline';
import GlobalStyles from '@mui/material/GlobalStyles';
import { useTheme, ThemeProvider } from '@mui/material/styles';

import { say } from 'src/ui/words/say';
import { useAppearance } from 'src/ui/appearance';

import { notify } from './engine';
import { labelOf } from './pro-panels';
import { pageOf, keepPage } from './pro-pages';
import { call, desktop } from '../studio/studio-api';

/** YouTube is a page of its own that only the main window can hold. */
export const canFloat = (id: string) => id !== 'youtube';

const Floating = createContext(false);
/** Whether this is drawn in a window of its own. */
export const useFloating = () => useContext(Floating);

const SIZES: Record<string, [number, number]> = {
  edit: [960, 620],
  source: [960, 620],
  trim: [960, 520],
  cameras: [960, 620],
  mixer: [760, 560],
  script: [900, 700],
};
/** Opens the window. Browsers only allow it right after a click or a key. */
export function openFloat(id: string) {
  const [width, height] = SIZES[id] ?? [420, 640];
  const page = window.open(
    `about:blank#${id}`,
    `cutline-${id}`,
    `popup,width=${width},height=${height}`
  );
  if (page) keepPage(id, page);
  else notify('This panel could not get a window of its own.', true);
  return Boolean(page);
}

const POINTER = ['pointermove', 'pointerup', 'pointercancel'] as const;
const typing = (target: EventTarget | null) =>
  Boolean(
    (target as Element | null)?.closest?.(
      'input,textarea,select,[contenteditable="true"],[role=dialog],[role=menu],[role=listbox]'
    )
  );
/** Keys work as in the main window, and a drag goes on to the end. */
function follow(page: Window) {
  const pointer = (e: PointerEvent) => window.dispatchEvent(new PointerEvent(e.type, e));
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || typing(e.target)) return;
    const control = (e.target as Element | null)?.closest?.('button,[role=button],[role=tab]');
    if (control && /^( |Enter)$/.test(e.key)) return;
    const copy = new KeyboardEvent(e.type, e);
    window.dispatchEvent(copy);
    if (copy.defaultPrevented) e.preventDefault();
  };
  const clipboard = (e: ClipboardEvent) => {
    if (typing(e.target) || page.getSelection()?.toString()) return;
    e.preventDefault();
    document.dispatchEvent(new ClipboardEvent(e.type, { bubbles: true, cancelable: true }));
  };
  for (const name of POINTER) page.addEventListener(name, pointer);
  page.addEventListener('keydown', key);
  for (const name of ['copy', 'cut', 'paste'] as const)
    page.document.addEventListener(name, clipboard);
}

export function Float({
  id,
  dock,
  children,
}: {
  id: string;
  dock: () => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  const { language, zoom } = useAppearance();
  const page = pageOf(id);
  const back = useRef(dock);
  back.current = dock;

  const cache = useMemo(() => {
    if (!page) return undefined;
    const { head } = page.document;
    // The fonts. Other styles are made anew for this window.
    for (const sheet of document.querySelectorAll(
      'link[rel=stylesheet],style:not([data-emotion])'
    )) {
      const copy = page.document.importNode(sheet, true);
      if (sheet instanceof HTMLLinkElement) (copy as HTMLLinkElement).href = sheet.href;
      head.append(copy);
    }
    return createCache({ key: 'css', container: head });
  }, [page]);

  useEffect(() => {
    if (!page) return undefined;
    follow(page);
    let open = true;
    // A page that is loaded again no longer holds the panel, so the panel comes back.
    page.addEventListener('pagehide', () => open && back.current());
    const gone = async () =>
      page.closed || (desktop() && !(await call<string[]>('floats')).includes(id));
    const timer = setInterval(() => {
      void gone().then(
        (yes) => yes && open && back.current(),
        () => {}
      );
    }, 400);
    const close = () => {
      if (desktop()) void call('close_float', { name: id }).catch(() => {});
      else page.close();
    };
    // The app's page is going away, and the panels with it.
    window.addEventListener('pagehide', close);
    return () => {
      open = false;
      clearInterval(timer);
      window.removeEventListener('pagehide', close);
      keepPage(id);
      close();
    };
  }, [page, id]);
  useEffect(() => {
    // A new window starts at the usual size.
    if (page && zoom !== 1 && desktop()) void call('zoom', { factor: zoom }).catch(() => {});
  }, [page, zoom]);
  useEffect(() => {
    if (!page) return;
    page.document.title = say(labelOf(id));
    page.document.documentElement.lang = language;
  }, [page, id, language]);

  if (!page || !cache) return null;
  const inside = (outer: Theme): Theme => ({
    ...outer,
    components: {
      ...outer.components,
      // Menus find their window by themselves, dialogs do not.
      MuiDialog: {
        ...outer.components?.MuiDialog,
        defaultProps: { container: page.document.body },
      },
    },
  });
  return createPortal(
    <CacheProvider value={cache}>
      <ThemeProvider theme={inside}>
        <GlobalStyles styles={theme.generateStyleSheets() as never} />
        <CssBaseline enableColorScheme />
        <Floating.Provider value>
          <Box
            component="main"
            aria-label={labelOf(id)}
            sx={{
              height: '100vh',
              overflow: 'hidden',
              userSelect: 'none',
              bgcolor: 'background.paper',
            }}
          >
            {children}
          </Box>
        </Floating.Provider>
      </ThemeProvider>
    </CacheProvider>,
    page.document.body
  );
}
