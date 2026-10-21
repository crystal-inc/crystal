import assert from 'node:assert/strict';
import test from 'node:test';
import {
  layerWindowFixture,
  uiRoots,
} from '../../harness/editor/_layerWindowFixture.ts';
import {
  LAYER_WINDOW_BODY,
  parseLayerWindowRequest,
  parseLayerWindowResult,
} from '../../../services/nativeRuntime/layerWindow.ts';

const request = {
  treeName: 'Main layers',
  scrollTop: null,
  alignPosition: null,
};

test('named window returns only fully visible controls, excluding virtual overscan', () => {
  const f = layerWindowFixture(uiRoots(35));
  assert.deepEqual(
    f.read().rows.map((row) => row.position),
    [1, 2, 3, 4],
  );
  const shifted = f.operation({ ...request, scrollTop: 37.5 }).window;
  assert.deepEqual(
    shifted.rows.map((row) => row.position),
    [3, 4, 5],
  );
  assert.equal(shifted.nextScrollTop, 120);
});

test('UI-derived next offset handles viewport smaller than two rows without skipping', () => {
  const f = layerWindowFixture(uiRoots(35), { height: 50 });
  assert.equal(f.read().nextScrollTop, 30);
  assert.deepEqual(
    f
      .operation({ ...request, scrollTop: 30 })
      .window.rows.map((row) => row.position),
    [2],
  );
});

test('align operation addresses only an already mounted public ordinal', () => {
  const f = layerWindowFixture(uiRoots(35));
  const result = f.operation({ ...request, alignPosition: 4 });
  assert.equal(result.window.scrollTop, 90);
  assert.equal(result.window.rows[0]?.position, 4);
  assert.throws(
    () => f.operation({ ...request, alignPosition: 35 }),
    /not mounted/,
  );
});

test('too-small row viewport is explicit and never a missing layer verdict', () => {
  const f = layerWindowFixture(uiRoots(35), { height: 20 });
  assert.throws(() => f.read(), /too small to fully expose/);
});

test('window operation is fixed data-only UI reading and scrolling', () => {
  assert.doesNotMatch(
    LAYER_WINDOW_BODY,
    /\.click\(|\.focus\(|getState\(|selectNode|sceneGraph/,
  );
  const f = layerWindowFixture(uiRoots(2));
  assert.throws(
    () =>
      f.operation({
        ...request,
        treeName: 'Main layers"; throw new Error("injected")',
      }),
    /Expected exactly one named layer tree/,
  );
});

test('protocol rejects malformed requests and excess authority-bearing fields', () => {
  assert.deepEqual(parseLayerWindowRequest(request), request);
  for (const value of [
    null,
    {},
    { ...request, scrollTop: NaN },
    { ...request, scrollTop: -1 },
    { ...request, alignPosition: 1.5 },
    { ...request, scrollTop: 0, alignPosition: 2 },
    { ...request, selectNode: 'private-id' },
  ]) {
    assert.throws(
      () => parseLayerWindowRequest(value),
      /layer window protocol/,
    );
  }
});

test('protocol validates every returned row and disclosure point', () => {
  const f = layerWindowFixture(uiRoots(2));
  const result = f.operation(request);
  assert.deepEqual(parseLayerWindowResult(result), result);
  for (const row of [
    { ...result.window.rows[0], position: 1.5 },
    { ...result.window.rows[0], selected: 'true' },
    { ...result.window.rows[0], disclosure: { x: 2, y: 0.5 } },
    { ...result.window.rows[0], nodeId: 'private-id' },
  ]) {
    assert.throws(() =>
      parseLayerWindowResult({
        ...result,
        window: { ...result.window, rows: [row] },
      }),
    );
  }
});
