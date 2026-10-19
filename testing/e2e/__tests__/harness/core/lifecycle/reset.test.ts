import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { _setGlobal } from '@wdio/globals';
import {
  prepareScenarioWithRecovery,
  parseResetStatus,
  readResetStatus,
  runCheapScenarioReset,
} from '../../../../harness/core/lifecycle/reset.ts';
import { prepareScenarioLabel } from '../../../../harness/core/lifecycle/scenario.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../../harness/core/runtime/automationProfile.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../../harness/core/runtime/target.ts';
import { noopInput } from '../input/_fakeInput.ts';
import { webNameSelector } from '../accessibility/_fakeAccessibility.ts';

describe('scenario reset lifecycle', () => {
  it('uses cold boot when no reset control exists', async () => {
    const calls: string[] = [];
    const mode = await prepareScenarioWithRecovery({
      tryCheap: async () => false,
      cold: async () => {
        calls.push('cold');
      },
      recover: async () => {
        calls.push('unexpected recovery');
      },
    });
    assert.equal(mode, 'cold');
    assert.deepEqual(calls, ['cold']);
  });

  it('performs one dedicated recovery when cold boot preparation fails', async () => {
    let coldCalls = 0;
    let recoveryCalls = 0;
    const mode = await prepareScenarioWithRecovery({
      tryCheap: async () => false,
      cold: async () => {
        coldCalls += 1;
        throw new Error('cold reset stalled');
      },
      recover: async () => {
        recoveryCalls += 1;
      },
    });
    assert.equal(mode, 'recovery');
    assert.equal(coldCalls, 1);
    assert.equal(recoveryCalls, 1);
  });

  it('uses cheap reset without cold boot when the control is ready', async () => {
    let coldCalls = 0;
    const mode = await prepareScenarioWithRecovery({
      tryCheap: async () => true,
      cold: async () => {
        coldCalls += 1;
      },
      recover: async () => {
        coldCalls += 100;
      },
    });
    assert.equal(mode, 'cheap');
    assert.equal(coldCalls, 0);
  });

  it('performs exactly one dedicated recovery after cheap reset failure', async () => {
    let coldCalls = 0;
    let recoveryCalls = 0;
    let observedFailure: unknown;
    const mode = await prepareScenarioWithRecovery({
      tryCheap: async () => {
        throw new Error('reset failed');
      },
      onCheapFailure(error) {
        observedFailure = error;
      },
      cold: async () => {
        coldCalls += 1;
      },
      recover: async () => {
        recoveryCalls += 1;
      },
    });
    assert.equal(mode, 'recovery');
    assert.equal(coldCalls, 0);
    assert.equal(recoveryCalls, 1);
    assert.match(String(observedFailure), /reset failed/);
  });

  it('does not fall back to cold after a failed dedicated recovery', async () => {
    let coldCalls = 0;
    let recoveryCalls = 0;
    await assert.rejects(
      prepareScenarioWithRecovery({
        tryCheap: async () => {
          throw new Error('reset failed');
        },
        cold: async () => {
          coldCalls += 1;
        },
        recover: async () => {
          recoveryCalls += 1;
          throw new Error('recovery failed');
        },
      }),
      /recovery failed/,
    );
    assert.equal(coldCalls, 0);
    assert.equal(recoveryCalls, 1);
  });

  it('parses the accessible ready report and keeps stable labels', () => {
    const report = parseResetStatus(
      JSON.stringify({
        state: 'ready',
        scenarioId: 'empty',
        viewport: { x: 275, y: -140, scale: 0.125 },
        sessionStorage: 'clear',
        generation: 4,
        bootId: 'boot-1',
        engineId: 'engine-1',
        timings: { renderer: 2 },
      }),
    );
    assert.equal(report.state, 'ready');
    if (report.state !== 'ready') assert.fail('expected ready report');
    assert.deepEqual(report.viewport, { x: 275, y: -140, scale: 0.125 });
    assert.equal(prepareScenarioLabel('empty'), 'Prepare E2E scenario: empty');
    assert.equal(
      prepareScenarioLabel('component-instance-property-overrides'),
      'Prepare E2E scenario: component-instance-property-overrides',
    );
    assert.equal(
      prepareScenarioLabel('text-properties', 'preserve'),
      'Prepare E2E scenario preserving session storage: text-properties',
    );
  });

  it('writes the exact viewport precondition and waits for its acknowledged reset', async () => {
    const viewport = { x: 275, y: -140, scale: 0.125 };
    let generation = 1;
    let serializedViewport = '';
    const statusElement = {
      async getAttribute(name: string) {
        assert.equal(name, 'value');
        return JSON.stringify({
          state: 'ready',
          scenarioId: 'empty',
          viewport: generation === 1 ? { x: 0, y: 0, scale: 1 } : viewport,
          sessionStorage: 'clear',
          generation,
          bootId: 'boot-1',
          engineId: 'engine-1',
          timings: {},
        });
      },
    };
    const viewportInput = {
      async setValue() {
        throw new Error(
          'web reset must apply its viewport and activation atomically',
        );
      },
    };
    const resetControl = {
      elementId: 'reset-control',
      matches: () => false,
      closest: () => null,
      isEnabled: async () => true,
    };
    _setGlobal(
      'browser',
      {
        async $$(selector: string) {
          if (selector === webNameSelector(prepareScenarioLabel('empty')))
            return [resetControl];
          if (selector === webNameSelector('E2E reset status'))
            return [statusElement];
          if (selector === webNameSelector('E2E viewport precondition'))
            return [viewportInput];
          return [];
        },
        async waitUntil(condition: () => Promise<boolean>) {
          if (await condition()) return true;
          throw new Error('fake timeout');
        },
        async execute(
          _script: unknown,
          inputElement: unknown,
          controlElement: unknown,
          value: unknown,
        ) {
          if (controlElement === undefined && typeof _script === 'function') {
            return Reflect.apply(_script, undefined, [inputElement]);
          }
          assert.equal(inputElement, viewportInput);
          assert.equal(controlElement, resetControl);
          if (typeof value !== 'string') {
            throw new Error('expected a serialized viewport');
          }
          serializedViewport = value;
          generation = 2;
        },
      },
      false,
    );
    const input = noopInput();
    input.clickControl = async () => {
      throw new Error('web fixture controls must not consume pointer input');
    };

    const report = await runCheapScenarioReset(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      input,
      'empty',
      { viewport },
    );

    assert.deepEqual(JSON.parse(serializedViewport), viewport);
    assert.deepEqual(report.viewport, viewport);
  });

  it('uses the DOM fixture transport for an embedded viewport reset without native pointer input', async () => {
    const viewport = { x: 275, y: -140, scale: 0.125 };
    let generation = 1;
    let windowActive = false;
    let serializedViewport = '';
    let scenarioActivations = 0;
    const selectors: string[] = [];
    const statusElement = {
      async getAttribute(name: string) {
        assert.equal(name, 'value');
        return JSON.stringify({
          state: 'ready',
          scenarioId: 'empty',
          viewport: generation === 1 ? { x: 0, y: 0, scale: 1 } : viewport,
          sessionStorage: 'clear',
          generation,
          bootId: 'boot-1',
          engineId: 'engine-1',
          timings: {},
        });
      },
    };
    const viewportInput = {
      async setValue() {
        throw new Error(
          'embedded reset must apply its viewport and activation atomically',
        );
      },
    };
    const resetControl = {
      elementId: 'reset-control',
      matches: () => false,
      closest: () => null,
      isEnabled: async () => true,
    };
    _setGlobal(
      'browser',
      {
        async crystalActivateMainWindow() {
          windowActive = true;
        },
        async $$(selector: string) {
          selectors.push(selector);
          if (selector === webNameSelector(prepareScenarioLabel('empty')))
            return [resetControl];
          if (selector === webNameSelector('E2E reset status'))
            return [statusElement];
          if (selector === webNameSelector('E2E viewport precondition'))
            return [viewportInput];
          return [];
        },
        async execute(
          _script: unknown,
          inputElement: unknown,
          controlElement: unknown,
          value: unknown,
        ) {
          if (controlElement === undefined && typeof _script === 'function') {
            return Reflect.apply(_script, undefined, [inputElement]);
          }
          assert.equal(
            windowActive,
            true,
            'the native window must be active before resetting its renderer',
          );
          assert.equal(inputElement, viewportInput);
          assert.equal(controlElement, resetControl);
          if (typeof value !== 'string') {
            throw new Error('expected a serialized viewport');
          }
          serializedViewport = value;
          scenarioActivations += 1;
          generation = 2;
        },
        async waitUntil(condition: () => Promise<boolean>) {
          if (await condition()) return true;
          throw new Error('fake timeout');
        },
      },
      false,
    );
    const input = noopInput();
    input.clickControl = async () => {
      throw new Error(
        'embedded fixture controls must not consume native pointer input',
      );
    };

    const report = await runCheapScenarioReset(
      MACOS_TARGET,
      MACOS_EMBEDDED_PROFILE,
      input,
      'empty',
      { viewport },
    );

    assert.deepEqual(JSON.parse(serializedViewport), viewport);
    assert.deepEqual(report.viewport, viewport);
    assert.equal(scenarioActivations, 1);
    assert.equal(
      selectors.includes(webNameSelector('Focus E2E viewport precondition')),
      false,
    );
  });

  it('uses the Mac2 page side-channel for one atomic viewport reset', async () => {
    const viewport = { x: 275, y: -140, scale: 0.125 };
    let generation = 1;
    const activations: unknown[] = [];
    const statusElement = {
      async getAttribute(name: string) {
        assert.equal(name, 'value');
        return JSON.stringify({
          state: 'ready',
          scenarioId: 'empty',
          viewport: generation === 1 ? { x: 0, y: 0, scale: 1 } : viewport,
          sessionStorage: 'clear',
          generation,
          bootId: 'boot-1',
          engineId: 'engine-1',
          timings: {},
        });
      },
    };
    const resetControl = {
      elementId: 'reset-control',
      matches: () => false,
      closest: () => null,
      isEnabled: async () => true,
    };
    _setGlobal(
      'browser',
      {
        async $$(selector: string) {
          if (
            selector ===
            "-ios predicate string:title == 'Prepare E2E scenario: empty'"
          )
            return [resetControl];
          if (
            selector === "-ios predicate string:title == 'E2E reset status'"
          ) {
            return [statusElement];
          }
          return [];
        },
        async crystalActivateMainWindow() {},
        async crystalActivateAccessibleControl(request: unknown) {
          activations.push(request);
          generation = 2;
          return {
            status: 'success',
            protocolVersion: 1,
            command: 'activate_accessible_control',
          };
        },
        async waitUntil(condition: () => Promise<boolean>) {
          if (await condition()) return true;
          throw new Error('fake timeout');
        },
      },
      false,
    );
    const input = noopInput();
    input.clickControl = async () => {
      throw new Error('Mac2 fixture controls must not consume XCTest input');
    };

    const report = await runCheapScenarioReset(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      input,
      'empty',
      { viewport },
    );

    assert.deepEqual(activations, [
      {
        controlName: 'Prepare E2E scenario: empty',
        textInput: {
          name: 'E2E viewport precondition',
          value: JSON.stringify(viewport),
        },
      },
    ]);
    assert.deepEqual(report.viewport, viewport);
  });

  it('parses failed reset diagnostics with partial phase timings', () => {
    const report = parseResetStatus(
      JSON.stringify({
        state: 'failed',
        scenarioId: 'empty',
        viewport: { x: 0, y: 0, scale: 1 },
        sessionStorage: 'clear',
        generation: 5,
        bootId: 'boot-1',
        engineId: 'engine-1',
        reason: 'renderer did not acknowledge',
        timings: { freeze: 1, rebuild: 4 },
      }),
    );

    assert.equal(report.state, 'failed');
    if (report.state !== 'failed') assert.fail('expected failed report');
    assert.equal(report.reason, 'renderer did not acknowledge');
    assert.deepEqual(report.timings, { freeze: 1, rebuild: 4 });
  });

  it('reads embedded reset status through the shared accessible value contract', async () => {
    const selectors: string[] = [];
    const attributes: string[] = [];
    _setGlobal(
      'browser',
      {
        async $$(selector: string) {
          selectors.push(selector);
          return [
            {
              async getAttribute(name: string) {
                attributes.push(name);
                return JSON.stringify({
                  state: 'ready',
                  scenarioId: 'empty',
                  viewport: { x: 0, y: 0, scale: 1 },
                  sessionStorage: 'clear',
                  generation: 1,
                  bootId: 'boot-1',
                  engineId: 'engine-1',
                  timings: { renderer: 2 },
                });
              },
            },
          ];
        },
        async execute() {
          throw new Error('embedded status read must not bypass the locator');
        },
        async waitUntil(condition: () => Promise<boolean>) {
          if (await condition()) return true;
          throw new Error('fake timeout');
        },
      },
      false,
    );

    const status = await readResetStatus(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);

    assert.equal(status.state, 'ready');
    assert.equal(status.generation, 1);
    assert.deepEqual(selectors, [webNameSelector('E2E reset status')]);
    assert.deepEqual(attributes, ['value']);
  });
});

describe('scenario mutation admission', () => {
  for (const [target, automationProfile] of [
    [WEB_TARGET, WEB_CHROMIUM_PROFILE],
    [MACOS_TARGET, MACOS_MAC2_PROFILE],
  ] as const) {
    it(`${automationProfile.id} reacquires the named control until edit authority enables it`, async () => {
      let generation = 0;
      let observations = 0;
      let activations = 0;
      interface ScenarioControl {
        elementId: string;
        enabled: boolean;
        isEnabled(): Promise<boolean>;
        matches(): boolean;
        closest(): null;
        click(): void;
      }
      let current: ScenarioControl | undefined;
      const scenarioSelector =
        automationProfile.id === 'macos-mac2'
          ? "-ios predicate string:title == 'Prepare E2E scenario: empty'"
          : webNameSelector('Prepare E2E scenario: empty');
      const statusSelector =
        automationProfile.id === 'macos-mac2'
          ? "-ios predicate string:title == 'E2E reset status'"
          : webNameSelector('E2E reset status');
      const activate = () => {
        assert.equal(
          current?.enabled,
          true,
          'mutation requires edit authority',
        );
        activations += 1;
        generation += 1;
      };
      _setGlobal(
        'browser',
        {
          async $$(selector: string) {
            if (selector === scenarioSelector) {
              observations += 1;
              current = {
                elementId: `authority-observation-${observations}`,
                enabled: observations >= 3,
                async isEnabled() {
                  return this.enabled;
                },
                matches() {
                  return !this.enabled;
                },
                closest() {
                  return null;
                },
                click: activate,
              };
              return [current];
            }
            if (selector !== statusSelector) return [];
            return [
              {
                async getAttribute() {
                  return JSON.stringify(
                    generation === 0
                      ? {
                          state: 'idle',
                          generation,
                          bootId: 'boot',
                          engineId: 'engine',
                        }
                      : {
                          state: 'ready',
                          generation,
                          bootId: 'boot',
                          engineId: 'engine',
                          scenarioId: 'empty',
                          viewport: { x: 0, y: 0, scale: 1 },
                          sessionStorage: 'clear',
                          timings: {},
                        },
                  );
                },
              },
            ];
          },
          async execute(
            script: (element: ScenarioControl) => unknown,
            element: ScenarioControl,
          ) {
            return script(element);
          },
          async crystalActivateMainWindow() {},
          async crystalActivateAccessibleControl() {
            activate();
            return {
              status: 'success',
              protocolVersion: 1,
              command: 'activate_accessible_control',
            };
          },
          async waitUntil(
            condition: () => Promise<boolean>,
            options: { timeoutMsg: string },
          ) {
            for (let attempt = 0; attempt < 5; attempt += 1) {
              if (await condition()) return true;
            }
            throw new Error(options.timeoutMsg);
          },
        },
        false,
      );

      const report = await runCheapScenarioReset(
        target,
        automationProfile,
        noopInput(),
        'empty',
      );

      assert.equal(report.generation, 1);
      assert.equal(activations, 1);
      assert.equal(observations, 3);
    });
  }
});
