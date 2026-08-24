import { resolve } from 'node:path';

import { repoRoot } from './paths.ts';

export const CRY205_PACKAGED_PROFILE = Object.freeze({
  productName: 'Crystal CRY-205 5205',
  bundleId: 'com.crystal.design.cry205',
  apiPort: 5205,
  runtimePort: 5206,
  appiumPort: 5207,
});

export function cry205PackagedAppPath(): string {
  return resolve(
    repoRoot,
    'apps/native/src-tauri/target/debug/bundle/macos/Crystal CRY-205 5205.app',
  );
}
