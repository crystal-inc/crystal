/** Renders the paired timing comment for perf-pr.yml's `timing` job. Plain node, no product. */
import { readFileSync, writeFileSync } from 'node:fs';

import { renderTimingComment, type TimingRun } from '../src/ci/timingComment';
import { readUntrustedTiming } from '../src/ci/untrustedResults';
import { parseRenderTimingArgs, USAGE } from '../src/cli/renderTimingArgs';

function readSide(timing: string, release: string): TimingRun {
  const read = (path: string) =>
    readUntrustedTiming(readFileSync(path, 'utf8'));
  return {
    timing: read(timing).timing,
    releaseTiming: read(release).releaseTiming,
  };
}

function main(): void {
  try {
    const args = parseRenderTimingArgs(process.argv.slice(2));
    if (args.help) {
      console.log(USAGE);
      return;
    }
    const { base, head, out } = args;
    const baseRelease = args['base-release'];
    const headRelease = args['head-release'];
    if (!base || !head || !baseRelease || !headRelease || !out)
      throw new Error('every path is required');
    writeFileSync(
      out,
      renderTimingComment(
        readSide(base, baseRelease),
        readSide(head, headRelease),
      ),
      'utf8',
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    console.error(`\n${USAGE}`);
    process.exitCode = 1;
  }
}

main();
