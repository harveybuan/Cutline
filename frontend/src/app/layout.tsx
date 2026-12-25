import type { ReactNode } from 'react';

import '@fontsource-variable/public-sans';

import { AppRouterCacheProvider } from '@mui/material-nextjs/v15-appRouter';

import { Look } from 'src/ui/look';

export const metadata = { title: 'Cutline', icons: { icon: '/cutline.svg' } };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppRouterCacheProvider>
          <Look>{children}</Look>
        </AppRouterCacheProvider>
      </body>
    </html>
  );
}
