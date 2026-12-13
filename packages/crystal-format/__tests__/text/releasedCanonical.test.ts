import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { documentEquals } from '../../src/model/document';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

// Canonical `.crystal` text written by the 1.0.0 printer (see canonical.json beside it).
// Files, geometry requests and stored captures carry this text between released clients
// and the current reader and printer, so both must keep it exactly.
const DIR = new URL(
  '../../../../testing/compatibility/releases/1.0.0/crystal/',
  import.meta.url,
);
const released = readFileSync(new URL('canonical.crystal', DIR), 'utf8');
const record = JSON.parse(
  readFileSync(new URL('canonical.json', DIR), 'utf8'),
) as { sha256: string };

describe('canonical text written by the 1.0.0 printer', () => {
  it('is the recorded capture', () => {
    expect(createHash('sha256').update(released).digest('hex')).toBe(
      record.sha256,
    );
  });

  it('reads strictly and prints back byte for byte', () => {
    const result = parse(released, { mode: 'strict' });
    expect(result.diagnostics).toEqual([]);
    expect(print(result.doc)).toBe(released);
  });

  it('means the same to the agent dialect', () => {
    for (const mode of ['strict', 'lenient'] as const) {
      const v1 = parse(released, { mode });
      const agent = parse(released, { mode, dialect: 'agent' });
      expect(agent.diagnostics).toEqual(v1.diagnostics);
      expect(documentEquals(agent.doc, v1.doc)).toBe(true);
    }
  });

  // The released strings include `'`, `"`, `\`, control characters, `<` / `>` and non-ASCII,
  // which decide whether the agent syntax may print a value as `'…'`.
  it('reads back through the dialect when spelled in the agent syntax', () => {
    const doc = parse(released, { mode: 'strict' }).doc;
    for (const inlineReferences of [false, true]) {
      const spelled = print(doc, { agentSyntax: 'css', inlineReferences });
      const read = parse(spelled, {
        mode: 'strict',
        dialect: 'agent',
        sourceDocuments: [doc],
      });
      expect(read.diagnostics).toEqual([]);
      expect(documentEquals(read.doc, doc)).toBe(true);
    }
  });
});
