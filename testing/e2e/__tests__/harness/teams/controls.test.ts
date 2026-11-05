import assert from 'node:assert/strict';
import test from 'node:test';
import { _setGlobal } from '@wdio/globals';
import { teamsUi } from '../../../harness/teams/catalog.ts';
import { nativeTeamsClick } from '../../../harness/teams/accounts.ts';
import {
  MACOS_TARGET,
  configureTarget,
} from '../../../harness/core/runtime/target.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  configureAutomationProfile,
} from '../../../harness/core/runtime/automationProfile.ts';
import { configureExecution } from '../../../harness/core/runtime/execution.ts';
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from '../../../config/executionProfile.ts';
import {
  isPointerAimQuestion,
  unobstructedAim,
} from '../core/input/_fakeInput.ts';
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePointerProgramRequest,
} from '../../../services/nativeRuntime/pointerProtocol.ts';

function controlsFixture(options: { duplicateButton?: boolean } = {}) {
  configureTarget(MACOS_TARGET);
  configureAutomationProfile(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);
  configureExecution(
    createExecutionContext(
      createTargetExecutionProfile(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, {
        deviceName: 'test',
        osVersion: 'test',
        execution: 'local',
      }),
    ),
  );
  const bounds = { x: 20, y: 30, width: 80, height: 40 };
  const clicks: NativePointerProgramRequest[] = [];
  let value = 'existing-value';
  let reads = 0;
  let explicitDeletion = false;
  let modifier = false;
  const input = {
    elementId: 'input',
    isDisplayed: async () => true,
    getValue: async () => {
      reads++;
      return value;
    },
    async execute(
      this: { elementId: string },
      script: unknown,
      question: unknown,
    ) {
      if (isPointerAimQuestion(question)) return unobstructedAim(bounds);
      if (question !== undefined) return JSON.stringify(bounds);
      if (typeof script !== 'function')
        throw Error('Role observation must be a function');
      return script({
        isConnected: true,
        tagName:
          this.elementId === 'form'
            ? 'FORM'
            : this.elementId === 'menuitem'
              ? 'DIV'
              : 'BUTTON',
        getAttribute: (name: string) =>
          this.elementId === 'menuitem' && name === 'role' ? 'menuitem' : null,
      });
    },
    waitForStable: async () => undefined,
    getElement: async () => input,
  };
  const button = {
    ...input,
    elementId: 'submit',
    getTagName: async () => 'button',
    getAttribute: async () => null,
  };
  const form = {
    ...input,
    elementId: 'form',
    getTagName: async () => 'form',
    getAttribute: async () => null,
  };
  _setGlobal(
    'browser',
    {
      $: () => input,
      $$(selector: string) {
        if (selector.includes('Sign in'))
          return {
            getElements: async () =>
              options.duplicateButton
                ? [form, button, { ...button, elementId: 'second-submit' }]
                : [form, button],
          };
        if (selector.includes('Sign out'))
          return {
            getElements: async () => [
              {
                ...button,
                elementId: 'menuitem',
                getTagName: async () => 'div',
                getAttribute: async () => 'menuitem',
              },
            ],
          };
        return { getElements: async () => [input] };
      },
      crystalActivateMainWindow: async () => undefined,
      async crystalPerformNativePointer(request: NativePointerProgramRequest) {
        clicks.push(request);
        return {
          status: 'success',
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: 'perform',
          programId: request.programId,
          executedEventCount: 3,
          elapsedDurationMs: 0,
          finalPointerState: {
            position: { x: 60, y: 50 },
            pressedButtons: [],
            pressedModifiers: [],
            pressedKeys: [],
          },
          nativeDispatchLog: [],
        };
      },
      execute: async () => undefined,
      async performActions(
        sources: { actions: { type: string; value?: string }[] }[],
      ) {
        for (const source of sources)
          for (const action of source.actions) {
            if (action.value === '\uE03D') {
              modifier = action.type === 'keyDown';
              continue;
            }
            if (action.type !== 'keyDown' || modifier) continue;
            if (action.value === '\uE014') explicitDeletion = true;
            else if (action.value === '\uE003') {
              // Native selection deletion can leave the value unchanged. Explicit
              // caret navigation must clear it before replacement text is typed.
              if (explicitDeletion) value = value.slice(0, -1);
            } else if (action.value && action.value.length === 1)
              value += action.value;
          }
      },
      releaseActions: async () => undefined,
      async waitUntil(
        check: () => Promise<boolean>,
        options?: { timeoutMsg?: string },
      ) {
        if (!(await check())) throw Error(options?.timeoutMsg ?? 'Not ready');
      },
    },
    false,
  );
  return { clicks, value: () => value, reads: () => reads };
}

test('native Teams activates the button when a named form has the same Sign in name', async () => {
  const fixture = controlsFixture();
  await nativeTeamsClick('Sign in');
  assert.equal(fixture.clicks.length, 1);
});

test('native Teams replacement observes an empty field after ineffective selection deletion', async () => {
  const fixture = controlsFixture();
  await teamsUi().fill('Email', 'replacement');
  assert.equal(fixture.value(), 'replacement');
  assert.ok(
    fixture.reads() >= 2,
    'observe the remainder and completed clearing',
  );
});

test('native Teams retains named menu items as actual actions', async () => {
  const fixture = controlsFixture();
  await nativeTeamsClick('Sign out');
  assert.equal(fixture.clicks.length, 1);
});

test('native Teams refuses two actual buttons sharing a name', async () => {
  const fixture = controlsFixture({ duplicateButton: true });
  await assert.rejects(nativeTeamsClick('Sign in'), /found 2/);
  assert.equal(fixture.clicks.length, 0);
});
