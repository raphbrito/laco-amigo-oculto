import type { NextConfig } from 'next';
const pages = process.env.LACO_PAGES === '1';
const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(pages && {
    output: 'export',
    basePath: process.env.LACO_BASE_PATH || '',
    trailingSlash: true,
  }),
};
export default nextConfig;
