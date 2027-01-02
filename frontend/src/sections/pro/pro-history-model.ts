// Going through the history, one step after the other.

/**
 * Makes the jump of the history list. While one is on its way the list still changes under the
 * pointer, so another click would count its steps from a place that is not the end: it is left out.
 */
export function jumper(perform: (command: string) => Promise<unknown>) {
  let running = false;
  return async (command: string, steps: number) => {
    if (running) return;
    running = true;
    try {
      // One by one: a group is an undo step of its own, so nothing in it can undo.
      for (let i = 0; i < steps; i += 1) if ((await perform(command)) === undefined) return;
    } finally {
      running = false;
    }
  };
}
