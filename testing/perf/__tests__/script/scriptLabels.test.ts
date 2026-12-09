import { describe, expect, it } from 'vitest';
import { listScriptIds } from '../../src/script/scriptCatalog';
import { SCRIPT_LABELS } from '../../src/script/scriptLabels';

describe('SCRIPT_LABELS', () => {
  it('has a non-empty, non-id plain-language entry for every committed script id', () => {
    for (const id of listScriptIds()) {
      const label = SCRIPT_LABELS[id];
      expect(label, `missing SCRIPT_LABELS entry for "${id}"`).toBeTypeOf(
        'string',
      );
      expect(label!.length).toBeGreaterThan(0);
      expect(label).not.toBe(id);
    }
  });

  it('carries no entry for an id that is not a committed script — the map cannot silently drift ahead of scripts/', () => {
    const ids = new Set(listScriptIds());
    for (const labelledId of Object.keys(SCRIPT_LABELS)) {
      expect(
        ids.has(labelledId),
        `SCRIPT_LABELS has "${labelledId}", which is not a committed script id`,
      ).toBe(true);
    }
  });

  it('states the settling CONSEQUENCE for the two camera-only scripts, not the wheel/pinch/drag gesture their ids name', () => {
    // The controller ruling this closes: `zoom` and `pan` are built entirely
    // from `camera` steps (one exact `setViewport` per step), never a routed
    // wheel/pinch/scroll event — see `runScript.ts`'s `runCamera` and the
    // package README's "Scenario scripts". The label has to say what the
    // script actually measures.
    for (const id of ['zoom', 'pan']) {
      expect(SCRIPT_LABELS[id]!.toLowerCase()).toContain('settl');
    }
  });
});
