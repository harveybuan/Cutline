// Draws the extra window that is open, and the ones for the voice recorder and the palette.
import type { Mismatch } from './engine';

import { useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import FormControlLabel from '@mui/material/FormControlLabel';

import { useWindow, openWindow } from './pro-windows';
import { EngineSettings } from './pro-settings';
import { HelpWindow, AboutWindow, ReportWindow, SystemWindow, UpdateWindow } from './pro-help';
import { usePalette } from './pro-palette';
import { Sheet } from '../studio/studio-controls';
import { Tool } from '../editor/editor-controls';
import { Pick, Entry, Colour, perform, useQuery } from './pro-fields';
import { pref } from './pro-prefs';
import { useEngine, usePlayhead, setMatchQuestion } from './engine';
import {
  FontsWindow,
  EventsWindow,
  CollectWindow,
  MissingWindow,
  VersionsWindow,
  PropertiesWindow,
} from './pro-results';

type Voice = {
  channels: number;
  devices: string[];
  settings: {
    source: string;
    inputChannel: number;
    name: string;
    countdownSoundCues: boolean;
    prerollSeconds: number;
    postrollSeconds: number;
  };
};
function VoiceWindow({ close }: { close: () => void }) {
  const [again, setAgain] = useState(0);
  const voice = useQuery<Voice>('audio.voiceover.settings', {}, again);
  const now = voice?.settings;
  const set = async (change: Partial<Voice['settings']>) => {
    await perform('audio.voiceover.settings', change);
    setAgain((n) => n + 1);
  };
  return (
    <Sheet title="Voice recording" close={close}>
      {now && (
        <>
          <Pick
            label="Microphone"
            value={now.source}
            choices={[
              ['', 'The one macOS uses'],
              ...voice.devices.map((d): [string, string] => [d, d]),
            ]}
            onChange={(source) => void set({ source })}
          />
          {voice.channels > 1 && (
            <Pick
              label="Channel"
              value={String(now.inputChannel)}
              choices={Array.from({ length: voice.channels }, (_, i): [string, string] => [
                String(i),
                String(i + 1),
              ])}
              onChange={(n) => void set({ inputChannel: Number(n) })}
            />
          )}
          <Entry
            label="Name of the recordings"
            value={now.name}
            onCommit={(name) => void set({ name })}
          />
          <Stack direction="row" spacing={1}>
            <Entry
              number
              label="Countdown, seconds"
              value={String(now.prerollSeconds)}
              onCommit={(n) => void set({ prerollSeconds: Number(n) })}
            />
            <Entry
              number
              label="Go on after the out mark, seconds"
              value={String(now.postrollSeconds)}
              onCommit={(n) => void set({ postrollSeconds: Number(n) })}
            />
          </Stack>
          <FormControlLabel
            label="Beep during the countdown"
            control={
              <Switch
                checked={now.countdownSoundCues}
                onChange={(_, on) => void set({ countdownSoundCues: on })}
              />
            }
          />
          <Typography variant="body2" color="text.secondary">
            Nothing is heard or kept until you press the record button. Use headphones, or the
            microphone hears the edit as well.
          </Typography>
        </>
      )}
    </Sheet>
  );
}

function PaletteWindow({ close }: { close: () => void }) {
  const { colours, change } = usePalette();
  const [next, setNext] = useState('#ff5a3c');
  return (
    <Sheet title="Colours of this project" close={close}>
      <Typography variant="body2" color="text.secondary">
        Colours you use again and again, such as those of your channel. They are offered wherever a
        colour is chosen, and saved with the project.
      </Typography>
      {colours.map(({ color, name }) => (
        <Stack key={color} direction="row" spacing={1} alignItems="center">
          <Colour
            plain
            label={name || color}
            name={`Change ${name || color}`}
            value={color}
            onCommit={(replacement) =>
              void change('colors.updateCustom', { color, replacement, name: name ?? '' })
            }
          />
          <Entry
            label="Name"
            value={name ?? ''}
            onCommit={(text) => void change('colors.updateCustom', { color, name: text })}
          />
          <Tool
            label={`Remove ${name || color}`}
            icon="material-symbols:close-rounded"
            onClick={() => void change('colors.removeCustom', { color })}
          />
        </Stack>
      ))}
      <Stack direction="row" spacing={1} alignItems="center">
        <Colour plain label="New colour" value={next} onCommit={setNext} />
        <Button onClick={() => void change('colors.addCustom', { color: next })}>Add</Button>
      </Stack>
    </Sheet>
  );
}

/** Counts down to a voice recording over the picture. */
export function Countdown() {
  const { state, playing, recordAt } = useEngine();
  const time = usePlayhead();
  const left = (recordAt ?? 0) - time;
  if (!state?.recording || !playing || left <= 0) return null;
  return (
    <Box
      role="timer"
      sx={{
        position: 'absolute',
        inset: 0,
        zIndex: 6,
        display: 'grid',
        placeItems: 'center',
        pointerEvents: 'none',
        fontSize: 96,
        fontWeight: 700,
        color: 'common.white',
        textShadow: '0 2px 12px #000',
      }}
    >
      {Math.ceil(left)}
    </Box>
  );
}

/** Asked when the first clip of an empty sequence has another size or speed. */
export function MatchQuestion() {
  const [asked, setAsked] = useState<{ found: Mismatch; answer: (match?: boolean) => void }>();
  useEffect(() => {
    setMatchQuestion((found) =>
      pref('timeline.clipMismatchWarning', true)
        ? new Promise((answer) => setAsked({ found, answer }))
        : Promise.resolve(false)
    );
    return () => setMatchQuestion(undefined);
  }, []);
  if (!asked) return null;
  const answer = (match?: boolean) => {
    asked.answer(match);
    setAsked(undefined);
  };
  return (
    <Sheet title="Fit the sequence to this clip?" close={() => answer()}>
      <Typography variant="body2">
        The clip is {asked.found.clip}. The sequence is {asked.found.sequence} and still empty.
      </Typography>
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button color="inherit" onClick={() => answer(false)}>
          Keep the sequence
        </Button>
        <Button variant="contained" onClick={() => answer(true)}>
          Fit the sequence
        </Button>
      </Stack>
    </Sheet>
  );
}

function Opened() {
  const opened = useWindow();
  const close = () => openWindow();
  switch (opened?.name) {
    case 'properties':
      return <PropertiesWindow items={opened.items} close={close} />;
    case 'missing':
      return <MissingWindow close={close} />;
    case 'collect':
      return <CollectWindow close={close} />;
    case 'versions':
      return <VersionsWindow close={close} />;
    case 'voice':
      return <VoiceWindow close={close} />;
    case 'palette':
      return <PaletteWindow close={close} />;
    case 'events':
      return <EventsWindow close={close} />;
    case 'fonts':
      return <FontsWindow close={close} />;
    case 'settings':
      return <EngineSettings section={opened.section} close={close} />;
    case 'help':
      return <HelpWindow close={close} />;
    case 'about':
      return <AboutWindow close={close} />;
    case 'system':
      return <SystemWindow close={close} />;
    case 'report':
      return <ReportWindow close={close} />;
    case 'update':
      return <UpdateWindow close={close} />;
    default:
      return null;
  }
}

export const Windows = () => (
  <>
    <Opened />
    <MatchQuestion />
  </>
);
