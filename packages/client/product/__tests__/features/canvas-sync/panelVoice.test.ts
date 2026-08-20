/**
 * Which VOICE Crystal's Sync panel speaks in.
 *
 * `@repo/canvas-sync` words every loss once and hands the sentence to both
 * surfaces, so the surface's only remaining decision is which of the two
 * readings it is asking for. That decision is an ARGUMENT, which is the quiet
 * kind of mistake: a wrong voice type-checks, ships, and renders a fluent
 * sentence that names the wrong file. The plugin's panel carried exactly that
 * bug — it reported refusals it had produced itself as having happened "in the
 * paired file" — and nothing failed, because nothing was asking.
 *
 * A rendering test would be the better instrument and is deliberately not what
 * this is: reaching a pairing that HOLDS a write refusal means standing up the
 * local bridge, a client, a pairing and a refused write, and this pin is not a
 * stand-in for that coverage. It is the cheap half — the half that makes an
 * edit to the voice fail something instead of nothing. The sentences themselves
 * are pinned per voice in `@repo/canvas-sync`'s `losses.test.ts`, and the
 * plugin's call site is pinned end to end in its `outboundWrite.test.ts`.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function panelSource(): string {
  return readFileSync(
    fileURLToPath(new URL('../../../src/features/canvas-sync/CanvasSyncPanel.tsx', import.meta.url)),
    'utf8',
  );
}

describe("Crystal's Sync panel", () => {
  it('asks for the document voice, because it is reading about the other side', () => {
    // A write refusal is always the client's: Crystal sends the change and the
    // client is the side that could not apply it. So from this panel the
    // refusal genuinely happened elsewhere, and 'document' is what says so.
    const source = panelSource();

    expect(source).toContain("describeWriteRefusal(refusal, 'document')");
    expect(source).not.toContain("describeWriteRefusal(refusal, 'client')");
  });

  it('speaks in ONE voice throughout, so no two sentences disagree', () => {
    // Every voiced call on this surface is the same voice. A panel mixing them
    // would describe one pairing from two points of view in adjacent lines,
    // which is the failure the shared wording exists to prevent.
    const source = panelSource();
    const voiced = [...source.matchAll(/describe[A-Za-z]+\([^)]*?'(document|client)'\s*\)/g)];

    expect(voiced.length).toBeGreaterThan(0);
    expect([...new Set(voiced.map((match) => match[1]))]).toEqual(['document']);
  });
});
