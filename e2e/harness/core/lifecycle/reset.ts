import { browser } from "@wdio/globals";

import {
  findAllByAccessibleName,
  waitForUniqueByAccessibleName,
} from "../accessibility/element.ts";
import type { Input } from "../input/input.ts";
import type { E2ETarget } from "../runtime/target.ts";
import type { AutomationProfile } from "../runtime/automationProfile.ts";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from "../wait.ts";
import { readSerializedValue } from "../accessibility/serializedValue.ts";
import type { E2EFixtureId } from "./fixture.ts";

export const RESET_STATUS_NAME = "E2E reset status";

export function resetFixtureLabel(fixture: E2EFixtureId): string {
  return `Reset E2E fixture: ${fixture}`;
}

export interface E2EResetReadyStatus {
  readonly state: "ready";
  readonly fixtureId: E2EFixtureId;
  readonly generation: number;
  readonly bootId: string;
  readonly engineId: string;
  readonly timings: Readonly<Record<string, number>>;
}

export interface E2EResetIdleStatus {
  readonly state: "idle";
  readonly generation: 0;
  readonly bootId: string;
  readonly engineId: string | null;
}

interface E2EResetApplyingStatus {
  readonly state: "applying";
  readonly generation: number;
  readonly fixtureId: E2EFixtureId;
  readonly bootId: string;
  readonly engineId: string;
}

export interface E2EResetFailedStatus {
  readonly state: "failed";
  readonly generation: number;
  readonly fixtureId: E2EFixtureId;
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
      `E2E reset ${status.generation} for ${JSON.stringify(status.fixtureId)} failed: ${status.reason}`,
    );
    this.name = "E2EResetFailedError";
  }
}

export function parseResetStatus(serialized: string): E2EResetStatus {
  const value: unknown = JSON.parse(serialized);
  if (!value || typeof value !== "object") {
    throw new Error("E2E reset status must be an object");
  }
  const candidate = value as Record<string, unknown>;
  if (
    !["idle", "applying", "ready", "failed"].includes(
      String(candidate.state),
    ) ||
    typeof candidate.generation !== "number"
  ) {
    throw new Error("E2E reset status has an invalid state or generation");
  }
  if (candidate.state === "ready") {
    if (
      typeof candidate.fixtureId !== "string" ||
      typeof candidate.bootId !== "string" ||
      typeof candidate.engineId !== "string" ||
      !candidate.timings ||
      typeof candidate.timings !== "object"
    ) {
      throw new Error("Ready E2E reset status is missing identity or timings");
    }
  }
  if (
    candidate.state === "idle" &&
    (typeof candidate.bootId !== "string" ||
      (candidate.engineId !== null && typeof candidate.engineId !== "string"))
  ) {
    throw new Error("Idle E2E reset status is missing boot or engine identity");
  }
  if (
    candidate.state === "applying" &&
    (typeof candidate.fixtureId !== "string" ||
      typeof candidate.bootId !== "string" ||
      typeof candidate.engineId !== "string")
  ) {
    throw new Error("Applying E2E reset status is missing identity");
  }
  if (candidate.state === "failed") {
    if (
      typeof candidate.fixtureId !== "string" ||
      typeof candidate.bootId !== "string" ||
      typeof candidate.engineId !== "string" ||
      typeof candidate.reason !== "string" ||
      !candidate.timings ||
      typeof candidate.timings !== "object"
    ) {
      throw new Error("Failed E2E reset status is missing diagnostics");
    }
  }
  return value as E2EResetStatus;
}

async function readSerializedStatus(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<string> {
  if (automationProfile.id === "macos-embedded") {
    return browser.execute((accessibleName: string) => {
      const output = document.querySelector<HTMLInputElement>(
        `input[aria-label="${accessibleName}"]`,
      );
      if (output === null) {
        throw new Error(
          `Embedded reset status ${JSON.stringify(accessibleName)} is not mounted`,
        );
      }
      return output.value;
    }, RESET_STATUS_NAME);
  }

  const element = await waitForUniqueByAccessibleName(
    target,
    automationProfile,
    RESET_STATUS_NAME,
  );
  const result = await readSerializedValue(element, (candidate) => {
    parseResetStatus(candidate);
    return candidate;
  });
  if (result.parsed !== null) return result.parsed;
  throw new Error("E2E reset status has no readable JSON value");
}

export async function readResetStatus(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<E2EResetStatus> {
  return parseResetStatus(
    await readSerializedStatus(target, automationProfile),
  );
}

export async function findResetControl(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  fixture: E2EFixtureId,
): Promise<WebdriverIO.Element | null> {
  const name = resetFixtureLabel(fixture);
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

export async function runCheapFixtureReset(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
  fixture: E2EFixtureId,
  control: WebdriverIO.Element,
): Promise<E2EResetReadyStatus> {
  const previous = await readResetStatus(target, automationProfile);
  await input.releaseAll();
  await input.clickControl(control);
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
        status.state === "failed" &&
        status.generation > previous.generation
      ) {
        throw new E2EResetFailedError(status);
      }
      return (
        status.state === "ready" &&
        status.fixtureId === fixture &&
        status.generation > previous.generation
      );
    },
    { description: `validated reset of fixture ${JSON.stringify(fixture)}` },
  );
  if (status.state !== "ready") {
    throw new Error("Reset wait matched a non-ready status");
  }
  return status;
}

export type FixtureLifecycleMode = "cold" | "cheap" | "recovery";

export async function openFixtureWithRecovery(operations: {
  tryCheap(): Promise<boolean>;
  cold(): Promise<void>;
  recover(): Promise<void>;
  onCheapFailure?(error: unknown): void;
}): Promise<FixtureLifecycleMode> {
  try {
    if (await operations.tryCheap()) return "cheap";
  } catch (error) {
    operations.onCheapFailure?.(error);
    await operations.recover();
    return "recovery";
  }
  await operations.cold();
  return "cold";
}
