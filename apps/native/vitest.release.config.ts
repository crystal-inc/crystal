import { defineConfig } from 'vitest/config';

// Release tooling has no renderer dependency; keep its checks runnable before WASM is built.
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      '__tests__/nativeLifecycle.test.ts',
      '__tests__/releaseProgress.test.ts',
      '__tests__/distributeMacos.test.ts',
      '__tests__/macosSigning.test.ts',
      '__tests__/credentialSigning.test.ts',
      '__tests__/prepareLocalAi.test.ts',
      '__tests__/releaseArtifacts.test.ts',
      '__tests__/releaseCli.test.ts',
      '__tests__/updaterSigning.test.ts',
      '__tests__/createMacosUpdaterArchive.test.ts',
      '__tests__/buildMacosDmg.test.ts',
      '__tests__/notarizeMacosArtifact.test.ts',
    ],
  },
});
