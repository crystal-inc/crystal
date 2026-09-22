import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readLiveRunConfiguration,
  assertVisibleNativeDocument,
  isCurrentScenePresented,
  isNewScenePresentedAfterReload,
} from '../../../harness/design-agent/liveRunConfiguration.ts';
import {
  EXPLICIT_ONLY_SPECS,
  executionForSpec,
  isSpecProfileEligible,
  resolveSpecSelection,
} from '../../../config/suites.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';

const env = {
  CRYSTAL_LIVE_AI: '1',
  CRYSTAL_LIVE_AI_APP_URL: 'http://localhost:5172',
  CRYSTAL_LIVE_AI_AUTH_ORIGIN: 'http://localhost:5556',
  CRYSTAL_LIVE_AI_LOGIN: 'isolated-test-user',
  CRYSTAL_LIVE_AI_PASSWORD: 'test-password-never-print',
};
const spec = 'specs/editor/design-agent/live-prompt-to-commit.e2e.ts';

test('live model execution requires explicit opt-in and complete test credentials', () => {
  assert.throws(() => readLiveRunConfiguration({}), /CRYSTAL_LIVE_AI=1/);
  for (const key of [
    'CRYSTAL_LIVE_AI_APP_URL',
    'CRYSTAL_LIVE_AI_AUTH_ORIGIN',
    'CRYSTAL_LIVE_AI_LOGIN',
    'CRYSTAL_LIVE_AI_PASSWORD',
  ]) {
    const incomplete: Record<string, string> = { ...env };
    delete incomplete[key];
    assert.throws(() => readLiveRunConfiguration(incomplete), new RegExp(key));
  }
});

test('live credentials are restricted to explicitly configured local test services', () => {
  for (const url of [
    'https://production.example',
    'http://localhost.example:5172',
    'http://user:secret@localhost:5172',
    'http://localhost:5172/?token=secret',
  ]) {
    assert.throws(
      () => readLiveRunConfiguration({ ...env, CRYSTAL_LIVE_AI_APP_URL: url }),
      /local test origin/,
    );
  }
  assert.throws(
    () =>
      readLiveRunConfiguration({
        ...env,
        CRYSTAL_LIVE_AI_AUTH_ORIGIN: 'http://localhost:5556/dex',
      }),
    /local test origin/,
  );
  const config = readLiveRunConfiguration(env);
  assert.equal(config.appOrigin, 'http://localhost:5172');
  assert.equal(config.authOrigin, 'http://localhost:5556');
  assert.equal(config.simplePrompt, 'create rect');
  assert.equal(config.complexPrompt, 'create Netflix-like app');
});

test('optional prompts preserve actual user text without placing it in navigation URLs', () => {
  const prompt =
    'Make a card with a heading and a button.\nUse generous spacing.';
  const config = readLiveRunConfiguration({
    ...env,
    CRYSTAL_LIVE_AI_COMPLEX_PROMPT: prompt,
  });
  assert.equal(config.complexPrompt, prompt);
  assert.equal(config.appOrigin, env.CRYSTAL_LIVE_AI_APP_URL);
  assert.throws(
    () =>
      readLiveRunConfiguration({ ...env, CRYSTAL_LIVE_AI_SIMPLE_PROMPT: '  ' }),
    /prompt/,
  );
});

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

test('the live provider gate is isolated and never selected by ordinary suites', () => {
  assert.ok(EXPLICIT_ONLY_SPECS.includes(spec));
  assert.equal(executionForSpec(spec), 'isolated');
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, spec),
    true,
  );
  assert.equal(
    isSpecProfileEligible(MACOS_TARGET, MACOS_MAC2_PROFILE, spec),
    false,
  );
  assert.deepEqual(
    resolveSpecSelection({ kind: 'spec', path: spec }, MACOS_TARGET),
    [spec],
  );
  for (const target of [MACOS_TARGET, WEB_TARGET]) {
    for (const name of ['full', 'editor'] as const) {
      assert.equal(
        resolveSpecSelection(
          { kind: 'suites', names: [name] },
          target,
        ).includes(spec),
        false,
      );
    }
  }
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
