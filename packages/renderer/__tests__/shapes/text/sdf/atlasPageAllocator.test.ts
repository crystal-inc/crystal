import { describe, it, expect } from 'vitest';
import { AtlasPageAllocator } from '../../../../src/shapes/text/sdf/atlasPageAllocator';

describe('AtlasPageAllocator', () => {
  it('places the first cell at (0, 0) on page 0', () => {
    const a = new AtlasPageAllocator({ pageWidth: 1024, pageHeight: 1024, padding: 0 });
    const r = a.allocCell(40, 60);
    expect(r).toEqual({ pageIndex: 0, x: 0, y: 0, width: 40, height: 60 });
    expect(a.pageCount).toBe(1);
  });

  it('advances horizontally along the current row, respecting padding', () => {
    const a = new AtlasPageAllocator({ pageWidth: 1024, pageHeight: 1024, padding: 2 });
    const r1 = a.allocCell(40, 60);
    const r2 = a.allocCell(50, 30);
    const r3 = a.allocCell(20, 80);
    expect(r1).toEqual({ pageIndex: 0, x: 0, y: 0, width: 40, height: 60 });
    // x advances by previous width + padding
    expect(r2).toEqual({ pageIndex: 0, x: 42, y: 0, width: 50, height: 30 });
    expect(r3).toEqual({ pageIndex: 0, x: 94, y: 0, width: 20, height: 80 });
  });

  it('snapshot/restore rolls the cursor back, including page advances', () => {
    const a = new AtlasPageAllocator({ pageWidth: 100, pageHeight: 100, padding: 0 });
    a.allocCell(40, 40); // (0,0), cursorX=40
    const snap = a.snapshot();
    // Speculatively allocate more — advances the cursor and opens a new page.
    a.allocCell(40, 40); // (40,0)
    a.allocCell(90, 90); // wraps then overflows the page → page 1
    expect(a.pageCount).toBe(2);
    // Roll back: the next alloc lands exactly where the first speculative one
    // did, and pageCount returns to 1 — no leaked cells / phantom pages.
    a.restore(snap);
    expect(a.pageCount).toBe(1);
    expect(a.allocCell(40, 40)).toEqual({ pageIndex: 0, x: 40, y: 0, width: 40, height: 40 });
  });

  it('wraps to a new row when the next cell would exceed page width', () => {
    // pageWidth = 100 with no padding so we can hit the wrap deterministically.
    const a = new AtlasPageAllocator({ pageWidth: 100, pageHeight: 1024, padding: 0 });
    a.allocCell(60, 30); // (0, 0)
    a.allocCell(40, 50); // (60, 0) — fits exactly
    // 60+40 = 100, next cell of width 10 would push to 110: must wrap.
    // Wait — 60+40 = 100 exactly, so cursorX = 100. Next allocCell with width 10:
    // cursorX + width = 100 + 10 = 110 > 100 → wrap.
    const r = a.allocCell(10, 25);
    expect(r.pageIndex).toBe(0);
    expect(r.x).toBe(0);
    // Row height was max(30, 50) = 50, so new row starts at y=50.
    expect(r.y).toBe(50);
  });

  it('row height is the tallest glyph placed in the row', () => {
    const a = new AtlasPageAllocator({ pageWidth: 100, pageHeight: 1024, padding: 0 });
    a.allocCell(30, 10); // y=0, rowHeight=10
    a.allocCell(30, 40); // y=0, rowHeight=40 — taller wins
    a.allocCell(30, 20); // y=0, rowHeight stays 40
    // 30+30+30=90, next width 30 → 120 > 100 → wrap. new row at y=40.
    const r = a.allocCell(30, 5);
    expect(r.y).toBe(40);
  });

  it('opens a new page when a new row would exceed page height', () => {
    const a = new AtlasPageAllocator({ pageWidth: 100, pageHeight: 100, padding: 0 });
    a.allocCell(100, 60); // row 0, height 60
    // Next alloc requests 80x50 — pageWidth full, wrap to new row at y=60.
    // Row top 60 + height 50 = 110 > 100 → new page.
    const r = a.allocCell(80, 50);
    expect(r.pageIndex).toBe(1);
    expect(r.x).toBe(0);
    expect(r.y).toBe(0);
    expect(a.pageCount).toBe(2);
  });

  it('throws when a single glyph exceeds page dimensions', () => {
    const a = new AtlasPageAllocator({ pageWidth: 100, pageHeight: 100 });
    expect(() => a.allocCell(200, 50)).toThrow(/exceeds page/);
    expect(() => a.allocCell(50, 200)).toThrow(/exceeds page/);
  });

  it('throws on non-positive dimensions', () => {
    const a = new AtlasPageAllocator({ pageWidth: 100, pageHeight: 100 });
    expect(() => a.allocCell(0, 10)).toThrow(/positive/);
    expect(() => a.allocCell(10, 0)).toThrow(/positive/);
    expect(() => a.allocCell(-1, 10)).toThrow(/positive/);
  });

  it('throws on non-positive page sizes', () => {
    expect(() => new AtlasPageAllocator({ pageWidth: 0, pageHeight: 100 })).toThrow(/positive/);
    expect(() => new AtlasPageAllocator({ pageWidth: 100, pageHeight: 0 })).toThrow(/positive/);
  });

  it('defaults padding to 1 when omitted', () => {
    const a = new AtlasPageAllocator({ pageWidth: 1024, pageHeight: 1024 });
    a.allocCell(10, 10);
    const r = a.allocCell(10, 10);
    expect(r.x).toBe(11); // 10 + 1 padding
  });

  it('seekToNextPage closes the current page and forces the next alloc onto a fresh page', () => {
    const a = new AtlasPageAllocator({ pageWidth: 256, pageHeight: 256, padding: 0 });
    a.allocCell(50, 50); // page 0
    expect(a.pageCount).toBe(1);
    a.seekToNextPage();
    expect(a.pageCount).toBe(2);
    const r = a.allocCell(40, 30);
    expect(r.pageIndex).toBe(1);
    expect(r.x).toBe(0);
    expect(r.y).toBe(0);
  });

  it('pageCount starts at 1 and increments only after a new page is opened', () => {
    const a = new AtlasPageAllocator({ pageWidth: 100, pageHeight: 100, padding: 0 });
    expect(a.pageCount).toBe(1);
    a.allocCell(50, 50);
    expect(a.pageCount).toBe(1);
    a.allocCell(50, 60);
    expect(a.pageCount).toBe(1);
    // Fill remainder so the next alloc must hit page 2.
    a.allocCell(100, 40); // y=60, fits exactly
    // page is full: cursor at (100, 60), rowHeight=40, next alloc wraps then page 2.
    a.allocCell(10, 10);
    expect(a.pageCount).toBe(2);
  });
});
