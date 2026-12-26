import type { NextConfig } from 'next';
const config: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  devIndicators: false,
  experimental: { cpus: 3 },
  webpack(config) {
    config.resolve.symlinks = false;
    return config;
  },
};
export default config;
