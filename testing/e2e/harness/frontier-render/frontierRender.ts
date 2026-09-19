import { createHash } from 'node:crypto';

import { browser } from '@wdio/globals';

import type { E2ETarget } from '../core/runtime/target.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { Input } from '../core/input/input.ts';
import { findAllByAccessibleName } from '../core/accessibility/element.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../core/wait.ts';
import {
  parseFrontierRenderStatus,
  reassembleFrontierRenderPng,
  type FrontierRenderE2EScenario,
  type FrontierRenderStatus,
  type FrontierRenderSucceededStatus,
} from './bridge.ts';

export const FRONTIER_RENDER_STATUS_NAME = 'Frontier render status';
export const FRONTIER_RENDER_CONTROL_NAMES = Object.freeze({
  'capability-corpus': 'Render frontier capability corpus',
  'missing-font-readiness': 'Render frontier missing-font readiness',
} satisfies Record<FrontierRenderE2EScenario, string>);

export function frontierRenderChunkName(runId: number, index: number): string {
  return `Frontier render PNG run ${runId} chunk ${index}`;
}

interface FrontierRenderElement {}

export interface FrontierRenderTransportDependencies {
  findByAccessibleName(name: string): Promise<readonly FrontierRenderElement[]>;
  clickControl(element: FrontierRenderElement): Promise<void>;
  readAccessibleValue(
    element: FrontierRenderElement,
    name: string,
  ): Promise<string>;
  waitForStatus?(
    read: () => Promise<FrontierRenderStatus>,
    accept: (status: FrontierRenderStatus) => boolean,
  ): Promise<FrontierRenderStatus>;
}

export interface FrontierRenderPngResult {
  readonly status: FrontierRenderSucceededStatus;
  readonly pngBytes: Buffer;
}

export interface FrontierRenderFailureResult {
  readonly status: Extract<FrontierRenderStatus, { state: 'failed' }>;
  readonly pngBytes?: never;
}

export type FrontierRenderResult =
  | FrontierRenderPngResult
  | FrontierRenderFailureResult;

function exactlyOne(
  values: readonly FrontierRenderElement[],
  name: string,
): FrontierRenderElement {
  if (values.length !== 1) {
    throw new Error(
      `Expected exactly one accessible ${JSON.stringify(name)}, found ${values.length}`,
    );
  }
  return values[0]!;
}

async function defaultAccessibleValue(
  element: FrontierRenderElement,
  name: string,
): Promise<string> {
  const candidate = element as WebdriverIO.Element;
  const values: unknown[] = [];
  for (const read of [
    () => candidate.getAttribute('aria-valuetext'),
    () => candidate.getAttribute('value'),
    () => candidate.getText(),
  ]) {
    try {
      values.push(await read());
    } catch {
      // Web and Mac2 expose different accessibility value representations.
    }
  }
  for (const value of values) {
    if (typeof value !== 'string' || value.length === 0) continue;
    if (name !== FRONTIER_RENDER_STATUS_NAME) return value;
    try {
      parseFrontierRenderStatus(value);
      return value;
    } catch {
      // Only a strictly parsed representation may cross the harness boundary.
    }
  }
  throw new Error(`${name} has no readable strict value`);
}

function requireInput(input: Input | undefined): Input {
  if (input === undefined) {
    throw new Error(
      'createFrontierRenderHarness requires an Input when it is given an automation profile',
    );
  }
  return input;
}

function defaultDependencies(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
): FrontierRenderTransportDependencies {
  return {
    findByAccessibleName: (name) =>
      findAllByAccessibleName(target, automationProfile, name, browser),
    clickControl: (element) =>
      input.clickControl(element as WebdriverIO.Element),
    readAccessibleValue: defaultAccessibleValue,
    waitForStatus: (read, accept) =>
      waitUntilValue(
        async () => {
          try {
            return observedValue(await read());
          } catch (error: unknown) {
            return retryableObservation(error);
          }
        },
        accept,
        { description: 'frontier detached render completion' },
      ),
  };
}

async function fallbackWait(
  read: () => Promise<FrontierRenderStatus>,
  accept: (status: FrontierRenderStatus) => boolean,
): Promise<FrontierRenderStatus> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const status = await read();
    if (accept(status)) return status;
    await Promise.resolve();
  }
  throw new Error('Frontier render status did not reach a terminal state');
}

/**
 * A spec passes `(target, automationProfile, input)` and gets the default
 * accessibility-driven transport; a framework test passes its own
 * `FrontierRenderTransportDependencies` in the second slot and needs neither.
 */
export function createFrontierRenderHarness(
  target: Readonly<E2ETarget>,
  automationProfileOrDependencies:
    | Readonly<AutomationProfile>
    | FrontierRenderTransportDependencies,
  input?: Input,
) {
  const dependencies =
    'findByAccessibleName' in automationProfileOrDependencies
      ? automationProfileOrDependencies
      : defaultDependencies(
          target,
          automationProfileOrDependencies,
          requireInput(input),
        );
  const readStatus = async (): Promise<FrontierRenderStatus> => {
    const element = exactlyOne(
      await dependencies.findByAccessibleName(FRONTIER_RENDER_STATUS_NAME),
      FRONTIER_RENDER_STATUS_NAME,
    );
    return parseFrontierRenderStatus(
      await dependencies.readAccessibleValue(
        element,
        FRONTIER_RENDER_STATUS_NAME,
      ),
    );
  };

  return Object.freeze({
    async run(
      scenario: FrontierRenderE2EScenario,
    ): Promise<FrontierRenderResult> {
      const previous = await readStatus();
      const controlName = FRONTIER_RENDER_CONTROL_NAMES[scenario];
      const control = exactlyOne(
        await dependencies.findByAccessibleName(controlName),
        controlName,
      );
      await dependencies.clickControl(control);
      const wait = dependencies.waitForStatus ?? fallbackWait;
      const status = await wait(readStatus, (candidate) => {
        if (candidate.state === 'idle' || candidate.state === 'rendering')
          return false;
        if (candidate.runId <= previous.runId) {
          throw new Error(
            'Frontier render completion runId must be greater than previous runId',
          );
        }
        return candidate.scenario === scenario;
      });
      if (status.state === 'idle' || status.state === 'rendering') {
        throw new Error('Frontier render wait returned a non-terminal status');
      }
      if (status.runId <= previous.runId) {
        throw new Error(
          'Frontier render completion runId must be greater than previous runId',
        );
      }
      if (status.scenario !== scenario) {
        throw new Error(
          'Frontier render completion scenario does not match its request',
        );
      }

      if (status.state === 'failed') {
        const forbidden = await dependencies.findByAccessibleName(
          frontierRenderChunkName(status.runId, 0),
        );
        if (forbidden.length !== 0) {
          throw new Error('Failed frontier render must not expose PNG chunks');
        }
        return Object.freeze({ status });
      }

      const rawChunks: string[] = [];
      for (let index = 0; index < status.artifact.chunkCount; index += 1) {
        const name = frontierRenderChunkName(status.runId, index);
        const element = exactlyOne(
          await dependencies.findByAccessibleName(name),
          name,
        );
        rawChunks.push(await dependencies.readAccessibleValue(element, name));
      }
      const forbiddenName = frontierRenderChunkName(
        status.runId,
        status.artifact.chunkCount,
      );
      const forbidden = await dependencies.findByAccessibleName(forbiddenName);
      if (forbidden.length !== 0) {
        throw new Error(
          `Frontier render exposed forbidden extra chunk ${forbiddenName}`,
        );
      }
      const pngBytes = reassembleFrontierRenderPng(status, rawChunks);
      const digest = `sha256:${createHash('sha256').update(pngBytes).digest('hex')}`;
      if (digest !== status.artifact.sha256) {
        throw new Error(
          'Frontier render PNG digest does not match the manifest',
        );
      }
      return { status, pngBytes: Buffer.from(pngBytes) };
    },
  });
}
