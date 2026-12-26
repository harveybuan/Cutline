// One row of the script: its text, to be selected or, with Edit on, typed into.
import type { Line } from './pro-script-model';
import type { Hit } from './pro-script-search';
import type { Settings } from './pro-script-settings';

import { useRef, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import InputBase from '@mui/material/InputBase';
import ButtonBase from '@mui/material/ButtonBase';

import { pieces } from './pro-script-search';
import { position, characters } from './pro-script-model';

export type Typing = {
  commit: (line: number, text: string) => void;
  split: (line: number, text: string, at: number) => void;
  join: (line: number, text: string) => void;
  paste: (line: number, base: string, start: number, end: number, text: string) => void;
  stop: () => void;
};

function Editor({
  line,
  number,
  caret,
  typing,
}: {
  line: Line;
  number: number;
  /** In the engine's characters. */
  caret: number;
  typing: Typing;
}) {
  const [draft, setDraft] = useState(line.text);
  const input = useRef<HTMLTextAreaElement>(null);
  /** Set once the text has been handed on, so that leaving does not send it again. */
  const sent = useRef(false);
  useEffect(() => {
    const el = input.current;
    el?.focus();
    const at = position(line.text, caret);
    el?.setSelectionRange(at, at);
    setDraft(line.text);
    sent.current = false;
  }, [line.text, caret]);
  return (
    <InputBase
      multiline
      fullWidth
      inputRef={input}
      value={draft}
      inputProps={{ 'aria-label': `Text of line ${number}` }}
      onChange={(e) => {
        sent.current = false;
        setDraft(e.target.value);
      }}
      onBlur={() => {
        if (!sent.current && draft !== line.text) typing.commit(line.id, draft);
        sent.current = false;
      }}
      onKeyDown={(e) => {
        const { selectionStart, selectionEnd } = e.target as HTMLTextAreaElement;
        if (e.key === 'Escape') {
          sent.current = true;
          typing.stop();
        } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          sent.current = true;
          typing.split(line.id, draft, characters(draft, selectionStart));
        } else if (e.key === 'Backspace' && !selectionStart && !selectionEnd && number > 1) {
          sent.current = true;
          typing.join(line.id, draft);
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onPaste={(e) => {
        e.stopPropagation();
        const text = e.clipboardData.getData('text/plain');
        // Words without a line break are pasted by the box itself.
        if (!/[\r\n]/.test(text)) return;
        e.preventDefault();
        sent.current = true;
        const { selectionStart, selectionEnd } = e.target as HTMLTextAreaElement;
        typing.paste(
          line.id,
          draft,
          characters(draft, selectionStart),
          characters(draft, selectionEnd),
          text
        );
      }}
      sx={{ p: 0, font: 'inherit', lineHeight: 'inherit', bgcolor: 'action.hover' }}
    />
  );
}

export function ScriptRow({
  line,
  number,
  settings,
  width,
  picked,
  hits,
  current,
  editing,
  edit,
  typing,
  onPick,
  onEdit,
}: {
  line: Line;
  number: number;
  settings: Settings;
  width: number;
  picked: boolean;
  hits: Hit[];
  /** The match the search stands on, when it is in this row. */
  current?: Hit;
  /** The caret place while this row is being typed in. */
  editing?: number;
  edit: boolean;
  typing: Typing;
  onPick: (line: number, extend: boolean) => void;
  onEdit: (line: number) => void;
}) {
  const shaded = settings.shading && number % 2 === 0;
  return (
    <Box
      component="li"
      data-line={line.id}
      sx={{
        position: 'relative',
        display: 'flex',
        width,
        pl: `${settings.leftMargin}px`,
        py: `${settings.rowSpacing / 2}px`,
        fontSize: settings.textSize,
        lineHeight: 1.4,
        bgcolor: picked ? 'action.selected' : shaded ? 'action.hover' : 'transparent',
      }}
    >
      {settings.lineNumbers && (
        <Box
          component="span"
          aria-hidden
          sx={{ position: 'absolute', left: 4, color: 'text.disabled', fontSize: 11 }}
        >
          {number}
        </Box>
      )}
      {line.scene && (
        <Box component="span" sx={{ mr: 1, flexShrink: 0, color: 'text.secondary' }}>
          Sc {line.scene}
        </Box>
      )}
      {editing !== undefined ? (
        <Editor line={line} number={number} caret={editing} typing={typing} />
      ) : (
        <ButtonBase
          data-row={line.id}
          aria-pressed={picked}
          aria-label={`Line ${number}: ${line.text || 'empty'}`}
          onClick={(e) => {
            onPick(line.id, e.shiftKey);
            if (edit && !e.shiftKey) onEdit(line.id);
          }}
          onKeyDown={(e) => {
            if (edit && e.key === 'F2') {
              e.preventDefault();
              onEdit(line.id);
            }
          }}
          sx={{
            flex: 1,
            minWidth: 0,
            minHeight: '1.4em',
            justifyContent: 'flex-start',
            alignItems: 'flex-start',
            textAlign: 'left',
            font: 'inherit',
            lineHeight: 'inherit',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            '&:focus-visible': { outline: '1px solid #4c9dff' },
          }}
        >
          <span>
            {pieces(line.text, hits).map((piece, at) =>
              piece.hit ? (
                <Box
                  translate="no"
                  key={at}
                  component="mark"
                  sx={{
                    bgcolor: piece.hit === current ? 'warning.main' : 'warning.light',
                    color: 'common.black',
                  }}
                >
                  {piece.text}
                </Box>
              ) : (
                <span key={at}>{piece.text}</span>
              )
            )}
          </span>
        </ButtonBase>
      )}
      {settings.pageNumbers && line.page && (
        <Box component="span" sx={{ ml: 1, flexShrink: 0, color: 'text.secondary' }}>
          Pg {line.page}
        </Box>
      )}
    </Box>
  );
}
