import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { NATIVE_PAGE_RUNTIME_SCRIPT } from '../../../services/nativeRuntime/pageRuntime.ts';
import {
  parseSceneNodeSizeRequest,
  parseSceneNodeSizeResult,
} from '../../../services/nativeRuntime/sceneNodeSize.ts';

function read(
  nodes: readonly { name: string; width: string; height: string }[],
  nodeName = 'Text',
  trees = 1,
) {
  const document = {
    querySelectorAll(selector: string) {
      assert.equal(
        selector,
        '[role="main"][aria-label="Canvas"] [role="tree"][aria-label="Canvas scene"]',
      );
      return Array.from({ length: trees }, () => ({
        querySelectorAll(query: string) {
          assert.equal(query, '[role="treeitem"][aria-label]');
          return nodes.map((node) => ({
            getAttribute(attribute: string) {
              assert.equal(attribute, 'aria-label');
              return node.name;
            },
            style: {
              width: node.width,
              height: node.height,
              transform: 'rotate(45deg) scale(2)',
            },
            getBoundingClientRect() {
              throw new Error('Screen AABB must not substitute for local size');
            },
          }));
        },
      }));
    },
  };
  return parseSceneNodeSizeResult(
    runInNewContext(
      `(function() { ${NATIVE_PAGE_RUNTIME_SCRIPT} })('scene-node-local-size', payload)`,
      {
        document,
        payload: parseSceneNodeSizeRequest({ nodeName }),
      },
    ),
  );
}

test('public scene size preserves fractional local dimensions through rotation and zoom', () => {
  const result = read([{ name: 'Text', width: '42.125px', height: '19.25px' }]);
  assert.equal(result.nodeName, 'Text');
  assert.deepEqual(result.size, { width: 42.125, height: 19.25 });
});

test('empty text retains a zero local extent and missing nodes remain unmaterialized', () => {
  assert.deepEqual(
    read([{ name: 'Text', width: '0px', height: '19px' }]).size,
    { width: 0, height: 19 },
  );
  assert.equal(read([]).size, null);
  assert.equal(read([], 'Text', 0).size, null);
});

test('public scene size fails closed for ambiguous or malformed geometry', () => {
  assert.throws(
    () =>
      read([
        { name: 'Text', width: '10px', height: '20px' },
        { name: 'Text', width: '30px', height: '40px' },
      ]),
    /Ambiguous Canvas scene node/,
  );
  assert.throws(() => read([], 'Text', 2), /exactly one named Canvas scene/);
  assert.throws(
    () => read([{ name: 'Text', width: '', height: '19px' }]),
    /finite local width/,
  );
  assert.throws(
    () =>
      parseSceneNodeSizeResult({
        kind: 'scene-node-local-size',
        nodeName: 'Text',
        size: { width: Infinity, height: 19 },
      }),
    /finite nonnegative/,
  );
});
