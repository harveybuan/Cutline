// Typing in the script, and copying and pasting a passage of it with its takes.
import type { ClipboardEvent } from 'react';
import type { Doc } from './pro-script-model';
import type { Typing } from './pro-script-row';

import { query, notify } from './engine';
import { perform } from './pro-fields';
import { span } from './pro-script-model';

type Passage = { text: string; section: unknown };
/** The last copied passage, kept while moving between scripts. */
let copied: Passage | undefined;

export const typingIn = (target: EventTarget) =>
  target instanceof Element && Boolean(target.closest('input,textarea,[role=combobox]'));

export function scriptTyping({
  item,
  doc,
  lines,
  edit,
  setEditing,
}: {
  item: number | undefined;
  doc: Doc | undefined;
  /** The selected lines. */
  lines: number[];
  edit: boolean;
  setEditing: (
    change:
      | { line: number; caret: number }
      | undefined
      | ((old?: { line: number; caret: number }) => { line: number; caret: number } | undefined)
  ) => void;
}) {
  const slates = doc?.slates ?? [];
  const typing: Typing = {
    commit: (line, text) => {
      void perform('script.editLine', { item, line, text });
      setEditing((old) => (old?.line === line ? undefined : old));
    },
    stop: () => setEditing(undefined),
    split: (line, text, at) =>
      void perform<{ line: number }>('script.splitLine', { item, line, text, at }).then(
        (made) => made && setEditing({ line: made.line, caret: 0 })
      ),
    join: (line, text) =>
      void perform<{ line: number; at: number }>('script.mergeWithPrevious', {
        item,
        line,
        text,
      }).then((made) => made && setEditing({ line: made.line, caret: made.at })),
    paste: (line, baseText, start, end, text) =>
      void perform<{ endLine: number; at: number }>('script.pasteText', {
        item,
        line,
        baseText,
        start,
        end,
        text,
      }).then((made) => made && setEditing({ line: made.endLine, caret: made.at })),
  };

  /** Copy the selected lines with the takes over them. Returns their words. */
  const copy = () => {
    const range = doc && span(doc.lines, lines);
    if (!range) return undefined;
    const text = doc!.lines
      .filter((l) => lines.includes(l.id))
      .map((l) => l.text)
      .join('\n');
    void query<unknown>('script.copySection', { item, ...range, slates: slates.map((s) => s.id) })
      .then((section) => {
        copied = { text, section };
        notify('Passage copied with its takes');
      })
      .catch(() => notify('Those lines could not be copied', true));
    return text;
  };
  const paste = (text: string) => {
    const afterLine = lines[lines.length - 1];
    const after = afterLine === undefined ? {} : { afterLine };
    if (copied && (!text || text === copied.text))
      void perform('script.pasteSection', { item, ...after, section: copied.section });
    else if (text) void perform('script.pasteText', { item, ...after, text });
    else notify('Copy some lines first', true);
  };
  // The panel's copy and paste are its own, so the clips on the timeline stay as they are.
  const clipboard = (e: ClipboardEvent) => {
    if (typingIn(e.target) || !doc) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.type === 'copy') {
      const text = copy();
      if (text !== undefined) e.clipboardData.setData('text/plain', text);
    } else if (edit) paste(e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n'));
    else notify('Turn on Edit to paste into the script', true);
  };

  return { typing, copy, paste, clipboard };
}
