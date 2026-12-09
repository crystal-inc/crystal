import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { runCheck, type CheckIO } from '../../src/cli/main';

const fixture = fileURLToPath(
  new URL('./fixtures/samplePlugin.ts', import.meta.url),
);

function io(): { io: CheckIO; out: string[]; json: Record<string, unknown> } {
  const out: string[] = [];
  const json: Record<string, unknown> = {};
  return {
    out,
    json,
    io: {
      readFile: (p) => readFileSync(p, 'utf8'),
      write: (l) => out.push(l),
      writeJson: (p, d) => {
        json[p] = d;
      },
    },
  };
}

describe('runCheck', () => {
  it('prints a per-host report and exits 0 by default', () => {
    const { io: h, out } = io();
    const code = runCheck([fixture], h);
    expect(code).toBe(0);
    const text = out.join('\n');
    expect(text).toContain('figma');
    expect(text).toContain('penpot');
    expect(text.toLowerCase()).toContain('unavailable'); // deferred boolean operation
  });

  it('writes compat-report.json when --json is given', () => {
    const { io: h, json } = io();
    runCheck([fixture, '--json', 'compat-report.json'], h);
    expect(json['compat-report.json']).toBeDefined();
  });

  it('exits 2 with a usage message when no file is given', () => {
    const { io: h, out } = io();
    expect(runCheck([], h)).toBe(2);
    expect(out.join('\n').toLowerCase()).toContain('usage');
  });

  it('--strict fails this fixture because its deferred boolean operation is unavailable on every host', () => {
    const { io: h } = io();
    expect(runCheck([fixture, '--strict'], h)).toBe(1);
  });
});
