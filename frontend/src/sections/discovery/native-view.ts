// YouTube runs in separate native views with no access to the project. Each one is laid over an
// empty box on the stage, so this hook keeps the view and its box in step.
import type { RefObject } from 'react';

import { useEffect } from 'react';

import { call, errorText } from '../studio/studio-api';

// Creating, moving and hiding must happen in order, also when one box replaces another.
let queue = Promise.resolve();

export function useNativeView(
  box: RefObject<HTMLDivElement | null>,
  label: 'discovery' | 'player',
  visible: boolean,
  onError: (message: string) => void
) {
  useEffect(() => {
    const el = box.current;
    if (!el || !visible) return undefined;
    let shown = false;
    let last = '';
    const where = () => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y, width, height].map(Math.round).join();
    };
    const place = (show: boolean) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      last = where();
      const bounds = { x, y, width, height, viewport: window.innerHeight };
      queue = queue
        .then(() => call('place_browser', { label, bounds, visible: show }))
        .catch((e) => onError(errorText(e)));
    };
    // A native view covers every HTML layer, so step aside for dialogs and menus.
    const covered = () => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [0.1, 0.5, 0.9].some(
        (n) => !el.contains(document.elementFromPoint(x + width * n, y + height * n))
      );
    };
    const check = () => {
      const show = !covered();
      // A box can move without changing size, which the observer below does not report.
      if (show !== shown || (shown && where() !== last)) {
        shown = show;
        place(show);
      }
    };
    check();
    const timer = setInterval(check, 150);
    const observer = new ResizeObserver(() => {
      if (shown) place(true);
    });
    observer.observe(el);
    return () => {
      clearInterval(timer);
      observer.disconnect();
      place(false);
    };
  }, [box, label, visible, onError]);
}
