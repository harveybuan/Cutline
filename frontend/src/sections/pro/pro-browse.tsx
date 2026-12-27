// Looking through the folders of this Mac without leaving the editor: look at files, mark
// favourite folders and bring files into the project.
import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';

import { Icon } from 'src/ui/icon';

import { size } from './pro-results';
import { seconds } from './engine-types';
import { hoverTime } from './pro-bin-model';
import { formatTime } from '../editor/editor-timeline';
import { perform, useQuery } from './pro-fields';
import { ask, run, remember, pickFolder } from './engine';
import { Tool, PanelBar } from '../editor/editor-controls';

type Place = { name: string; path: string };
type Roots = {
  home: string;
  favorites: (string | Place)[];
  recent: (string | Place)[];
  localDrives: Place[];
  network: Place[];
};
type File = { name: string; path: string; isDir: boolean; kind: string; size: number };
type Folder = {
  dir: string;
  entries: File[];
  favorite: boolean;
  canBack: boolean;
  canForward: boolean;
  canUp: boolean;
};
type Info = { info?: { duration?: number; video?: { width: number; height: number } } };
const KINDS: [string, string][] = [
  ['all', 'Every file'],
  ['video', 'Video'],
  ['audio', 'Sound'],
  ['image', 'Pictures'],
  ['caption', 'Captions'],
  ['project', 'Projects'],
];
const pictures = remember<string>(200);
const pathOf = (place: string | Place) => (typeof place === 'string' ? place : place.path);
const nameOf = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path;

/** A picture of a file and how long it is. Moving over it runs through the file. */
function Look({ file }: { file: File }) {
  const [url, set] = useState<string>();
  const [passing, setPassing] = useState<string>();
  const [info, setInfo] = useState<Info['info']>();
  const visual = file.kind === 'video' || file.kind === 'image';
  const media = visual || file.kind === 'audio';
  const length = seconds(info?.duration ?? 0);
  useEffect(() => {
    if (!media) return undefined;
    let open = true;
    void (async () => {
      const found = await run<Info>('mediaBrowser.probe', { path: file.path });
      if (!open) return;
      setInfo(found?.info);
      if (!visual) return;
      const at = seconds(found?.info?.duration ?? 0) / 4;
      const picture = await pictures(`${file.path}:${file.size}`, () =>
        ask<{ url: string }>('picture', { path: file.path, seconds: at }).then((p) => p.url)
      ).catch(() => undefined);
      if (open) set(picture);
    })();
    return () => {
      open = false;
    };
  }, [file.path, file.size, media, visual]);
  return (
    <>
      <Box
        onPointerMove={(event) => {
          if (file.kind !== 'video' || !length) return;
          const box = event.currentTarget.getBoundingClientRect();
          // In steps, so that passing over a file does not ask for hundreds of pictures.
          const step = Math.round(((event.clientX - box.left) / box.width) * 20) / 20;
          pictures(`${file.path}:${file.size}:${step}`, () =>
            ask<{ url: string }>('picture', {
              path: file.path,
              seconds: hoverTime(step, length),
            }).then((p) => p.url)
          )
            .then(setPassing)
            .catch(() => {});
        }}
        onPointerLeave={() => setPassing(undefined)}
        sx={{
          width: 64,
          flexShrink: 0,
          aspectRatio: '16 / 9',
          display: 'grid',
          placeItems: 'center',
          overflow: 'hidden',
          borderRadius: 0.5,
          bgcolor: 'background.default',
        }}
      >
        {url ? (
          <Box
            component="img"
            src={passing ?? url}
            alt=""
            draggable={false}
            sx={{ width: 1, height: 1, objectFit: 'contain' }}
          />
        ) : (
          <Icon
            icon={
              file.isDir
                ? 'material-symbols:folder-outline-rounded'
                : file.kind === 'audio'
                  ? 'material-symbols:music-note-rounded'
                  : 'material-symbols:movie-outline-rounded'
            }
            width={20}
          />
        )}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography translate="no" noWrap sx={{ fontSize: 12 }}>
          {file.name}
        </Typography>
        {!file.isDir && (
          <Typography variant="caption" color="text.secondary">
            {[
              length > 0 && file.kind !== 'image' && formatTime(length),
              info?.video && `${info.video.width} × ${info.video.height}`,
              size(file.size),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Typography>
        )}
      </Box>
    </>
  );
}

export function Browse() {
  const [moved, setMoved] = useState(0);
  const [folder, setFolder] = useState<string>();
  const [kinds, setKinds] = useState('all');
  const [chosen, setChosen] = useState<string[]>([]);
  const roots = useQuery<Roots>('mediaBrowser.roots', {}, moved);
  const list = useQuery<Folder>(
    'mediaBrowser.list',
    { ...(folder && { path: folder }), fileTypes: kinds },
    moved
  );
  // macOS asks before an app reads some folders, so nothing is read until one was chosen here.
  const shown = folder ? list : undefined;
  const go = async (input: Record<string, unknown>) => {
    const reply = await run<{ dir?: string; path?: string }>('mediaBrowser.navigate', input);
    if (!reply) return;
    setFolder(reply.dir ?? reply.path ?? (input.path as string));
    setChosen([]);
    setMoved((n) => n + 1);
  };
  const choose = async () => {
    const path = await pickFolder();
    if (path) await go({ path });
  };
  const bring = (paths: string[]) => perform('mediaBrowser.import', { paths });
  const places: [string, Place[]][] = roots
    ? [
        ['Favourites', roots.favorites.map((f) => ({ path: pathOf(f), name: nameOf(pathOf(f)) }))],
        ['Lately', roots.recent.map((f) => ({ path: pathOf(f), name: nameOf(pathOf(f)) }))],
        ['Drives', [{ path: roots.home, name: 'Home' }, ...roots.localDrives, ...roots.network]],
      ]
    : [];
  return (
    <Stack component="section" aria-label="Files on this Mac" sx={{ height: 1, minHeight: 0 }}>
      <PanelBar
        icon="material-symbols:folder-outline-rounded"
        title={shown ? nameOf(shown.dir) : 'This Mac'}
      >
        <Tool
          label="Back"
          icon="material-symbols:arrow-back-rounded"
          disabled={!shown}
          onClick={() => (shown!.canBack ? void go({ back: true }) : setFolder(undefined))}
        />
        <Tool
          label="Enclosing folder"
          icon="material-symbols:arrow-upward-rounded"
          disabled={!shown?.canUp}
          onClick={() => void go({ up: true })}
        />
        <Tool
          label={shown?.favorite ? 'Remove from the favourites' : 'Add to the favourites'}
          icon="material-symbols:star-outline-rounded"
          active={shown?.favorite}
          disabled={!shown}
          onClick={() =>
            void perform('mediaBrowser.favorite', {
              path: shown!.dir,
              remove: shown!.favorite,
            }).then(() => setMoved((n) => n + 1))
          }
        />
      </PanelBar>
      <Stack direction="row" spacing={1} sx={{ px: 2, pb: 1 }}>
        <TextField
          select
          size="small"
          value={kinds}
          onChange={(event) => setKinds(event.target.value)}
          slotProps={{ htmlInput: { 'aria-label': 'Kinds of files' } }}
          sx={{ flex: 1 }}
        >
          {KINDS.map(([value, name]) => (
            <MenuItem key={value} value={value}>
              {name}
            </MenuItem>
          ))}
        </TextField>
        <Button size="small" onClick={() => void choose()}>
          Choose folder
        </Button>
      </Stack>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 1.5 }}>
        {!shown &&
          places.map(
            ([title, all]) =>
              all.length > 0 && (
                <Box key={title} sx={{ pb: 1 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ px: 0.5 }}>
                    {title}
                  </Typography>
                  {all.map((place) => (
                    <ButtonBase
                      translate="no"
                      key={place.path}
                      title={place.path}
                      onClick={() => void go({ path: place.path })}
                      sx={{
                        width: 1,
                        gap: 1,
                        p: 0.5,
                        borderRadius: 1,
                        justifyContent: 'flex-start',
                        fontSize: 12,
                      }}
                    >
                      <Icon icon="material-symbols:folder-outline-rounded" width={18} />
                      {place.name}
                    </ButtonBase>
                  ))}
                </Box>
              )
          )}
        {shown && !shown.entries.length && (
          <Typography variant="caption" color="text.secondary" sx={{ px: 0.5 }}>
            Nothing here that the editor can use
          </Typography>
        )}
        {shown?.entries.map((file) => (
          <ButtonBase
            key={file.path}
            aria-pressed={chosen.includes(file.path)}
            onClick={(event) => {
              if (file.isDir) void go({ path: file.path });
              else
                setChosen(
                  !event.metaKey
                    ? [file.path]
                    : chosen.includes(file.path)
                      ? chosen.filter((p) => p !== file.path)
                      : [...chosen, file.path]
                );
            }}
            onDoubleClick={() =>
              !file.isDir && void perform('mediaBrowser.openInSource', { path: file.path })
            }
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || file.isDir) return;
              event.preventDefault();
              void perform('mediaBrowser.openInSource', { path: file.path });
            }}
            sx={{
              width: 1,
              gap: 1,
              p: 0.5,
              borderRadius: 1,
              textAlign: 'left',
              justifyContent: 'flex-start',
              bgcolor: chosen.includes(file.path) ? 'action.selected' : 'transparent',
            }}
          >
            <Look file={file} />
          </ButtonBase>
        ))}
      </Box>
      {shown && (
        <Stack direction="row" spacing={1} sx={{ px: 2, py: 1.5 }}>
          <Button
            fullWidth
            size="small"
            variant="contained"
            disabled={!chosen.length}
            onClick={() => void bring(chosen)}
          >
            Add to the project
          </Button>
          <Button size="small" sx={{ flexShrink: 0 }} onClick={() => void bring([shown.dir])}>
            Add the folder
          </Button>
        </Stack>
      )}
    </Stack>
  );
}
