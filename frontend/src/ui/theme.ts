// How Cutline looks: one dark theme, dense enough for an editor.
import type {} from '@mui/material/themeCssVarsAugmentation';

import { createTheme } from '@mui/material/styles';

declare module '@mui/material/Button' {
  interface ButtonPropsVariantOverrides {
    /** A tinted button, for a choice that is switched on. */
    soft: true;
  }
}

/** A see-through colour from one of the theme's channels, such as `primary.mainChannel`. */
export const tint = (channel: string, strength: number) => `rgba(${channel} / ${strength})`;

const line = (strength: number) => tint('148 160 173', strength);
const surface = '#1C2026';
const mint = { light: '#8AF2CE', main: '#5BE5B4', dark: '#35B48F', contrastText: '#0C231A' };
/** Messages: a deep background with pale text in the same colour. */
const notes = {
  success: { ground: '#0B5A44', text: '#D6FAD9', icon: '#79E892' },
  info: { ground: '#0A3560', text: '#D0F6FB', icon: '#6BE3F0' },
  warning: { ground: '#6E4206', text: '#FFF1CC', icon: '#FFD36B' },
  error: { ground: '#74111C', text: '#FFE5DB', icon: '#FFA98A' },
};

export const theme = createTheme({
  cssVariables: true,
  palette: {
    mode: 'dark',
    primary: mint,
    secondary: { light: '#C28BFA', main: '#8F3FF7', dark: '#5A22B5', contrastText: '#FFFFFF' },
    info: { main: '#12B4D6' },
    success: { main: '#2BC266' },
    warning: { main: '#FFAE12' },
    error: { main: '#FF5A3C' },
    background: { default: '#111419', paper: surface },
    text: { primary: '#FFFFFF', secondary: '#94A0AD', disabled: '#66747F' },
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
      styleOverrides: { body: { letterSpacing: 0 }, input: { letterSpacing: 'inherit' } },
    },
    MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
    MuiStack: { defaultProps: { useFlexGap: true } },
    MuiTooltip: {
      styleOverrides: { tooltip: { backgroundColor: '#3A424C', fontSize: 11, lineHeight: 1.5 } },
    },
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
                color: t.vars.palette.primary.light,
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
          backgroundColor: '#262B32',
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
          '&.Mui-selected:hover, &.Mui-selected.Mui-focusVisible': { backgroundColor: line(0.24) },
        },
      },
    },
    MuiInputBase: { styleOverrides: { input: { fontSize: 15, lineHeight: '24px' } } },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          '&:hover:not(.Mui-focused, .Mui-error, .Mui-disabled) .MuiOutlinedInput-notchedOutline': {
            borderColor: line(0.45),
          },
        },
        input: { height: 'auto', padding: '16px 14px' },
        inputSizeSmall: { padding: '8px 14px' },
        inputMultiline: { padding: 0 },
        notchedOutline: { borderColor: line(0.2) },
      },
    },
    MuiInputLabel: { styleOverrides: { root: { fontSize: 15 }, shrink: { fontWeight: 600 } } },
    MuiFormHelperText: { styleOverrides: { root: { margin: '8px 0 0', lineHeight: 1.5 } } },
    MuiSelect: { styleOverrides: { icon: { color: 'inherit', opacity: 0.6 } } },
    MuiSlider: {
      styleOverrides: {
        sizeSmall: { height: 4 },
        track: { border: 0 },
        rail: { opacity: 0.12, backgroundColor: '#94A0AD' },
        thumb: {
          color: '#FFFFFF',
          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.3)',
          '&::before': { boxShadow: 'none' },
        },
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: {
          variants: Object.entries(notes).map(([severity, { ground, text, icon }]) => ({
            props: { severity: severity as keyof typeof notes },
            style: {
              color: text,
              backgroundColor: ground,
              '& .MuiAlert-icon': { color: icon },
            },
          })),
        },
        icon: { opacity: 1 },
      },
    },
  },
});
