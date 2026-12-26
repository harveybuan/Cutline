// Short lessons beside the edit. Each can open the panel it is about.
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';

import { labelOf } from './pro-panels';

const LESSONS: { title: string; text: string; panel?: string }[] = [
  {
    title: 'Bring in your footage',
    text: 'Drop video, sound and pictures into Media, or mark a moment of a YouTube video. A YouTube moment plays in your edit, but it can only be exported once you choose your own file of it.',
    panel: 'media',
  },
  {
    title: 'Choose the good part',
    text: 'Double-click a file to see it in Source. Press I where the good part begins and O where it ends, then press the comma to insert it, or the full stop to lay it over what is there.',
    panel: 'source',
  },
  {
    title: 'Cut on the timeline',
    text: 'Drag the ends of a clip to trim it. C is the razor and V the selection tool. Shift with Delete removes a clip and closes the gap. J, K and L play backwards, stop and play.',
    panel: 'trim',
  },
  {
    title: 'Add titles',
    text: 'Pick the title tool and click into the picture, or start from a template. Everything about the text is in Titles.',
    panel: 'graphics',
  },
  {
    title: 'Set the colour',
    text: 'Open Scopes beside the picture. Set exposure and white balance first, then a look. The reference picture helps to match one shot to another.',
    panel: 'color',
  },
  {
    title: 'Mix the sound',
    text: 'Tell Cutline what a clip is, such as speech or music, and it offers fitting controls. Music can duck under speech by itself. YouTube aims at about -14 LUFS.',
    panel: 'sound',
  },
  {
    title: 'Edit by reading',
    text: 'Transcribe a clip and cut the video by deleting words. Captions come from the same transcript. Recognition runs on this Mac.',
    panel: 'text',
  },
  {
    title: 'Mark chapters and export',
    text: 'Chapter markers become the chapters of your YouTube description. The Export button at the top has presets for YouTube, Shorts and sound only.',
    panel: 'markers',
  },
  {
    title: 'Find anything',
    text: 'Shift, Command and P searches every command. All keys can be changed in the Edit menu under Keyboard shortcuts.',
  },
];

export function Learn() {
  return (
    <Box sx={{ height: 1, overflow: 'auto', p: 2 }}>
      <Stack component="ol" spacing={2.5} sx={{ m: 0, p: 0 }}>
        {LESSONS.map(({ title, text, panel }, i) => (
          <Box component="li" key={title} sx={{ listStyle: 'none' }}>
            <Typography variant="subtitle2" component="h3">
              {title}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {text}
            </Typography>
            {panel && (
              <Button
                size="small"
                sx={{ mt: 0.5, ml: -0.5 }}
                onClick={() =>
                  window.dispatchEvent(new CustomEvent('cutline-panel', { detail: panel }))
                }
              >
                {`Open ${labelOf(panel)}`}
              </Button>
            )}
            {i < LESSONS.length - 1 && (
              <Box sx={{ borderBottom: '1px solid', borderColor: 'divider', mt: 2 }} />
            )}
          </Box>
        ))}
      </Stack>
    </Box>
  );
}
