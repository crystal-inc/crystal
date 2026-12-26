import { describe, expect, it } from 'vitest';
import { listScriptIds, loadScriptFile } from '../../src/script/scriptCatalog';

describe('listScriptIds', () => {
  it('returns every committed script id, sorted', () => {
    const ids = listScriptIds();
    expect(ids).toEqual([...ids].sort());
    expect(ids).toEqual(
      expect.arrayContaining([
        'delete-one',
        'depart-remove',
        'drag-all',
        'drag-many',
        'drag-one',
        'draw-rect',
        'flex-edit',
        'hover',
        'idle',
        'live-programs',
        'marquee',
        'open-file',
        'pan',
        'resize',
        'rotate',
        'undo-all',
        'undo-with-tokens',
        'variant-edit',
        'zoom',
      ]),
    );
    expect(ids).toHaveLength(19);
  });
});

describe('loadScriptFile', () => {
  it('loads a real committed script by id', () => {
    const script = loadScriptFile('hover');
    expect(script.id).toBe('hover');
    expect(Array.isArray(script.steps)).toBe(true);
    expect(script.steps.length).toBeGreaterThan(0);
  });

  it('throws naming known scripts when the id has no committed file', () => {
    expect(() => loadScriptFile('does-not-exist')).toThrow(
      /no script "does-not-exist\.json"/,
    );
    expect(() => loadScriptFile('does-not-exist')).toThrow(/known scripts: /);
  });
});
