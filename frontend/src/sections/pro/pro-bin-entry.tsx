// One file or bin of the project panel, as a row or a picture.
import type { BinEntry } from './pro-bin-picture';
import type { View, Column } from './pro-bin-model';
import type { DragEvent, MouseEvent as ReactMouseEvent } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';

import { Icon } from 'src/ui/icon';

import { seconds } from './engine-types';
import { Tool } from '../editor/editor-controls';
import { BinPicture } from './pro-bin-picture';
import { formatTime } from '../editor/editor-timeline';

/** The width of the first column, with its picture. */
export const NAME = 220;
/** Stays at the right while the columns scroll. */
const edge = { position: 'sticky', right: -8, pr: 1, zIndex: 1 } as const;

/** The box a new name is typed in. Leaving it keeps the name. */
export function NameField({
  name,
  done,
}: {
  name: string;
  /** `byKey` says it was ended from the keyboard. No name means nothing changes. */
  done: (next: string | undefined, byKey: boolean) => void;
}) {
  return (
    <TextField
      autoFocus
      fullWidth
      size="small"
      defaultValue={name}
      inputProps={{ 'aria-label': 'New name' }}
      onFocus={(event) => event.target.select()}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onBlur={(event) => done(event.target.value, false)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') done((event.target as HTMLInputElement).value, true);
        if (event.key === 'Escape') done(undefined, true);
      }}
    />
  );
}

export function BinEntryRow({
  entry,
  id,
  mode,
  columns,
  cell,
  scrub,
  selected,
  offline,
  unreadable,
  onYouTube,
  proxy,
  renaming,
  renamed,
  drag,
  landing,
  onClick,
  onOpen,
  onMenu,
  onRelink,
}: {
  entry: BinEntry;
  id: number;
  mode: View;
  columns: Column[];
  cell: (column: string) => string | undefined;
  scrub: boolean;
  selected: boolean;
  offline: boolean;
  /** The file is there, but its picture cannot be shown. */
  unreadable: boolean;
  onYouTube: boolean;
  proxy: boolean;
  renaming: boolean;
  renamed: (name: string | undefined, byKey: boolean) => void;
  drag: (event: DragEvent) => void;
  /** Lets things be dropped on a bin. */
  landing?: { onDragOver: (event: DragEvent) => void; onDrop: (event: DragEvent) => void };
  onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onOpen: () => void;
  onMenu: (x: number, y: number) => void;
  onRelink: () => void;
}) {
  const grid = mode === 'icon';
  return (
    <Box
      role="listitem"
      sx={
        mode === 'list'
          ? { display: 'flex', width: 'max-content', minWidth: 1 }
          : { minWidth: 0, position: 'relative' }
      }
    >
      {renaming ? (
        <NameField name={entry.name} done={renamed} />
      ) : (
        <ButtonBase
          draggable
          data-entry={id}
          aria-pressed={selected}
          {...landing}
          onDragStart={drag}
          onClick={onClick}
          onDoubleClick={() => !entry.children && onOpen()}
          onContextMenu={(event) => {
            event.preventDefault();
            onMenu(event.clientX, event.clientY);
          }}
          sx={{
            width: 1,
            display: 'flex',
            justifyContent: 'flex-start',
            flexDirection: grid ? 'column' : 'row',
            alignItems: grid ? 'stretch' : 'center',
            gap: 1,
            p: 0.5,
            borderRadius: 1,
            textAlign: 'left',
            bgcolor: selected ? 'action.selected' : 'transparent',
            '&:focus-visible': { outline: '1px solid', outlineColor: 'primary.main' },
          }}
        >
          <Box
            sx={{
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
              width: grid ? 1 : 56,
              aspectRatio: '16 / 9',
              overflow: 'hidden',
              borderRadius: 0.75,
              bgcolor: 'background.default',
            }}
          >
            <BinPicture entry={entry} scrub={scrub} />
          </Box>
          <Box sx={grid ? { minWidth: 0 } : { width: NAME - 72, flexShrink: 0 }}>
            <Typography translate="no" noWrap variant="body2" sx={{ fontSize: 12 }}>
              {entry.name}
            </Typography>
            <Typography
              noWrap
              component="div"
              variant="caption"
              color={(offline && !onYouTube) || unreadable ? 'error' : 'text.secondary'}
              // The buttons of a card lie at the end of this line.
              sx={{ pr: grid ? (offline ? '50px' : '20px') : 0 }}
            >
              {offline
                ? onYouTube
                  ? 'Plays from YouTube'
                  : 'File missing'
                : unreadable
                  ? 'Cannot be read'
                  : entry.children
                    ? `${entry.children.length} items`
                    : entry.type === 'Graphic'
                      ? 'Title'
                      : `${formatTime(seconds(entry.duration))}${proxy ? ' · proxy' : ''}`}
            </Typography>
          </Box>
          {mode === 'list' &&
            columns
              .filter((c) => c.name !== 'Name')
              .map((c) => (
                <Typography
                  translate="no"
                  key={c.name}
                  noWrap
                  color="text.secondary"
                  title={cell(c.name)}
                  sx={{ flexShrink: 0, fontSize: 11 }}
                  style={{ width: c.width - 8 }}
                >
                  {cell(c.name)}
                </Typography>
              ))}
        </ButtonBase>
      )}
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="flex-end"
        sx={
          mode === 'list'
            ? { ...edge, bgcolor: 'background.paper' }
            : { position: 'absolute', right: 4, bottom: 4, height: 18 }
        }
      >
        {offline && (
          <Tool
            label={`Choose file for ${entry.name}`}
            icon="material-symbols:link-rounded"
            onClick={onRelink}
          />
        )}
        <ButtonBase
          aria-label={`Actions for ${entry.name}`}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            onMenu(box.left, box.bottom);
          }}
          sx={{ borderRadius: 1, color: 'text.secondary' }}
        >
          <Icon icon="material-symbols:more-horiz" width={18} />
        </ButtonBase>
      </Stack>
    </Box>
  );
}
