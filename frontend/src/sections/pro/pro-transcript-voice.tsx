// Narration: hearing a voice, writing what it says and making a placed narration anew.
import { useState, useEffect } from 'react';

import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

import { clean } from './pro-commands';
import { Slide } from './pro-graphics-controls';
import { megabytes } from './pro-transcript-model';
import { ask, plain, notify, useEngine, useCommands } from './engine';
import { errorText } from '../studio/studio-api';
import { Pick, Group, useJobs, perform, useQuery } from './pro-fields';

type Voices = {
  package: { name: string; installed: boolean; size: number; license: string; available: boolean };
  voices: { id: string; name: string; language: string; installed?: boolean }[];
  defaultVoice: string;
  pitches: { id: string; label: string }[];
  pace: { min: number; max: number; default: number };
  pauseMarker: string;
};
type Said = { text: string; voice: string; pitch: string; pace: number };

let heard: HTMLAudioElement | undefined;
/** The engine speaks the text, or a sample of the voice, without adding anything to the edit. */
async function hear(input: Record<string, unknown>) {
  try {
    heard?.pause();
    if (heard) URL.revokeObjectURL(heard.src);
    const { wav } = await ask<{ wav: string }>('hear', input);
    const bytes = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0));
    heard = new Audio(URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })));
    await heard.play();
  } catch (e) {
    notify(plain(errorText(e)), true);
  }
}

function Voice({
  data,
  said,
  change,
}: {
  data?: Voices;
  said: Said;
  change: (next: Partial<Said>) => void;
}) {
  const ready = data?.voices.filter((v) => v.installed !== false) ?? [];
  return (
    <>
      <Pick
        label="Voice"
        value={said.voice}
        choices={[
          ...ready.map((v): [string, string] => [v.id, `${v.name} (${v.language})`]),
          ...(said.voice && !ready.some((v) => v.id === said.voice)
            ? [[said.voice, `${said.voice}, not downloaded`] as [string, string]]
            : []),
        ]}
        onChange={(voice) => change({ voice })}
      />
      <Pick
        label="Pitch"
        value={said.pitch}
        choices={data?.pitches.map((p) => [p.id, p.label]) ?? [[said.pitch, 'Default']]}
        onChange={(pitch) => change({ pitch })}
      />
      <Slide
        label="Pace"
        min={data?.pace.min ?? 0.5}
        max={data?.pace.max ?? 2}
        step={0.05}
        value={said.pace}
        onChange={(pace) => change({ pace })}
      />
      <Button
        size="small"
        disabled={!said.voice}
        onClick={() => void hear({ sample: true, ...voiceOf(said) })}
      >
        Hear this voice
      </Button>
      <TextField
        multiline
        minRows={2}
        size="small"
        label="Script"
        value={said.text}
        onChange={(event) => change({ text: event.target.value })}
      />
      <Button
        size="small"
        onClick={() => change({ text: `${said.text} ${data?.pauseMarker ?? '[pause 1s]'} ` })}
      >
        Add a pause
      </Button>
      <Button
        size="small"
        disabled={!said.voice || !said.text.trim()}
        onClick={() => void hear({ text: said.text, ...voiceOf(said) })}
      >
        Hear the script
      </Button>
    </>
  );
}
const voiceOf = ({ voice, pitch, pace }: Said) => ({ voice, pitch, pace });

/** The selected clip, when it is a narration. */
function Placed({ clip, data }: { clip: number; data?: Voices }) {
  const found = useQuery<{ clip: number | null; narration: Said }>('tts.inspect', { clip });
  const [change, setChange] = useState<Partial<Said>>({});
  if (found?.clip !== clip) return null;
  const said = { ...found.narration, ...change };
  return (
    <Group title="The selected narration">
      <Voice data={data} said={said} change={(next) => setChange({ ...change, ...next })} />
      <Button
        variant="outlined"
        disabled={!said.text.trim() || !Object.keys(change).length}
        onClick={() =>
          void perform('tts.edit', { clip, text: said.text, ...voiceOf(said) }).then(
            (made) => made !== undefined && setChange({})
          )
        }
      >
        Make it anew
      </Button>
    </Group>
  );
}

export function Narration() {
  const create = useCommands().find((c) => c.id === 'tts.create');
  const { sequence } = useEngine();
  const [again, setAgain] = useState(0);
  const data = useQuery<Voices>('tts.voices', {}, again);
  const { jobs, watch } = useJobs();
  const [change, setChange] = useState<Partial<Said>>({});
  const done = jobs.filter((j) => j.finished).length;
  useEffect(() => setAgain((n) => n + 1), [done]);
  if (!create) return null;
  const said = {
    text: '',
    voice: data?.defaultVoice ?? '',
    pitch: 'default',
    pace: data?.pace.default ?? 1,
    ...change,
  };
  const selected = sequence?.selection ?? [];
  const audio = sequence?.audio.flatMap((t) => t.items).find((i) => selected.includes(i.clip));
  return (
    <>
      {audio && <Placed key={audio.clip} clip={audio.clip} data={data} />}
      <Group title="Narration">
        {create.blocked && (
          <Typography variant="caption" color="warning.main">
            {clean(create.blocked)}
          </Typography>
        )}
        {data?.package.available && !data.package.installed && (
          <>
            <Typography variant="caption" color="text.secondary">
              {data.package.name}. Licence: {data.package.license}
            </Typography>
            <Button
              size="small"
              variant="outlined"
              onClick={() => void perform('tts.downloadVoices', { wait: false }).then(watch)}
            >
              Download voices ({megabytes(data.package.size)})
            </Button>
          </>
        )}
        <Voice data={data} said={said} change={(next) => setChange({ ...change, ...next })} />
        <Button
          variant="outlined"
          disabled={Boolean(create.blocked) || !said.text.trim()}
          onClick={() =>
            void perform('tts.create', { text: said.text, ...(said.voice && voiceOf(said)) })
          }
        >
          Add narration at playhead
        </Button>
      </Group>
    </>
  );
}
