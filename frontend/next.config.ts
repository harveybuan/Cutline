import type { NextConfig } from 'next';

import { resolve } from 'node:path';

const config: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  devIndicators: false,
  experimental: { cpus: 3 },
  webpack(config) {
    config.resolve.symlinks = false;
    // How elements are made is set in tsconfig.json, so files compiled before a change are of no use.
    if (typeof config.cache === 'object')
      config.cache.buildDependencies = {
        ...config.cache.buildDependencies,
        tsconfig: [resolve('tsconfig.json')],
      };
    return config;
  },
};
export default config;
