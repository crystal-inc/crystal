import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import {
  createExecutionContext,
  createExecutionProfile,
  executionArtifactRoot,
  resolveRunId,
} from "../../config/executionProfile.ts";
import { IOS_TARGET, WEB_TARGET } from "../../harness/core/runtime/target.ts";

test("device, OS, viewport, DPR, and execution variants get distinct profile and baseline keys", () => {
  const base = {
    target: IOS_TARGET,
    deviceName: "iPad Pro 13",
    osVersion: "18.5",
    viewport: { width: 1024, height: 1366 },
    devicePixelRatio: 2,
    locale: "en-US",
    theme: "light" as const,
    execution: "local" as const,
  };
  const profiles = [
    createExecutionProfile(base),
    createExecutionProfile({ ...base, deviceName: "iPad Air 11" }),
    createExecutionProfile({ ...base, osVersion: "19.0" }),
    createExecutionProfile({
      ...base,
      viewport: { width: 834, height: 1194 },
    }),
    createExecutionProfile({ ...base, devicePixelRatio: 3 }),
    createExecutionProfile({ ...base, execution: "remote" }),
  ];

  assert.equal(new Set(profiles.map((profile) => profile.key)).size, 6);
  assert.equal(
    new Set(profiles.map((profile) => profile.visualBaselineKey)).size,
    6,
  );
  assert.ok(profiles.every((profile) => Object.isFrozen(profile)));
});

test("the same canonical profile is stable regardless of object identity", () => {
  const input = {
    target: WEB_TARGET,
    deviceName: "Chromium",
    osVersion: "managed",
    viewport: { width: 1200, height: 720 },
    devicePixelRatio: 1,
    locale: "en-US",
    theme: "light" as const,
    execution: "local" as const,
  };
  const first = createExecutionProfile(input);
  const second = createExecutionProfile({
    ...input,
    viewport: { ...input.viewport },
  });

  assert.equal(first.key, second.key);
  assert.equal(first.visualBaselineKey, second.visualBaselineKey);
});

test("two run identities of one profile produce different artifact roots", () => {
  const profile = createExecutionProfile({
    target: WEB_TARGET,
    deviceName: "Chromium",
    osVersion: "managed",
    viewport: { width: 1200, height: 720 },
    devicePixelRatio: 1,
    locale: "en-US",
    theme: "light",
    execution: "local",
  });
  const first = createExecutionContext(profile, {
    GLAZE_E2E_RUN_ID: "run-a",
  });
  const second = createExecutionContext(profile, {
    GLAZE_E2E_RUN_ID: "run-b",
  });

  assert.notEqual(
    executionArtifactRoot("/repo/e2e", first),
    executionArtifactRoot("/repo/e2e", second),
  );
  assert.equal(
    executionArtifactRoot("/repo/e2e", first),
    resolve("/repo/e2e", "artifacts", profile.key, "run-a"),
  );
});

test("automated and parallel runs require an explicit id", () => {
  assert.throws(() => resolveRunId({ CI: "true" }), /GLAZE_E2E_RUN_ID/);
  assert.throws(
    () => resolveRunId({ GLAZE_E2E_PARALLEL: "true" }),
    /GLAZE_E2E_RUN_ID/,
  );
});

test("local run ids are collision-resistant and injectable for deterministic tests", () => {
  let sequence = 0;
  const createLocal = () =>
    resolveRunId(
      {},
      {
        now: () => new Date("2026-07-18T12:00:00.000Z"),
        randomId: () => `random-${(sequence += 1)}`,
      },
    );

  assert.equal(createLocal(), "local-20260718t120000000z-random-1");
  assert.equal(createLocal(), "local-20260718t120000000z-random-2");
  assert.equal(
    resolveRunId({ GLAZE_E2E_RUN_ID: "farm-42-worker-3" }),
    "farm-42-worker-3",
  );
  assert.throws(
    () => resolveRunId({ GLAZE_E2E_RUN_ID: "../escape" }),
    /filesystem-safe/,
  );
});
