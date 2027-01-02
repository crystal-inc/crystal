import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import createRenderCore from '../dist/render_core.js';

test('built WASM exposes the surfaceless text measurement contract', async () => {
  const core = await createRenderCore({
    wasmBinary: readFileSync(
      new URL('../dist/render_core.wasm', import.meta.url),
    ),
  });

  for (const name of [
    '_export_take_geometry',
    '_measure_register_font',
    '_measure_text_layout_metrics',
    '_measure_text_layout_metrics_len',
    '_measure_text_layout_snapshot',
    '_measure_text_layout_snapshot_len',
    '_measure_text_layout_outlines',
    '_measure_text_layout_outlines_len',
  ]) {
    assert.equal(
      typeof core[name],
      'function',
      `${name} must be exported to JavaScript`,
    );
  }
});
