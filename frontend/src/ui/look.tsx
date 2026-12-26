'use client';

import type { ReactNode } from 'react';

import { useEffect } from 'react';

import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';

import { themeFor } from './theme';
import { useAppearance, restoreAppearance } from './appearance';

/** The theme of the chosen look. */
export function useLook() {
  const wishes = useAppearance();
  const { look } = wishes;
  const bright = useMediaQuery('(prefers-color-scheme: light)');
  return themeFor(look === 'auto' ? (bright ? 'light' : 'darkest') : look, wishes);
}

export function Look({ children }: { children: ReactNode }) {
  useEffect(() => void restoreAppearance(), []);
  return (
    <ThemeProvider theme={useLook()}>
      <CssBaseline enableColorScheme />
      {children}
    </ThemeProvider>
  );
}
