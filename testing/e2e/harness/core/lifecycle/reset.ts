import { browser } from '@wdio/globals';

import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
  readElementEnabled,
  waitForUniqueByAccessibleName,
} from '../accessibility/element.ts';
import { accessibilityAdapterKey } from '../runtime/adapters.ts';
import type { Input } from '../input/input.ts';
import type { E2ETarget } from '../runtime/target.ts';
import type { AutomationProfile } from '../runtime/automationProfile.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../wait.ts';
import { readSerializedValue } from '../accessibility/serializedValue.ts';
import {
  DEFAULT_E2E_VIEWPORT,
  prepareScenarioLabel,
  type PrepareScenarioOptions,
  type E2EScenarioId,
  type E2ESessionStorageMode,
  type E2EViewportPrecondition,
} from './scenario.ts';
import { requireNativeRuntimeCommand } from '../../../services/nativeRuntime/runtimeCommands.ts';

export const RESET_STATUS_NAME = 'E2E reset status';
export const VIEWPORT_PRECONDITION_NAME = 'E2E viewport precondition';

export interface E2EResetReadyStatus {
  readonly state: 'ready';
  readonly scenarioId: E2EScenarioId;
  readonly viewport: E2EViewportPrecondition;
  readonly sessionStorage: E2ESessionStorageMode;
  readonly generation: number;
  readonly bootId: string;
  readonly engineId: string;
  readonly timings: Readonly<Record<string, number>>;
}

export interface E2EResetIdleStatus {
  readonly state: 'idle';
  readonly generation: 0;
  readonly bootId: string;
  readonly engineId: string | null;
}

interface E2EResetApplyingStatus {
  readonly state: 'applying';
  readonly generation: number;
  readonly scenarioId: E2EScenarioId;
  readonly viewport: E2EViewportPrecondition;
  readonly sessionStorage: E2ESessionStorageMode;
  readonly bootId: string;
  readonly engineId: string;
}

export interface E2EResetFailedStatus {
  readonly state: 'failed';
  readonly generation: number;
  readonly scenarioId: E2EScenarioId;
  readonly viewport: E2EViewportPrecondition;
  readonly sessionStorage: E2ESessionStorageMode;
  readonly bootId: string;
  readonly engineId: string;
  readonly reason: string;
  readonly timings: Readonly<Record<string, number>>;
}

export type E2EResetStatus =
  | E2EResetReadyStatus
  | E2EResetIdleStatus
  | E2EResetApplyingStatus
  | E2EResetFailedStatus;

export class E2EResetFailedError extends Error {
  constructor(readonly status: E2EResetFailedStatus) {
    super(
      `E2E reset ${status.generation} for scenario ${JSON.stringify(status.scenarioId)} failed: ${status.reason}`,
    );
    this.name = 'E2EResetFailedError';
  }
}

function parseViewport(value: unknown): E2EViewportPrecondition {
  if (value === null || typeof value !== 'object') {
    throw new Error('E2E reset viewport must be an object');
  }
  const candidate = value as Readonly<Record<string, unknown>>;
  if (
    typeof candidate.x !== 'number' ||
    typeof candidate.y !== 'number' ||
    typeof candidate.scale !== 'number' ||
    !Number.isFinite(candidate.x) ||
    !Number.isFinite(candidate.y) ||
    !Number.isFinite(candidate.scale) ||
    candidate.scale <= 0
  ) {
    throw new Error(
      'E2E reset viewport requires finite x/y and a positive finite scale',
    );
  }
  return {
    x: candidate.x,
    y: candidate.y,
    scale: candidate.scale,
  };
}

export function parseResetStatus(serialized: string): E2EResetStatus {
  const value: unknown = JSON.parse(serialized);
  if (!value || typeof value !== 'object') {
    throw new Error('E2E reset status must be an object');
  }
  const candidate = value as Record<string, unknown>;
  if (
    !['idle', 'applying', 'ready', 'failed'].includes(
      String(candidate.state),
    ) ||
    typeof candidate.generation !== 'number'
  ) {
    throw new Error('E2E reset status has an invalid state or generation');
  }
  if (candidate.state === 'ready') {
    if (
      typeof candidate.scenarioId !== 'string' ||
      typeof candidate.bootId !== 'string' ||
      typeof candidate.engineId !== 'string' ||
      !['clear', 'preserve'].includes(String(candidate.sessionStorage)) ||
      !candidate.timings ||
      typeof candidate.timings !== 'object'
    ) {
      throw new Error('Ready E2E reset status is missing identity or timings');
    }
    parseViewport(candidate.viewport);
  }
  if (
    candidate.state === 'idle' &&
    (typeof candidate.bootId !== 'string' ||
      (candidate.engineId !== null && typeof candidate.engineId !== 'string'))
  ) {
    throw new Error('Idle E2E reset status is missing boot or engine identity');
  }
  if (
    candidate.state === 'applying' &&
    (typeof candidate.scenarioId !== 'string' ||
      typeof candidate.bootId !== 'string' ||
      typeof candidate.engineId !== 'string' ||
      !['clear', 'preserve'].includes(String(candidate.sessionStorage)))
  ) {
    throw new Error('Applying E2E reset status is missing identity');
  }
  if (candidate.state === 'applying') parseViewport(candidate.viewport);
  if (candidate.state === 'failed') {
    if (
      typeof candidate.scenarioId !== 'string' ||
      typeof candidate.bootId !== 'string' ||
      typeof candidate.engineId !== 'string' ||
      !['clear', 'preserve'].includes(String(candidate.sessionStorage)) ||
      typeof candidate.reason !== 'string' ||
      !candidate.timings ||
      typeof candidate.timings !== 'object'
    ) {
      throw new Error('Failed E2E reset status is missing diagnostics');
    }
    parseViewport(candidate.viewport);
  }
  return value as E2EResetStatus;
}

export async function readResetStatus(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<E2EResetStatus> {
  const element = await waitForUniqueByAccessibleName(
    target,
    automationProfile,
    RESET_STATUS_NAME,
  );
  return readSerializedValue(element, parseResetStatus);
}

export async function findScenarioControl(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  scenario: E2EScenarioId,
  sessionStorage: E2ESessionStorageMode = 'clear',
): Promise<WebdriverIO.Element | null> {
  const name = prepareScenarioLabel(scenario, sessionStorage);
  const matches = await findAllByAccessibleName(
    target,
    automationProfile,
    name,
    browser,
  );
  if (matches.length > 1) {
    throw new Error(
      `Expected at most one accessible name ${JSON.stringify(name)}, found ${matches.length}`,
    );
  }
  return matches[0] ?? null;
}

async function writeViewportPrecondition(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
  viewport: E2EViewportPrecondition,
): Promise<void> {
  const serialized = JSON.stringify(viewport);
  if (target.os === 'macos') {
    await input.clickControl(
      await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        `Focus ${VIEWPORT_PRECONDITION_NAME}`,
      ),
    );
    await input.keyboard.press('Meta+a');
    await input.keyboard.type(serialized);
    return;
  }
  const control = await waitForUniqueByAccessibleName(
    target,
    automationProfile,
    VIEWPORT_PRECONDITION_NAME,
  );
  await control.setValue(serialized);
}

async function applyScenarioRequest(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
  control: WebdriverIO.Element,
  controlName: string,
  viewport: E2EViewportPrecondition,
  hasViewportOverride: boolean,
): Promise<void> {
  if (automationProfile.id === 'macos-mac2') {
    requireNativeRuntimeCommand(browser, 'crystalActivateAccessibleControl');
    await browser.crystalActivateAccessibleControl({
      controlName,
      textInput: hasViewportOverride
        ? {
            name: VIEWPORT_PRECONDITION_NAME,
            value: JSON.stringify(viewport),
          }
        : null,
    });
    return;
  }
  if (accessibilityAdapterKey(target, automationProfile) === 'web-aria') {
    if (hasViewportOverride) {
      const viewportControl = await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        VIEWPORT_PRECONDITION_NAME,
      );
      await browser.execute(
        (
          viewportElement: HTMLElement,
          scenarioControl: HTMLElement,
          serializedViewport: string,
        ) => {
          if (!(viewportElement instanceof HTMLInputElement)) {
            throw new Error(
              'E2E viewport precondition must be an input element',
            );
          }
          viewportElement.value = serializedViewport;
          scenarioControl.click();
        },
        viewportControl,
        control,
        JSON.stringify(viewport),
      );
    } else {
      await browser.execute((element: HTMLElement) => {
        element.click();
      }, control);
    }
    return;
  }

  if (hasViewportOverride) {
    await writeViewportPrecondition(target, automationProfile, input, viewport);
  }
  await input.clickControl(control);
}

function sameViewport(
  left: E2EViewportPrecondition,
  right: E2EViewportPrecondition,
): boolean {
  return left.x === right.x && left.y === right.y && left.scale === right.scale;
}

export async function runCheapScenarioReset(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
  scenario: E2EScenarioId,
  options: PrepareScenarioOptions = {},
): Promise<E2EResetReadyStatus> {
  if (target.os === 'macos') {
    requireNativeRuntimeCommand(browser, 'crystalActivateMainWindow');
    await browser.crystalActivateMainWindow();
  }
  const viewport = { ...(options.viewport ?? DEFAULT_E2E_VIEWPORT) };
  const sessionStorage = options.sessionStorage ?? 'clear';
  await input.releaseAll();
  const controlName = prepareScenarioLabel(scenario, sessionStorage);
  const control = await waitUntilValue(
    async () => {
      try {
        // A mounted renderer may still be a read-only view while the server
        // grants edit authority. Reacquire the named button after each update.
        const current = await findScenarioControl(
          target,
          automationProfile,
          scenario,
          sessionStorage,
        );
        if (
          !current ||
          !(await readElementEnabled(target, automationProfile, current))
        ) {
          return retryableObservation(
            new Error(
              `Scenario control ${JSON.stringify(controlName)} is not editable yet`,
            ),
          );
        }
        return observedValue(current);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error))
          return retryableObservation(error);
        throw error;
      }
    },
    () => true,
    { description: `editable scenario control ${JSON.stringify(controlName)}` },
  );
  const previous = await readResetStatus(target, automationProfile);
  await applyScenarioRequest(
    target,
    automationProfile,
    input,
    control,
    controlName,
    viewport,
    options.viewport !== undefined,
  );
  const status = await waitUntilValue(
    async () => {
      try {
        return observedValue(await readResetStatus(target, automationProfile));
      } catch (error: unknown) {
        return retryableObservation(error);
      }
    },
    (status) => {
      if (
        status.state === 'failed' &&
        status.generation > previous.generation
      ) {
        throw new E2EResetFailedError(status);
      }
      return (
        status.state === 'ready' &&
        status.scenarioId === scenario &&
        status.sessionStorage === sessionStorage &&
        sameViewport(status.viewport, viewport) &&
        status.generation > previous.generation
      );
    },
    {
      description: `validated preparation of scenario ${JSON.stringify(scenario)}`,
    },
  );
  if (status.state !== 'ready') {
    throw new Error('Reset wait matched a non-ready status');
  }
  return status;
}

export type ScenarioLifecycleMode = 'cold' | 'cheap' | 'recovery';

export async function prepareScenarioWithRecovery(operations: {
  tryCheap(): Promise<boolean>;
  cold(): Promise<void>;
  recover(): Promise<void>;
  onCheapFailure?(error: unknown): void;
}): Promise<ScenarioLifecycleMode> {
  try {
    if (await operations.tryCheap()) return 'cheap';
  } catch (error) {
    operations.onCheapFailure?.(error);
    await operations.recover();
    return 'recovery';
  }
  try {
    await operations.cold();
    return 'cold';
  } catch {
    await operations.recover();
    return 'recovery';
  }
}
