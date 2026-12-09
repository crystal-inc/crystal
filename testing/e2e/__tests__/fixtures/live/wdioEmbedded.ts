import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { config as targetConfig } from '../../../config/targets/macosEmbedded.ts';

const fixtureRoot = fileURLToPath(new URL('.', import.meta.url));

export const config: WebdriverIO.Config = {
  ...targetConfig,
  specs: [resolve(fixtureRoot, 'failingEmbedded.e2e.ts')],
  suites: {},
};
