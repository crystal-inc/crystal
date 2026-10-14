import { afterAll, describe, expect, it } from 'vitest';
import { captureDomSnapshot } from '../src/dom-snapshot';
import { closeBrowser, evaluateClosure, openPage } from './_chromium';

const base = {
  maxNodes: 1000,
  maxHeight: 20_000,
  maxDepth: 64,
  maxSnapshotBytes: 5_000_000,
  stateKey: '__t',
};
const HTML = `<body style="margin:0">
  <div style="height:300px"></div>
  <section id="card" style="margin-left:40px;width:200px;height:120px;background:rgb(255,0,0)">
    <button style="margin:10px;width:80px;height:30px">Go</button>
  </section>
  <div data-crystal-capture-ignore style="position:fixed;inset:0"><b>overlay</b></div>
</body>`;

afterAll(closeBrowser);

describe('captureDomSnapshot', () => {
  it('captures from body by default and skips ignored subtrees', async () => {
    const page = await openPage(HTML);
    const snap = await evaluateClosure(page, captureDomSnapshot, base);
    expect(snap.width).toBe(800);
    expect(snap.layers.some((l) => l.text?.characters === 'overlay')).toBe(false);
  });

  it('captures a sub-element relative to its own box', async () => {
    const page = await openPage(HTML);
    await page.evaluate(() => {
      (globalThis as Record<string, unknown>).__root = document.getElementById('card');
    });
    const snap = await evaluateClosure(page, captureDomSnapshot, { ...base, rootKey: '__root' });
    expect(snap.width).toBe(200);
    expect(snap.height).toBe(120);
    const root = snap.layers.find((l) => l.parent === -1)!;
    expect(root.rect).toMatchObject({ x: 0, y: 0, width: 200, height: 120 });
    const button = snap.layers.find(
      (l) => l.name.toLowerCase().includes('button') || l.text?.characters === 'Go',
    );
    expect(button!.rect.x).toBeGreaterThanOrEqual(10);
    expect(button!.rect.y).toBeLessThan(120);
    // Text runs are measured from glyph ranges, not element boxes; same origin.
    const label = snap.layers.find((l) => l.text?.characters === 'Go')!;
    expect(label.rect.x).toBeGreaterThanOrEqual(10);
    expect(label.rect.y).toBeGreaterThanOrEqual(10);
    expect(label.rect.y).toBeLessThan(120);
  });

  it('rejects a detached root instead of capturing the body', async () => {
    const page = await openPage(HTML);
    await page.evaluate(() => {
      const el = document.getElementById('card')!;
      el.remove();
      (globalThis as Record<string, unknown>).__root = el;
    });
    await expect(
      evaluateClosure(page, captureDomSnapshot, { ...base, rootKey: '__root' }),
    ).rejects.toThrow('CRYSTAL_CAPTURE_ROOT_DETACHED');
  });
});
