import { describe, expect, it } from 'vitest';
import { OPTIONS as MAIN_OPTIONS, USAGE as MAIN_USAGE } from '../../src/cli/args';
import { OPTIONS as COMPARE_OPTIONS, USAGE as COMPARE_USAGE } from '../../src/cli/compareArgs';
import { OPTIONS as RECORD_BASELINE_OPTIONS, USAGE as RECORD_BASELINE_USAGE } from '../../src/cli/recordBaselineArgs';
import { OPTIONS as REDIFF_OPTIONS, USAGE as REDIFF_USAGE } from '../../src/cli/rediffArgs';

const CLIS = [
  { name: 'cli/main.ts', options: MAIN_OPTIONS, usage: MAIN_USAGE },
  { name: 'cli/compare.ts', options: COMPARE_OPTIONS, usage: COMPARE_USAGE },
  { name: 'cli/recordBaseline.ts', options: RECORD_BASELINE_OPTIONS, usage: RECORD_BASELINE_USAGE },
  { name: 'cli/rediffOpenPrs.ts', options: REDIFF_OPTIONS, usage: REDIFF_USAGE },
];

// Guards the gap parseArgs leaves open: it validates flags but generates no
// help text, so a hand-written USAGE string can silently drift from the
// options a CLI actually accepts.
describe('every declared parseArgs option is documented in its CLI USAGE', () => {
  for (const { name, options, usage } of CLIS) {
    it(name, () => {
      for (const key of Object.keys(options)) {
        // Word boundary, never `toContain`: a substring match lets the string
        // `--baselines-dir` stand as documentation for a key named `baseline`.
        expect(usage).toMatch(new RegExp(`--${key}(?![\\w-])`));
      }
    });
  }
});
