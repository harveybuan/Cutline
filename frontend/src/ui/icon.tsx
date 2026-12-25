import type { SxProps, Theme } from '@mui/material/styles';

import Box from '@mui/material/Box';

import icons from './icons';

export type IconName = keyof typeof icons;

/** One of the icons that ship with the app. It takes the colour of the text around it. */
export function Icon({
  icon,
  width = 20,
  sx,
}: {
  icon: IconName;
  width?: number;
  sx?: SxProps<Theme>;
}) {
  return (
    <Box
      component="svg"
      viewBox="0 0 24 24"
      width={width}
      height={width}
      aria-hidden
      sx={[{ display: 'inline-block', flexShrink: 0 }, ...(Array.isArray(sx) ? sx : [sx])]}
      // Only what scripts/icons.mjs copied from the icon package.
      dangerouslySetInnerHTML={{ __html: icons[icon] }}
    />
  );
}
