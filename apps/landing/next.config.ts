import createMDX from '@next/mdx';
import { MDX_OPTIONS } from './src/lib/mdx/options.mjs';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  pageExtensions: ['js', 'jsx', 'mdx', 'ts', 'tsx'],
  // Workspace packages ship raw TypeScript source (see their package.json
  // `exports`), so Next compiles them like app code.
  transpilePackages: ['@repo/ui-kit', '@repo/shared'],
  // Metadata in <head> for every reader, never streamed into <body>:
  // crawlers and audits ignore a canonical, hreflang or description there,
  // and every page's metadata is a dictionary lookup, so waiting costs nothing.
  htmlLimitedBots: /.*/,
};

const withMDX = createMDX({ options: MDX_OPTIONS });

export default withMDX(nextConfig);
