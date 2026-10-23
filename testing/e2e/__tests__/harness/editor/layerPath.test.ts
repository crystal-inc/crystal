// Bounded public UI viewport fixtures; no app or scene model.
import test from 'node:test';
import type { LayerWindow } from '../../../services/nativeRuntime/layerWindow.ts';
type UiRow = { name: string; level: number; expanded?: boolean };
import assert from 'node:assert/strict';
import {
  resolveLayerPath as resolvePath,
  resolveLayerPaths,
  ResolutionError,
} from '../../../harness/editor/layerPath.ts';

const row = (name: string, level = 1, expanded?: boolean) => ({
  name,
  level,
  expanded,
});
const roots = (count: number) =>
  Array.from({ length: count }, (_, i) => row(`Root ${i + 1}`));

function viewport(
  definitions: readonly UiRow[],
  { height = 90, overscan = 1, start = 0 } = {},
) {
  const state = { definitions: [...definitions], top: start, height, overscan };
  const calls = { reads: 0, scrolls: [] as number[] };
  const capture = (): LayerWindow => {
    const count = state.definitions.length;
    const start = Math.max(0, Math.floor(state.top / 30) - state.overscan);
    const end = Math.min(
      count,
      Math.ceil((state.top + state.height) / 30) + state.overscan,
    );
    return {
      nextScrollTop: Math.min(
        Math.max(0, count * 30 - state.height),
        state.top + state.height * 0.75,
      ),
      scrollTop: state.top,
      clientHeight: state.height,
      scrollHeight: Math.max(state.height, count * 30),
      rows: state.definitions.slice(start, end).map((item, i) => ({
        ...item,
        expanded: item.expanded ?? null,
        selected: false,
        disclosure: null,
        position: start + i + 1,
        setSize: count,
      })),
    };
  };
  const adapter = {
    async readWindow() {
      calls.reads++;
      return capture();
    },
    async scrollTo(offset: number) {
      calls.scrolls.push(offset);
      state.top = Math.max(
        0,
        Math.min(
          offset,
          Math.max(0, state.definitions.length * 30 - state.height),
        ),
      );
    },
  };
  return { adapter, state, calls, capture };
}

async function rejectsCode(action: () => Promise<unknown>, code: string) {
  await assert.rejects(action, (error) => {
    assert.ok(error instanceof ResolutionError);
    assert.equal(error.code, code);
    return true;
  });
}

test('F1 shape: target outside mounted 1–29 of 35 is found and its window restored', async () => {
  const data = roots(35);
  data[34] = row('AL Plain Frame');
  const v = viewport(data, { height: 390, overscan: 16 });
  assert.equal(v.capture().rows.at(-1)!.position, 29);
  const result = await resolvePath(v.adapter, ['AL Plain Frame']);
  assert.equal(result.kind, 'found');
  assert.equal(result.row.position, 35);
  assert.ok(v.capture().rows.some((r) => r.position === 35));
  assert.ok(v.calls.scrolls.some((offset) => offset > 0));
});

test('validates fresh scroll-returned windows without a second transport read', async () => {
  const v = viewport([
    row('Parent', 1, true),
    ...roots(24).map((item) => ({ ...item, level: 2 })),
  ]);
  const result = await resolvePath(
    {
      readWindow: v.adapter.readWindow,
      async scrollTo(offset) {
        await v.adapter.scrollTo(offset);
        return v.capture();
      },
    },
    ['Parent', 'Root 24'],
  );
  assert.equal(result.row.position, 25);
  assert.equal(
    v.calls.reads,
    0,
    'the returned UI observation is already the read',
  );
  assert.ok(v.capture().rows.some((item) => item.position === 25));
});

test('a delayed scroll-returned window is freshly retried instead of cached', async () => {
  const v = viewport(roots(20), { start: 300 });
  const result = await resolvePath(
    {
      readWindow: v.adapter.readWindow,
      async scrollTo(offset) {
        const previous = v.capture();
        await v.adapter.scrollTo(offset);
        return previous;
      },
    },
    ['Root 15'],
  );
  assert.equal(result.row.position, 15);
  assert.ok(
    v.calls.reads > 0,
    'old scroll metrics and missing restored target require fresh reads',
  );
});

test('observes the final virtual row when scroll metrics settle before mounted content', async () => {
  const v = viewport(roots(37), { height: 579, overscan: 0 });
  let delayed = true;
  const result = await resolvePath(
    {
      readWindow: v.adapter.readWindow,
      async scrollTo(offset) {
        await v.adapter.scrollTo(offset);
        const window = v.capture();
        if (
          delayed &&
          window.scrollTop === window.scrollHeight - window.clientHeight
        ) {
          delayed = false;
          return {
            ...window,
            nextScrollTop: null,
            rows: window.rows.slice(0, -1),
          };
        }
        return window;
      },
    },
    ['Root 37'],
  );
  assert.equal(result.row.position, 37);
});

test('a changed ancestor in a scroll-returned window is rejected before returning a child', async () => {
  const v = viewport([
    row('Parent', 1, true),
    ...roots(24).map((item) => ({ ...item, level: 2 })),
  ]);
  await rejectsCode(
    () =>
      resolvePath(
        {
          readWindow: v.adapter.readWindow,
          async scrollTo(offset) {
            if (offset > 400)
              v.state.definitions[0] = row('Renamed parent', 1, true);
            await v.adapter.scrollTo(offset);
            return v.capture();
          },
        },
        ['Parent', 'Root 24'],
      ),
    'STRUCTURE_CHANGED',
  );
});

test('returns to an early match after scanning later windows to establish uniqueness', async () => {
  const v = viewport(roots(40), { start: 600 });
  const result = await resolvePath(v.adapter, ['Root 2']);
  assert.equal(result.row.position, 2);
  assert.equal(v.state.top, 0);
  assert.ok(v.calls.scrolls.some((offset) => offset > 500));
});

test('same child names are resolved by full ancestry after parent leaves the window', async () => {
  const definitions = [
    row('Other', 1, true),
    row('Repeated', 2),
    row('Wanted', 1, true),
    ...roots(22).map((r) => ({ ...r, level: 2 })),
    row('Nested', 2, true),
    row('Repeated', 3),
    row('Repeated', 2),
  ];
  const v = viewport(definitions, { overscan: 0 });
  const result = await resolvePath(v.adapter, ['Wanted', 'Repeated']);
  assert.equal(result.row.position, definitions.length);
  assert.ok(!v.capture().rows.some((r) => r.name === 'Wanted'));
});

test('overlapping windows do not count one path as two matches', async () => {
  const v = viewport(roots(60), { height: 120, overscan: 8 });
  const result = await resolvePath(v.adapter, ['Root 17']);
  assert.equal(result.row.position, 17);
});

test('identical full paths in separate branches are ambiguous', async () => {
  const v = viewport([
    row('Parent', 1, true),
    row('Child', 2),
    ...roots(12),
    row('Parent', 1, true),
    row('Child', 2),
  ]);
  await rejectsCode(
    () => resolvePath(v.adapter, ['Parent', 'Child']),
    'AMBIGUOUS_PATH',
  );
});

test('identical siblings in one parent are ambiguous', async () => {
  const v = viewport([
    row('Parent', 1, true),
    row('Child', 2),
    row('Child', 2),
  ]);
  await rejectsCode(
    () => resolvePath(v.adapter, ['Parent', 'Child']),
    'AMBIGUOUS_PATH',
  );
});

test('duplicate root names do not prevent a unique complete deeper path', async () => {
  const v = viewport([
    row('Parent', 1, true),
    row('Other', 2),
    row('Parent', 1, true),
    row('Wanted', 2),
  ]);
  const result = await resolvePath(v.adapter, ['Parent', 'Wanted']);
  assert.equal(result.kind, 'found');
  assert.equal(result.row.position, 4);
});

test('returns the exact collapsed prefix without expanding or selecting', async () => {
  const definitions = [...roots(18), row('A', 1, true), row('B', 2, false)];
  const original = structuredClone(definitions);
  const v = viewport(definitions);
  const result = await resolvePath(v.adapter, ['A', 'B', 'C']);
  assert.equal(result.kind, 'expand');
  assert.deepEqual(result.path, ['A', 'B']);
  assert.equal(result.row.position, 20);
  assert.deepEqual(v.state.definitions, original);
  assert.ok(v.capture().rows.some((r) => r.position === result.row.position));
});

test('a collapsed competing prefix must be expanded before claiming one visible result unique', async () => {
  const v = viewport([row('A', 1, true), row('B', 2), row('A', 1, false)]);
  const result = await resolvePath(v.adapter, ['A', 'B']);
  assert.equal(result.kind, 'expand');
  assert.equal(result.row.position, 3);
});

test('multiple blocked matching prefixes fail conservatively rather than choose one', async () => {
  const v = viewport([row('A', 1, false), row('A', 1, false)]);
  await rejectsCode(
    () => resolvePath(v.adapter, ['A', 'B']),
    'AMBIGUOUS_PREFIX',
  );
});

test('missing child never falls through to an equal name in the next parent', async () => {
  const v = viewport([
    row('A', 1, true),
    row('Other', 2),
    row('B', 1, true),
    row('Wanted', 2),
  ]);
  await rejectsCode(() => resolvePath(v.adapter, ['A', 'Wanted']), 'NOT_FOUND');
});

test('empty and exhausted trees report not found', async () => {
  for (const definitions of [[], roots(12)]) {
    const v = viewport(definitions);
    await rejectsCode(() => resolvePath(v.adapter, ['Missing']), 'NOT_FOUND');
  }
});

test('one delayed public window after each scroll is retried within the limit', async () => {
  const v = viewport(roots(20));
  const originalScroll = v.adapter.scrollTo;
  const originalRead = v.adapter.readWindow;
  let stale: LayerWindow | undefined;
  v.adapter.scrollTo = async (offset) => {
    stale = v.capture();
    await originalScroll(offset);
  };
  v.adapter.readWindow = async () => {
    if (stale) {
      const previous = stale;
      stale = undefined;
      return previous;
    }
    return originalRead();
  };
  assert.equal((await resolvePath(v.adapter, ['Root 15'])).row.position, 15);
});

test('accepted scroll that never moves fails after bounded observations', async () => {
  const v = viewport(roots(20));
  v.adapter.scrollTo = async (offset) => {
    v.calls.scrolls.push(offset);
  };
  await rejectsCode(
    () => resolvePath(v.adapter, ['Root 20']),
    'SCROLL_NO_PROGRESS',
  );
  assert.equal(v.calls.reads, 4);
});

test('changing offset with permanently stale rows fails at scroll end, never a false result', async () => {
  const v = viewport(roots(20));
  const originalRows = v.capture().rows;
  v.adapter.readWindow = async () => {
    v.calls.reads++;
    return { ...v.capture(), rows: originalRows };
  };
  await rejectsCode(
    () => resolvePath(v.adapter, ['Root 20']),
    'INCOMPLETE_TREE',
  );
  assert.ok(v.calls.reads <= 30);
});

test('a missing interval of rows fails rather than guessing unknown ancestry', async () => {
  const v = viewport(roots(20), { overscan: 0 });
  const originalScroll = v.adapter.scrollTo;
  v.adapter.scrollTo = (offset) =>
    originalScroll(offset === 0 ? 0 : offset + 400);
  await rejectsCode(() => resolvePath(v.adapter, ['Root 20']), 'WINDOW_GAP');
});

test('growth of the rendered tree during scrolling is detected', async () => {
  const v = viewport(roots(20));
  const originalScroll = v.adapter.scrollTo;
  v.adapter.scrollTo = async (offset) => {
    if (offset > 0) v.state.definitions.push(row('Added'));
    await originalScroll(offset);
  };
  await rejectsCode(
    () => resolvePath(v.adapter, ['Root 20']),
    'STRUCTURE_CHANGED',
  );
});

test('same-size rename in overlap detects structural drift', async () => {
  const v = viewport(roots(20));
  const originalScroll = v.adapter.scrollTo;
  v.adapter.scrollTo = async (offset) => {
    if (offset > 0) v.state.definitions[2] = row('Replaced');
    await originalScroll(offset);
  };
  await rejectsCode(
    () => resolvePath(v.adapter, ['Root 20']),
    'STRUCTURE_CHANGED',
  );
});

test('same-size replacement when restoring a found row is detected', async () => {
  const v = viewport(roots(20));
  const originalScroll = v.adapter.scrollTo;
  let departed = false;
  v.adapter.scrollTo = async (offset) => {
    if (offset > 0) departed = true;
    if (offset === 0 && departed) v.state.definitions[0] = row('Replacement');
    await originalScroll(offset);
  };
  await rejectsCode(
    () => resolvePath(v.adapter, ['Root 1']),
    'STRUCTURE_CHANGED',
  );
});

test('a renamed ancestor outside child viewport is re-observed before returning its path', async () => {
  const v = viewport([
    row('Parent', 1, true),
    ...roots(24).map((r) => ({ ...r, level: 2 })),
    row('Wanted', 2),
  ]);
  const originalScroll = v.adapter.scrollTo;
  v.adapter.scrollTo = async (offset) => {
    if (offset > 400) v.state.definitions[0] = row('Renamed parent', 1, true);
    await originalScroll(offset);
  };
  await rejectsCode(
    () => resolvePath(v.adapter, ['Parent', 'Wanted']),
    'STRUCTURE_CHANGED',
  );
});

test('a failed return scroll cannot yield a stale early-row descriptor', async () => {
  const v = viewport(roots(20));
  const originalScroll = v.adapter.scrollTo;
  let departed = false;
  v.adapter.scrollTo = async (offset) => {
    if (offset === 0 && departed) return;
    if (offset > 0) departed = true;
    await originalScroll(offset);
  };
  await rejectsCode(
    () => resolvePath(v.adapter, ['Root 1']),
    'ROW_NOT_RESTORED',
  );
});

test('caller can expand a returned prefix, then resolve anew without retained cache', async () => {
  const v = viewport([...roots(12), row('Parent', 1, false)]);
  const first = await resolvePath(v.adapter, ['Parent', 'Child']);
  assert.equal(first.kind, 'expand');
  v.state.definitions[12] = row('Parent', 1, true);
  v.state.definitions.push(row('Child', 2));
  const second = await resolvePath(v.adapter, ['Parent', 'Child']);
  assert.equal(second.kind, 'found');
  assert.equal(second.row.position, 14);
});

test('viewport resize is explicit instead of reusing an obsolete offset', async () => {
  const v = viewport(roots(20));
  const originalScroll = v.adapter.scrollTo;
  v.adapter.scrollTo = async (offset) => {
    if (offset > 0) v.state.height = 120;
    await originalScroll(offset);
  };
  await rejectsCode(
    () => resolvePath(v.adapter, ['Root 20']),
    'VIEWPORT_CHANGED',
  );
});

test('scan budget is finite even for a valid progressing list', async () => {
  const v = viewport(roots(100));
  await rejectsCode(
    () => resolvePath(v.adapter, ['Root 100'], { maxWindows: 2 }),
    'SCAN_LIMIT',
  );
  assert.ok(v.calls.scrolls.length <= 3);
});

test('invalid path and skipped ancestor levels fail explicitly', async () => {
  const v = viewport([row('Root'), row('Grandchild', 3)]);
  await rejectsCode(() => resolvePath(v.adapter, []), 'INVALID_PATH');
  await rejectsCode(
    () => resolvePath(v.adapter, ['Grandchild']),
    'INVALID_HIERARCHY',
  );
});

test('bounded cross-check: all 45 paths in four distinct viewport/overscan layouts', async () => {
  const definitions = Array.from({ length: 15 }, (_, i) => [
    row(`Parent ${i}`, 1, true),
    row('Repeated', 2),
    row('Other', 2),
  ]).flat();
  for (const settings of [
    { height: 30, overscan: 0 },
    { height: 95, overscan: 0 },
    { height: 120, overscan: 4 },
    { height: 390, overscan: 16 },
  ]) {
    for (let parent = 0; parent < 15; parent++) {
      for (const child of [undefined, 'Repeated', 'Other']) {
        const path = child ? [`Parent ${parent}`, child] : [`Parent ${parent}`];
        const v = viewport(definitions, settings);
        const result = await resolvePath(v.adapter, path);
        assert.equal(result.kind, 'found');
        assert.equal(
          result.row.position,
          parent * 3 + (child === 'Repeated' ? 2 : child === 'Other' ? 3 : 1),
        );
        assert.deepEqual(result.path, path);
        assert.ok(
          v.capture().rows.some((r) => r.position === result.row.position),
        );
      }
    }
  }
});

test('batch paths retain exact repeated ancestry, input order and shared-window ordinal deduplication', async () => {
  const v = viewport([
    row('A', 1, true),
    row('Repeated', 2),
    ...roots(12),
    row('B', 1, true),
    row('Repeated', 2),
  ]);
  const results = await resolveLayerPaths(v.adapter, [
    ['B', 'Repeated'],
    ['A', 'Repeated'],
    ['B', 'Repeated'],
  ]);
  assert.deepEqual(
    results.map((result) => result.row.position),
    [16, 2, 16],
  );
  v.state.definitions = [
    row('B', 1, true),
    row('Repeated', 2),
    ...roots(12),
    row('A', 1, true),
    row('Repeated', 2),
  ];
  const fresh = await resolveLayerPaths(v.adapter, [
    ['B', 'Repeated'],
    ['A', 'Repeated'],
  ]);
  assert.deepEqual(
    fresh.map((result) => result.row.position),
    [2, 16],
  );
});

test('batch paths reject an ambiguous member and same-size lineage drift instead of mixing snapshots', async () => {
  const ambiguous = viewport([
    row('A', 1, true),
    row('Repeated', 2),
    row('A', 1, true),
    row('Repeated', 2),
    row('Other'),
  ]);
  await rejectsCode(
    () => resolveLayerPaths(ambiguous.adapter, [['Other'], ['A', 'Repeated']]),
    'AMBIGUOUS_PATH',
  );
  const v = viewport([
    row('Parent', 1, true),
    ...roots(24).map((item) => ({ ...item, level: 2 })),
    row('Other'),
  ]);
  const scroll = v.adapter.scrollTo;
  v.adapter.scrollTo = async (offset) => {
    if (offset > 400) v.state.definitions[0] = row('Renamed parent', 1, true);
    await scroll(offset);
  };
  await rejectsCode(
    () => resolveLayerPaths(v.adapter, [['Other'], ['Parent', 'Root 24']]),
    'STRUCTURE_CHANGED',
  );
});
