// How Cutline looks: dense enough for an editor, in three shades from nearly black to light.
import type {} from '@mui/material/themeCssVarsAugmentation';

import type { Theme } from '@mui/material/styles';
import type { Accent, Appearance } from './appearance';

import { createTheme } from '@mui/material/styles';

declare module '@mui/material/Button' {
  interface ButtonPropsVariantOverrides {
    /** A tinted button, for a choice that is switched on. */
    soft: true;
  }
}

/** A see-through colour from one of the theme's channels, such as `primary.mainChannel`. */
export const tint = (channel: string, strength: number) => `rgba(${channel} / ${strength})`;

type Shades = {
  mode: 'dark' | 'light';
  ground: string;
  surface: string;
  /** Menus lie above the page. */
  raised: string;
  tooltip: string;
  text: string;
  quiet: string;
  off: string;
  primary: { light: string; main: string; dark: string; contrastText: string };
  /** Text in the main colour on a tint of it. */
  soft: string;
  thumb: string;
  /** Messages: a ground, and text and an icon in the same colour. */
  notes: Record<'success' | 'info' | 'warning' | 'error', [string, string, string]>;
};
const mint = { light: '#8AF2CE', main: '#5BE5B4', dark: '#35B48F', contrastText: '#0C231A' };
const deep: Shades['notes'] = {
  success: ['#0B5A44', '#D6FAD9', '#79E892'],
  info: ['#0A3560', '#D0F6FB', '#6BE3F0'],
  warning: ['#6E4206', '#FFF1CC', '#FFD36B'],
  error: ['#74111C', '#FFE5DB', '#FFA98A'],
};
const SHADES: Record<'darkest' | 'dark' | 'light', Shades> = {
  darkest: {
    mode: 'dark',
    ground: '#111419',
    surface: '#1C2026',
    raised: '#262B32',
    tooltip: '#3A424C',
    text: '#FFFFFF',
    quiet: '#94A0AD',
    off: '#66747F',
    primary: mint,
    soft: mint.light,
    thumb: '#FFFFFF',
    notes: deep,
  },
  dark: {
    mode: 'dark',
    ground: '#262B31',
    surface: '#343A42',
    raised: '#414852',
    tooltip: '#525B66',
    text: '#FFFFFF',
    quiet: '#B4BEC8',
    off: '#84909B',
    primary: mint,
    soft: mint.light,
    thumb: '#FFFFFF',
    notes: deep,
  },
  light: {
    mode: 'light',
    ground: '#DFE3E7',
    surface: '#F6F7F9',
    raised: '#FFFFFF',
    tooltip: '#3A424C',
    text: '#161B21',
    quiet: '#55616D',
    off: '#8B96A1',
    primary: { light: '#2BA57D', main: '#0B7D5A', dark: '#075C42', contrastText: '#FFFFFF' },
    soft: '#075C42',
    thumb: '#FFFFFF',
    notes: {
      success: ['#D3F5DF', '#0B4A33', '#0B7D5A'],
      info: ['#D3EEF8', '#0A3560', '#0B6E9C'],
      warning: ['#FFEFC7', '#5A3603', '#A86400'],
      error: ['#FFDFD8', '#74111C', '#C42B1C'],
    },
  },
};

const NO_TIME = {
  shortest: 0,
  shorter: 0,
  short: 0,
  standard: 0,
  complex: 0,
  enteringScreen: 0,
  leavingScreen: 0,
};
function build(
  shades: Shades,
  { contrast, motion, tips }: Pick<Appearance, 'contrast' | 'motion' | 'tips'>
) {
  const { mode, ground, surface, raised, text, quiet, off, primary, notes } = shades;
  const rest = mode === 'dark' ? '148 160 173' : '70 84 98';
  const line = (strength: number) => tint(rest, Math.min(1, contrast ? strength * 2 : strength));
  return createTheme({
    cssVariables: true,
    palette: {
      mode,
      primary,
      secondary: { light: '#C28BFA', main: '#8F3FF7', dark: '#5A22B5', contrastText: '#FFFFFF' },
      info: { main: '#12B4D6' },
      success: { main: '#2BC266' },
      warning: { main: '#FFAE12' },
      error: { main: '#FF5A3C' },
      background: { default: ground, paper: surface },
      text: { primary: text, secondary: quiet, disabled: off },
      divider: line(0.2),
      action: {
        hover: line(0.08),
        selected: line(0.16),
        focus: line(0.24),
        disabled: line(0.8),
        disabledBackground: line(0.24),
      },
    },
    shape: { borderRadius: 8 },
    ...(!motion && { transitions: { create: () => 'none', duration: NO_TIME } }),
    typography: {
      fontFamily: '"Public Sans Variable", -apple-system, "Helvetica Neue", Arial, sans-serif',
      h5: { fontSize: 20, fontWeight: 700, lineHeight: 1.5 },
      h6: { fontSize: 18, fontWeight: 600, lineHeight: 1.55 },
      subtitle2: { fontSize: 14, fontWeight: 600, lineHeight: 1.57, letterSpacing: 0 },
      body1: { letterSpacing: 0 },
      body2: { fontSize: 14, lineHeight: 1.57, letterSpacing: 0 },
      caption: { fontSize: 12, lineHeight: 1.5, letterSpacing: 0 },
      button: { fontWeight: 700, letterSpacing: 0, textTransform: 'none' },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          ...(!motion && {
            '*, *::before, *::after': {
              animationDuration: '0s !important',
              transitionDuration: '0s !important',
              scrollBehavior: 'auto !important',
            },
          }),
          body: { letterSpacing: 0 },
          input: { letterSpacing: 'inherit' },
          // A browser draws these in a font of its own.
          'button, select, textarea': { fontFamily: 'inherit' },
        },
      },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiStack: { defaultProps: { useFlexGap: true } },
      MuiTooltip: {
        defaultProps: {
          // Only words, so a click goes to what lies under them.
          disableInteractive: true,
          ...(!tips && {
            disableHoverListener: true,
            disableFocusListener: true,
            disableTouchListener: true,
          }),
        },
        styleOverrides: {
          tooltip: { backgroundColor: shades.tooltip, fontSize: 11, lineHeight: 1.5 },
        },
      },
      MuiButtonBase: { styleOverrides: { root: { fontFamily: 'inherit' } } },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: {
            minHeight: 36,
            padding: '6px 12px',
            lineHeight: '24px',
            variants: [
              { props: { variant: 'text' }, style: { padding: '6px 8px' } },
              { props: { variant: 'outlined' }, style: { padding: '2px 12px' } },
              {
                props: { variant: 'outlined', color: 'inherit' },
                style: { borderColor: line(0.32) },
              },
              {
                props: { size: 'small' },
                style: { minHeight: 30, padding: '4px 8px', fontSize: 13, lineHeight: 1.69 },
              },
              { props: { size: 'small', variant: 'text' }, style: { padding: 4 } },
              { props: { size: 'small', variant: 'outlined' }, style: { padding: '0 8px' } },
              {
                props: { variant: 'soft' },
                style: ({ theme: t }) => ({
                  color: shades.soft,
                  backgroundColor: tint(t.vars.palette.primary.mainChannel, 0.16),
                  '&:hover': { backgroundColor: tint(t.vars.palette.primary.mainChannel, 0.28) },
                }),
              },
            ],
          },
        },
      },
      MuiToggleButtonGroup: {
        styleOverrides: { root: { gap: 4, padding: 4, border: '1px solid ' + line(0.16) } },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            padding: 7,
            fontWeight: 600,
            lineHeight: '24px',
            // The group draws one outline around all of its choices.
            '&.MuiToggleButtonGroup-grouped': { margin: 0, border: 0, borderRadius: 8 },
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: { borderRadius: 16, boxShadow: '0 32px 80px rgba(0, 0, 0, 0.45)' },
        },
      },
      MuiDialogTitle: { styleOverrides: { root: { padding: 24 } } },
      MuiBackdrop: {
        styleOverrides: {
          root: { '&:not(.MuiBackdrop-invisible)': { backgroundColor: 'rgba(17, 20, 25, 0.6)' } },
        },
      },
      MuiMenu: {
        styleOverrides: {
          paper: {
            padding: 4,
            borderRadius: 10,
            backgroundColor: raised,
            boxShadow: '0 16px 40px rgba(0, 0, 0, 0.4)',
          },
          list: { padding: 0 },
        },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            padding: '6px 8px',
            borderRadius: 6,
            fontSize: 14,
            lineHeight: '22px',
            '&.Mui-selected': { fontWeight: 600, backgroundColor: line(0.16) },
            '&.Mui-selected:hover, &.Mui-selected.Mui-focusVisible': {
              backgroundColor: line(0.24),
            },
          },
        },
      },
      // The size is on the root, so that a field can be given another one.
      MuiInputBase: {
        styleOverrides: {
          root: { fontSize: 15, lineHeight: '24px' },
          input: { lineHeight: 'inherit' },
          sizeSmall: { fontSize: 13, lineHeight: '20px' },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            '&:hover:not(.Mui-focused, .Mui-error, .Mui-disabled) .MuiOutlinedInput-notchedOutline':
              {
                borderColor: line(0.45),
              },
          },
          // Small fields are as dense as the panels around them.
          sizeSmall: {
            '& .MuiOutlinedInput-notchedOutline': { padding: '0 4px' },
            '& .MuiOutlinedInput-notchedOutline > legend': { fontSize: '0.85em' },
          },
          input: { height: 'auto', padding: '16px 14px' },
          inputSizeSmall: { padding: '6px 10px' },
          multiline: { '&.MuiInputBase-sizeSmall': { padding: '6px 10px' } },
          inputMultiline: { padding: 0 },
          notchedOutline: { borderColor: line(0.2) },
        },
      },
      MuiAutocomplete: {
        styleOverrides: {
          // As high as the other small fields, with its text where theirs is.
          inputRoot: {
            '&.MuiOutlinedInput-root.MuiInputBase-sizeSmall': {
              paddingTop: 3.5,
              paddingBottom: 3.5,
              paddingLeft: 2,
            },
          },
        },
      },
      MuiInputLabel: {
        styleOverrides: {
          root: { fontSize: 15 },
          shrink: { fontWeight: 600 },
          sizeSmall: {
            fontSize: 13,
            lineHeight: '20px',
            '&.MuiInputLabel-outlined': { transform: 'translate(10px, 6px)' },
            // 11 pixels: three quarters of 13 cannot be read well.
            '&.MuiInputLabel-outlined.MuiInputLabel-shrink': {
              transform: 'translate(10px, -9px) scale(0.85)',
              maxWidth: 'calc(118% - 24px)',
            },
          },
        },
      },
      MuiFormControlLabel: {
        styleOverrides: {
          root: {
            // The drawn switch, not the room around it, starts at the margin.
            '&:has(> .MuiSwitch-sizeSmall)': { marginLeft: -4 },
          },
          label: { fontSize: 13 },
        },
      },
      MuiFormHelperText: { styleOverrides: { root: { margin: '8px 0 0', lineHeight: 1.5 } } },
      MuiSelect: { styleOverrides: { icon: { color: 'inherit', opacity: 0.6 } } },
      MuiSlider: {
        styleOverrides: {
          sizeSmall: { height: 4 },
          track: { border: 0 },
          rail: { opacity: 0.12, backgroundColor: quiet },
          thumb: {
            color: shades.thumb,
            boxShadow: '0 1px 3px rgba(0, 0, 0, 0.3)',
            '&::before': { boxShadow: 'none' },
          },
        },
      },
      MuiAlert: {
        styleOverrides: {
          root: {
            variants: Object.entries(notes).map(([severity, [behind, words, icon]]) => ({
              props: { severity: severity as keyof typeof notes },
              style: {
                color: words,
                backgroundColor: behind,
                '& .MuiAlert-icon': { color: icon },
              },
            })),
          },
          icon: { opacity: 1 },
        },
      },
    },
  });
}
type Tone = Shades['primary'];
/** For the dark looks, and a deeper one that can be read on the light look. */
const TONES: Record<Accent, [Tone, Tone, string]> = {
  mint: [SHADES.darkest.primary, SHADES.light.primary, SHADES.light.soft],
  blue: [
    { light: '#9CCBFF', main: '#62AEFF', dark: '#3A83D1', contrastText: '#06203B' },
    { light: '#3C86D6', main: '#1763B0', dark: '#0E4680', contrastText: '#FFFFFF' },
    '#0E4680',
  ],
  violet: [
    { light: '#D3BEFF', main: '#B697FF', dark: '#8A67DD', contrastText: '#1E1040' },
    { light: '#8B63E0', main: '#6A3FC4', dark: '#4B2A92', contrastText: '#FFFFFF' },
    '#4B2A92',
  ],
  amber: [
    { light: '#FFDD8F', main: '#FFC24D', dark: '#D39520', contrastText: '#33230A' },
    { light: '#B9790F', main: '#8F5B00', dark: '#6A4300', contrastText: '#FFFFFF' },
    '#6A4300',
  ],
  coral: [
    { light: '#FFB5A6', main: '#FF8C75', dark: '#D9614A', contrastText: '#3A120A' },
    { light: '#DB5B45', main: '#B23A26', dark: '#85281A', contrastText: '#FFFFFF' },
    '#85281A',
  ],
};
type Wishes = Pick<Appearance, 'accent' | 'contrast' | 'motion' | 'tips'>;
const made = new Map<string, Theme>();
/** One theme for each set of wishes, made when it is first needed. */
export function themeFor(look: keyof typeof SHADES, wishes: Wishes): Theme {
  const { accent, contrast, motion, tips } = wishes;
  const name = [look, accent, contrast, motion, tips].join();
  const known = made.get(name);
  if (known) return known;
  const [dark, light, soft] = TONES[accent];
  const base = SHADES[look];
  const bright = base.mode === 'light';
  const strong = bright
    ? { text: '#000000', quiet: '#2F3943', off: '#5C6770' }
    : { text: '#FFFFFF', quiet: '#D5DCE3', off: '#A3AEB8' };
  const next = build(
    {
      ...base,
      ...(contrast && strong),
      primary: bright ? light : dark,
      soft: bright ? soft : dark.light,
    },
    { contrast, motion, tips }
  );
  made.set(name, next);
  return next;
}
