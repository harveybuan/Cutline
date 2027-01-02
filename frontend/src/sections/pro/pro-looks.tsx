// The library of looks in the Colour panel: every look on the picture under the playhead, from
// the user's other programs and folders, from Cutline, and the grades the user saved.
import type { Slot, LookEntry, LookSheet, LookLibrary } from './pro-looks-model';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Collapse from '@mui/material/Collapse';
import InputBase from '@mui/material/InputBase';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';

import { Icon } from 'src/ui/icon';

import { errorText } from '../studio/studio-api';
import { Tool } from '../editor/editor-controls';
import { cellOf, pageOf, findLooks, foldersFor } from './pro-looks-model';
import { Hint, Pick, Range, small, type SetValue } from './pro-params';
import { ask, plain, change, notify, useEngine, pickFolder, readPlayhead } from './engine';

/** Two fit beside each other in the narrowest panel. */
const WIDTH = 112;
const COLUMNS = 3;

/** One look: its picture when it is drawn, its name, and the star. */
function Cell({
  look,
  sheet,
  onUse,
  onStar,
  onRemove,
}: {
  look: LookEntry;
  sheet?: LookSheet;
  onUse: () => void;
  onStar: () => void;
  onRemove?: () => void;
}) {
  const place = sheet && cellOf(sheet, look.id);
  const why = sheet?.failed[look.id];
  const height = sheet?.cell[1] ?? 63;
  return (
    <Box sx={{ width: WIDTH, position: 'relative' }}>
      <ButtonBase
        data-look={look.id}
        title={why ?? `${look.name} (${look.folder})`}
        aria-disabled={!!why}
        // A file that cannot be read says why when it is clicked.
        onClick={() => (why ? notify(`${look.name}: ${plain(why)}`, true) : onUse())}
        sx={{ width: 1, display: 'block', textAlign: 'left', borderRadius: 0.5 }}
      >
        <Box
          sx={{ borderRadius: 0.5, bgcolor: 'action.hover', display: 'grid', placeItems: 'center' }}
          style={{
            height,
            ...(place && {
              backgroundImage: `url(${sheet.url})`,
              backgroundPosition: `-${place.x}px -${place.y}px`,
            }),
          }}
        >
          {why && <Icon icon="material-symbols:warning-outline-rounded" width={18} />}
        </Box>
        <Typography translate="no" noWrap sx={{ fontSize: 10, opacity: why ? 0.5 : 1 }}>
          {look.name}
        </Typography>
      </ButtonBase>
      <Stack
        direction="row"
        sx={{
          top: 0,
          right: 0,
          position: 'absolute',
          '& button': { width: 22, height: 22, color: '#fff', bgcolor: 'rgba(0,0,0,.45)' },
          opacity: look.favourite ? 1 : 0,
          'div:hover > &, &:focus-within': { opacity: 1 },
        }}
      >
        {onRemove && (
          <Tool
            size={14}
            label={`Delete the grade ${look.name}`}
            icon="material-symbols:delete-outline-rounded"
            onClick={onRemove}
          />
        )}
        <Tool
          size={14}
          active={look.favourite}
          label={look.favourite ? `Take ${look.name} off the favourites` : `Favourite ${look.name}`}
          icon={
            look.favourite
              ? 'material-symbols:star-rounded'
              : 'material-symbols:star-outline-rounded'
          }
          onClick={onStar}
        />
      </Stack>
    </Box>
  );
}

export function Looks({
  clip,
  clips,
  effect,
  graded,
  strength,
  onStrength,
}: {
  /** The clip whose picture is shown. */
  clip: number;
  /** Every clip a look goes on. */
  clips: number[];
  /** The grade of the first clip that is shown, by its number among the effects. */
  effect?: number;
  /** There is colour work to save. */
  graded: boolean;
  /** Of the look in use. Undefined without one. */
  strength?: number;
  onStrength: SetValue;
}) {
  const { state } = useEngine();
  const [open, setOpen] = useState(false);
  const [library, setLibrary] = useState<LookLibrary>();
  const [slot, setSlot] = useState<Slot>('look');
  const [words, setWords] = useState('');
  const [folder, setFolder] = useState('');
  const [favourites, setFavourites] = useState(false);
  const [page, setPage] = useState(0);
  const [sheet, setSheet] = useState<LookSheet>();
  const [turn, setTurn] = useState(0);
  const [flat, setFlat] = useState(false);
  const [naming, setNaming] = useState(false);

  /** Every one of these answers with the library as it is afterwards. */
  const library_ = async (method: string, params = {}) => {
    try {
      setLibrary(await ask<LookLibrary>(method, params));
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
  };
  useEffect(() => {
    if (open && !library) void library_('library');
  }, [open, library]);
  useEffect(() => {
    let here = true;
    // A frame is read for it, so not for every step of a drag.
    const wait = setTimeout(() => {
      ask<{ flat: boolean }>('grade.flat', { clip, seconds: readPlayhead() })
        .then((reply) => here && setFlat(reply.flat))
        .catch(() => here && setFlat(false));
    }, 400);
    return () => {
      here = false;
      clearTimeout(wait);
    };
    // The answer changes when a camera look is put on or taken off.
  }, [clip, state?.revision]);

  const found = findLooks(library?.looks ?? [], { slot, words, folder, favourites });
  const { pages, at, shown } = pageOf(found, page);
  const ids = shown.map((look) => look.id).join(' ');
  useEffect(() => {
    if (!open || !ids) return undefined;
    let here = true;
    setSheet(undefined);
    ask<LookSheet>('library.pictures', {
      clip,
      effect,
      slot,
      width: WIDTH,
      columns: COLUMNS,
      ids: ids.split(' '),
      seconds: readPlayhead(),
    })
      .then((next) => here && setSheet(next))
      .catch((e) => here && notify(plain(errorText(e)), true));
    return () => {
      here = false;
    };
  }, [open, ids, clip, slot, turn, effect]);

  const use = (look: LookEntry) =>
    void change('library.apply', {
      id: look.id,
      clips,
      effect,
      ...(look.kind !== 'grade' && { slot }),
    });
  const first =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setPage(0);
      set(value);
    };
  const added = library?.folders.filter((f) => f.own) ?? [];

  return (
    <Box sx={{ borderTop: 1, borderColor: 'divider' }}>
      {flat && (
        <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, pt: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
            This looks like log footage. Choose the look of your camera first.
          </Typography>
          <Button
            size="small"
            onClick={() => {
              setOpen(true);
              setWords('');
              setFolder('');
              setFavourites(false);
              first(setSlot)('camera');
            }}
          >
            Cameras
          </Button>
        </Stack>
      )}
      <ButtonBase
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        sx={{ width: 1, justifyContent: 'flex-start', gap: 0.5, px: 1, py: 0.75 }}
      >
        <Icon
          icon={
            open
              ? 'material-symbols:keyboard-arrow-down-rounded'
              : 'material-symbols:chevron-right-rounded'
          }
          width={18}
        />
        <Typography variant="subtitle2" sx={{ fontSize: 12.5 }}>
          Look library
        </Typography>
      </ButtonBase>
      <Collapse in={open} unmountOnExit>
        <Stack spacing={1} sx={{ px: 2, pb: 1.5 }}>
          <Stack direction="row" alignItems="center" spacing={0.5}>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={slot}
              aria-label="Kind of look"
              onChange={(_, next: Slot | null) => {
                if (!next) return;
                setFolder('');
                first(setSlot)(next);
              }}
              sx={{ flex: 1, '& button': { py: 0.25, px: 1.25, fontSize: 11.5 } }}
            >
              <ToggleButton value="look">Looks</ToggleButton>
              <ToggleButton value="camera">Cameras</ToggleButton>
            </ToggleButtonGroup>
            <Tool
              label="Only favourites"
              active={favourites}
              icon="material-symbols:star-outline-rounded"
              onClick={() => first(setFavourites)(!favourites)}
            />
            <Tool
              label="Draw the looks on the picture under the playhead"
              icon="material-symbols:refresh-rounded"
              onClick={() => setTurn(turn + 1)}
            />
            <Tool
              label="Add a folder with LUT files"
              icon="material-symbols:create-new-folder-outline-rounded"
              onClick={() =>
                void pickFolder().then((add) => {
                  if (add) void library_('library.folder', { add });
                })
              }
            />
          </Stack>
          <InputBase
            fullWidth
            value={words}
            placeholder="Search looks"
            inputProps={{ 'aria-label': 'Search looks' }}
            onChange={(e) => first(setWords)(e.target.value)}
            startAdornment={
              <Icon icon="material-symbols:search-rounded" width={16} sx={{ mr: 0.75 }} />
            }
            sx={{ ...small, px: 1, borderRadius: 1, border: '1px solid', borderColor: 'divider' }}
          />
          <Stack direction="row" alignItems="center" spacing={0.5}>
            <Pick
              label="Folder of looks"
              value={folder}
              options={[
                ['', 'Every folder'],
                ...foldersFor(library?.looks ?? [], slot).map((name) => [name, name] as const),
              ]}
              onPick={first(setFolder)}
            />
          </Stack>
          {added.map((f) => (
            <Stack key={f.id} direction="row" alignItems="center" spacing={0.5}>
              <Typography
                noWrap
                title={f.path}
                variant="caption"
                color={f.missing ? 'warning.main' : 'text.secondary'}
                sx={{ flex: 1 }}
              >
                {f.missing ? `The folder ${f.label} is not there now.` : `Your folder ${f.label}`}
              </Typography>
              <Tool
                label={`Take ${f.label} out of the library`}
                icon="material-symbols:folder-off-outline-rounded"
                onClick={() => {
                  first(setFolder)('');
                  void library_('library.folder', { remove: f.id });
                }}
              />
            </Stack>
          ))}
          <Stack
            direction="row"
            flexWrap="wrap"
            gap={1}
            role="group"
            aria-label="Looks"
            aria-busy={!!ids && !sheet}
          >
            {shown.map((look) => (
              <Cell
                key={look.id}
                look={look}
                sheet={sheet}
                onUse={() => use(look)}
                onStar={() =>
                  void library_('library.favourite', { id: look.id, on: !look.favourite })
                }
                onRemove={
                  look.kind === 'grade'
                    ? () => void library_('grade.remove', { id: look.id })
                    : undefined
                }
              />
            ))}
          </Stack>
          {!library && <Typography variant="caption">Reading the library…</Typography>}
          {library && !found.length && <Hint>No look matches.</Hint>}
          {pages > 1 && (
            <Stack direction="row" alignItems="center" justifyContent="center" spacing={1}>
              <Tool
                label="Looks before these"
                disabled={!at}
                icon="material-symbols:chevron-left-rounded"
                onClick={() => setPage(at - 1)}
              />
              <Typography variant="caption">{`${at + 1} of ${pages}`}</Typography>
              <Tool
                label="More looks"
                disabled={at === pages - 1}
                icon="material-symbols:chevron-right-rounded"
                onClick={() => setPage(at + 1)}
              />
            </Stack>
          )}
          {strength !== undefined && (
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11.5 }}>
                Strength of the look
              </Typography>
              <Range
                live
                label="Strength of the look"
                value={strength}
                min={0}
                max={200}
                step={1}
                hard={{ min: 0, max: 200 }}
                onSet={onStrength}
              />
            </Box>
          )}
          {naming ? (
            <InputBase
              autoFocus
              placeholder="Name, then Enter"
              inputProps={{ 'aria-label': 'Name of this grade', maxLength: 80 }}
              // Leaving it does not save, so a name begun by mistake is gone.
              onBlur={() => setNaming(false)}
              onKeyDown={(e) => {
                const name = (e.target as HTMLInputElement).value.trim();
                if (e.key !== 'Escape' && (e.key !== 'Enter' || !name)) return;
                e.stopPropagation();
                if (e.key === 'Enter')
                  void library_('grade.save', { clip, effect, name, seconds: readPlayhead() });
                setNaming(false);
              }}
              sx={{ ...small, px: 1, borderRadius: 1, border: '1px solid', borderColor: 'divider' }}
            />
          ) : (
            <Button
              size="small"
              variant="outlined"
              disabled={!graded}
              onClick={() => setNaming(true)}
            >
              Save this grade
            </Button>
          )}
        </Stack>
      </Collapse>
    </Box>
  );
}
