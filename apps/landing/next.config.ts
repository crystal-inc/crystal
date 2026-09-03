import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Workspace packages ship raw TypeScript source (see their package.json
  // `exports`), so Next compiles them like app code.
  transpilePackages: ['@repo/ui-kit', '@repo/paint', '@repo/shared'],
};

export default nextConfig;
