import { configureExecution } from '../../../harness/core/runtime/execution.ts';
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from '../../../config/executionProfile.ts';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { _setGlobal } from '@wdio/globals';
import { createTeamsRectangle } from '../../../harness/teams/catalog.ts';
import {
  readTeamsCanvasReadiness,
  waitForTeamsCanvasReady,
} from '../../../harness/teams/canvasReadiness.ts';
import {
  WEB_TARGET,
  configureTarget,
} from '../../../harness/core/runtime/target.ts';
import {
  WEB_CHROMIUM_PROFILE,
  configureAutomationProfile,
} from '../../../harness/core/runtime/automationProfile.ts';

const ready = {
  renderer: 'WASM',
  connecting: false,
  paused: false,
  viewOnly: false,
  focused: true,
  focusedTag: 'CANVAS',
  shapesPressed: true,
  shapesOptionsOpen: false,
  bounds: { x: 0, y: 0, width: 1000, height: 800 },
  canvasHits: [true, true],
};

test('physical Teams creation waits for delayed hosted authority and renderer before selecting tools or sending a gesture', async () => {
  configureTarget(WEB_TARGET);
  configureAutomationProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  configureExecution(
    createExecutionContext(
      createTargetExecutionProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE, {
        deviceName: 'test',
        osVersion: 'test',
        execution: 'local',
      }),
    ),
  );
  let state = ready;
  let interactions = 0;
  let delayedChecks = 0;
  const states = [
    { ...ready, connecting: true },
    { ...ready, paused: true },
    { ...ready, viewOnly: true },
    { ...ready, renderer: 'missing' },
    { ...ready, bounds: { ...ready.bounds, width: 0 } },
  ];
  _setGlobal(
    'browser',
    {
      async execute() {
        return state;
      },
      async waitUntil(check: () => Promise<boolean>) {
        for (const delayed of states) {
          state = delayed;
          delayedChecks++;
          assert.equal(await check(), false);
          assert.equal(
            interactions,
            0,
            'no tool selection or physical input while readiness is delayed',
          );
        }
        state = ready;
        assert.equal(await check(), true);
      },
      $() {
        interactions++;
        throw new Error('ready-authoring-started');
      },
      $$() {
        interactions++;
        throw new Error('ready-authoring-started');
      },
      async performActions() {
        interactions++;
        throw new Error('premature gesture');
      },
    },
    false,
  );
  await assert.rejects(
    createTeamsRectangle('Readiness sentinel'),
    /ready-authoring-started/,
  );
  assert.equal(delayedChecks, states.length);
  assert.equal(
    interactions,
    1,
    'authoring can begin once the public readiness preconditions hold',
  );
});

test('physical canvas readiness requires focus and both exposed endpoints after tool selection', async () => {
  let state = ready;
  const driver = {
    async execute() {
      return state;
    },
    async waitUntil(check: () => Promise<boolean>) {
      for (const delayed of [
        { ...ready, focused: false },
        { ...ready, canvasHits: [false, true] },
        { ...ready, canvasHits: [true, false] },
      ]) {
        state = delayed;
        assert.equal(await check(), false);
      }
      state = ready;
      assert.equal(await check(), true);
    },
  };
  await waitForTeamsCanvasReady(driver as unknown as WebdriverIO.Browser, {
    renderer: 'WASM',
    points: [
      { x: 400, y: 280 },
      { x: 600, y: 440 },
    ],
  });
});

test('explicit native canvas focus still permits deliberate read-only input tests', async () => {
  const driver = {
    async execute() {
      return { ...ready, viewOnly: true };
    },
    async waitUntil(check: () => Promise<boolean>) {
      assert.equal(await check(), true);
    },
  };
  await waitForTeamsCanvasReady(driver as unknown as WebdriverIO.Browser, {
    renderer: 'WASM',
    points: [{ x: 400, y: 280 }],
    requireEditAuthority: false,
  });
});

test('readiness diagnostics retain only bounded public state, never notice text or field contents', async () => {
  const sensitive = 'private-content-must-not-be-recorded';
  const canvas = { getBoundingClientRect: () => ready.bounds };
  const document = {
    querySelectorAll: () => [
      { textContent: `Connecting to verify this file ${sensitive}` },
    ],
    querySelector(selector: string) {
      if (selector === 'canvas') return canvas;
      if (selector.startsWith('output'))
        return { getAttribute: () => 'Canvas renderer: Metal' };
      return null;
    },
    hasFocus: () => true,
    activeElement: { tagName: 'INPUT', value: sensitive },
    elementFromPoint: (x: number) => (x < 500 ? canvas : null),
  };
  const driver = {
    async execute(read: (...args: never[]) => unknown, points: unknown) {
      return runInNewContext(`(${read.toString()})(points)`, {
        document,
        points,
      });
    },
  };
  const state = await readTeamsCanvasReadiness(
    driver as unknown as WebdriverIO.Browser,
    [
      { x: 400, y: 280 },
      { x: 600, y: 440 },
    ],
  );
  assert.equal(state.connecting, true);
  assert.equal(state.renderer, 'Metal');
  assert.equal(state.focusedTag, 'INPUT');
  assert.equal(state.canvasHits[0], true);
  assert.equal(state.canvasHits[1], false);
  assert.ok(!JSON.stringify(state).includes(sensitive));
});
