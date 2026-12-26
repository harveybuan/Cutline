// Ready-made titles: a browser with pictures, installing, exporting and the settings of one in use.
import type { Layer, Template } from './pro-graphics-model';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';

import { Sheet } from '../studio/studio-controls';
import { Pick, Group, perform, useQuery } from './pro-fields';
import { query, remember, pickFiles, notify, plain, run } from './engine';
import { errorText } from '../studio/studio-api';
import { folders, exposable, findTemplates } from './pro-graphics-model';
import { Box as Field, Check } from './pro-graphics-controls';

const pictures = remember<string>(80);

function Picture({ template }: { template: Template }) {
  const [url, setUrl] = useState<string>();
  const { id } = template;
  useEffect(() => {
    let open = true;
    setUrl(undefined);
    pictures(id, () =>
      query<{ pngBase64: string }>('graphics.template.thumbnail', {
        template: id,
        width: 240,
      }).then((r) => `data:image/png;base64,${r.pngBase64}`)
    )
      .then((next) => open && setUrl(next))
      .catch(() => {});
    return () => {
      open = false;
    };
  }, [id]);
  return (
    // Titles are see-through, so they stand on black as on the monitor.
    <Box sx={{ width: 1, aspectRatio: '16 / 9', bgcolor: '#000', borderRadius: 0.5 }}>
      {url && (
        <Box component="img" src={url} alt="" sx={{ width: 1, height: 1, objectFit: 'contain' }} />
      )}
    </Box>
  );
}

function ExportSheet({
  clip,
  layers,
  close,
}: {
  clip: number;
  layers: Layer[];
  close: (saved: boolean) => void;
}) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('My Templates');
  const [description, setDescription] = useState('');
  const all = exposable(layers);
  const key = (e: { layer: number; param: string }) => `${e.layer}:${e.param}`;
  const [open, setOpen] = useState(() => all.filter((e) => e.param === 'text').map(key));
  const save = async () => {
    const controls = all
      .filter((e) => open.includes(key(e)))
      .map(({ layer, param, name: label }) => ({ layer, param, name: label }));
    const saved = await perform('graphics.template.export', {
      clip,
      name: name.trim(),
      category: category.trim() || 'My Templates',
      description,
      ...(controls.length && { controls }),
    });
    if (saved === undefined) return;
    notify(`Saved the template “${name.trim()}”`);
    close(true);
  };
  return (
    <Sheet title="Save as a template" close={() => close(false)}>
      <Field label="Name" value={name} onChange={setName} />
      <Field label="Folder" value={category} onChange={setCategory} />
      <Field label="Description" value={description} onChange={setDescription} />
      <Typography variant="caption">What can be changed where it is used</Typography>
      <Stack>
        {all.map((e) => (
          <Check
            key={key(e)}
            label={e.label}
            checked={open.includes(key(e))}
            onChange={(on) => setOpen(on ? [...open, key(e)] : open.filter((k) => k !== key(e)))}
          />
        ))}
      </Stack>
      <Button variant="contained" disabled={!name.trim()} onClick={() => void save()}>
        Save template
      </Button>
    </Sheet>
  );
}

export function Templates({ clip, layers }: { clip?: number; layers: Layer[] }) {
  const [again, setAgain] = useState(0);
  const all = useQuery<Template[]>('graphics.template.list', {}, again) ?? [];
  const [folder, setFolder] = useState('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const shown = findTemplates(all, folder, search);
  const chosen = shown.find((t) => t.id === picked);
  const apply = (id: string) => void perform('graphics.template.apply', { template: id });
  const changed = () => setAgain((n) => n + 1);
  const install = async () => {
    try {
      const [path] = await pickFiles(['fcgt']);
      if (path && (await run('graphics.template.install', { path })) !== undefined) changed();
    } catch (e) {
      notify(plain(errorText(e)), true);
    }
  };
  const remove = async () => {
    setRemoving(false);
    if (
      chosen &&
      (await perform('graphics.template.remove', { template: chosen.id })) !== undefined
    )
      changed();
  };
  return (
    <Group title="Templates">
      <Field label="Search templates" value={search} onChange={setSearch} />
      <Pick
        label="Folder"
        value={folder}
        choices={[['', 'All folders'], ...folders(all).map((f): [string, string] => [f, f])]}
        onChange={setFolder}
      />
      <Box
        sx={{
          display: 'grid',
          gap: 1,
          gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))',
        }}
      >
        {shown.map((t) => (
          <ButtonBase
            key={t.id}
            aria-pressed={t.id === picked}
            onClick={() => setPicked(t.id)}
            draggable
            onDragStart={(e) =>
              e.dataTransfer.setData('application/x-cutline-template', JSON.stringify({ id: t.id }))
            }
            onDoubleClick={() => apply(t.id)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              setPicked(t.id);
              apply(t.id);
            }}
            sx={{
              display: 'block',
              p: 0.5,
              borderRadius: 1,
              textAlign: 'left',
              bgcolor: t.id === picked ? 'action.selected' : 'transparent',
            }}
          >
            <Picture template={t} />
            <Typography variant="caption" sx={{ display: 'block' }}>
              {t.name}
            </Typography>
          </ButtonBase>
        ))}
      </Box>
      {!shown.length && <Typography variant="caption">No templates match.</Typography>}
      <Typography variant="caption" color="text.secondary">
        Double-click a template, or choose it and press Enter, to add it at the playhead.
      </Typography>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button
          size="small"
          variant="contained"
          disabled={!chosen}
          onClick={() => chosen && apply(chosen.id)}
        >
          Add at playhead
        </Button>
        <Button size="small" onClick={() => void install()}>
          Install a file
        </Button>
        <Button size="small" disabled={!clip} onClick={() => setSaving(true)}>
          Save this title as a template
        </Button>
        {chosen?.source === 'user' && !removing && (
          <Button size="small" color="error" onClick={() => setRemoving(true)}>
            Delete template
          </Button>
        )}
        {removing && chosen && (
          <>
            <Button size="small" color="error" onClick={() => void remove()}>
              Delete “{chosen.name}” for good
            </Button>
            <Button size="small" onClick={() => setRemoving(false)}>
              Keep it
            </Button>
          </>
        )}
      </Stack>
      {saving && clip && (
        <ExportSheet
          clip={clip}
          layers={layers}
          close={(saved) => {
            setSaving(false);
            if (saved) changed();
          }}
        />
      )}
    </Group>
  );
}
