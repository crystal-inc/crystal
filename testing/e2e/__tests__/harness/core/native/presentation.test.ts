import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertVisibleNativeDocument,
  isCurrentScenePresented,
  isNewScenePresentedAfterReload,
} from '../../../../harness/core/native/presentation.ts';

test('a hidden native document fails with an actionable screen precondition', () => {
  assert.throws(
    () =>
      assertVisibleNativeDocument({
        visibilityState: 'hidden',
        hasFocus: false,
      }),
    /Unlock.*foreground/,
  );
  assertVisibleNativeDocument({ visibilityState: 'visible', hasFocus: true });
});

test("only the current native scene's real presentation is sufficient", () => {
  assert.equal(
    isCurrentScenePresented({
      hostInstance: '1',
      sceneGeneration: '6',
      presentedSceneGeneration: null,
    }),
    false,
  );
  assert.equal(
    isCurrentScenePresented({
      hostInstance: '1',
      sceneGeneration: '6',
      presentedSceneGeneration: '5',
    }),
    false,
  );
  assert.equal(
    isCurrentScenePresented({
      hostInstance: '1',
      sceneGeneration: '6',
      presentedSceneGeneration: '6',
    }),
    true,
  );
  assert.equal(
    isCurrentScenePresented({
      hostInstance: '1',
      sceneGeneration: '0',
      presentedSceneGeneration: '0',
    }),
    false,
  );
  assert.equal(
    isCurrentScenePresented({
      hostInstance: '1',
      sceneGeneration: '6',
      presentedSceneGeneration: '7',
    }),
    false,
  );
});

test('reload rejects the previously presented native scene even when its pixels match', () => {
  const saved = {
    hostInstance: '7',
    sceneGeneration: '9007199254740993',
    presentedSceneGeneration: '9007199254740993',
  };
  assert.equal(isCurrentScenePresented(saved), true);
  assert.equal(isNewScenePresentedAfterReload(saved, { ...saved }), false);
  assert.equal(
    isNewScenePresentedAfterReload(saved, {
      ...saved,
      sceneGeneration: '9007199254740992',
      presentedSceneGeneration: '9007199254740992',
    }),
    false,
  );
  assert.equal(
    isNewScenePresentedAfterReload(saved, {
      ...saved,
      sceneGeneration: '9007199254740994',
      presentedSceneGeneration: '9007199254740994',
    }),
    true,
  );
  assert.equal(
    isNewScenePresentedAfterReload(saved, {
      hostInstance: '8',
      sceneGeneration: '1',
      presentedSceneGeneration: '1',
    }),
    true,
  );
  assert.equal(
    isNewScenePresentedAfterReload(saved, {
      hostInstance: '8',
      sceneGeneration: '1',
      presentedSceneGeneration: null,
    }),
    false,
  );
});
