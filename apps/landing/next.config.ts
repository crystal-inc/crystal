import createMDX from '@next/mdx';
import remarkGfm from 'remark-gfm';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  pageExtensions: ['js', 'jsx', 'mdx', 'ts', 'tsx'],
  // Workspace packages ship raw TypeScript source (see their package.json
  // `exports`), so Next compiles them like app code.
  transpilePackages: ['@repo/ui-kit', '@repo/paint', '@repo/shared'],
};

const withMDX = createMDX({
  options: {
    remarkPlugins: [remarkGfm],
  },
});

export default withMDX(nextConfig);
