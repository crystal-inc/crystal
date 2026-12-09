import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { config as targetConfig } from '../../../config/targets/macos.ts';

const fixtureRoot = fileURLToPath(new URL('.', import.meta.url));

export const config: WebdriverIO.Config = {
  ...targetConfig,
  specs: [resolve(fixtureRoot, 'passingMac2.e2e.ts')],
  suites: {},
};
