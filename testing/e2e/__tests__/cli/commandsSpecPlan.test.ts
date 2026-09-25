import assert from "node:assert/strict";
import test from "node:test";

import { compileE2EOrchestrationPlan } from "../../cli/commands.ts";
import type { E2ECliOptions } from "../../cli/options.ts";
import {
  WDIO_SPEC_PLAN_ENV,
  parseWdioSpecPlan,
} from "../../config/wdioSpecPlan.ts";
import { e2eSpec, resolveSpecSelection } from "../../config/suites.ts";
import { createTargetExecutionPlan } from "../../config/executionPlan.ts";
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET, WEB_TARGET } from "../../harness/core/runtime/target.ts";

const runtime = {
  env: { npm_execpath: "/tools/corepack/pnpm.cjs" },
} as const;

test("an overlapping multi-suite web selection becomes one exact internal WDIO plan", () => {
  const options: E2ECliOptions = {
    target: "web",
    selection: { kind: "suites", names: ["editor", "creation"] },
    build: false,
    profile: { mode: "auto" },
  };
  const plan = compileE2EOrchestrationPlan(options, runtime);
  const runner = plan.runners[0];
  assert.ok(runner);

  assert.equal(
    runner.args.some(
      (argument) => argument === "--suite" || argument === "--spec",
    ),
    false,
  );
  const serialized = runner.env?.[WDIO_SPEC_PLAN_ENV];
  assert.ok(serialized);
  const expected = createTargetExecutionPlan({
    target: WEB_TARGET,
    concreteSpecs: resolveSpecSelection(options.selection, WEB_TARGET),
    profileSelection: { mode: "auto" },
  }).partitions[0]?.specs;
  assert.deepEqual(
    parseWdioSpecPlan(serialized, {
      target: WEB_TARGET,
      automationProfile: WEB_CHROMIUM_PROFILE,
    }),
    expected,
  );
});

test("web smoke becomes one exact Frame-only internal plan", () => {
  const options: E2ECliOptions = {
    target: "web",
    selection: { kind: "suites", names: ["smoke"] },
    build: false,
    profile: { mode: "auto" },
  };
  const runner = compileE2EOrchestrationPlan(options, runtime).runners[0];
  assert.ok(runner);

  const serialized = runner.env?.[WDIO_SPEC_PLAN_ENV];
  assert.ok(serialized);
  assert.deepEqual(
    parseWdioSpecPlan(serialized, {
      target: WEB_TARGET,
      automationProfile: WEB_CHROMIUM_PROFILE,
    }),
    [[e2eSpec("specs/editor/creation/create-frame.e2e.ts")]],
  );
});

test("web design-agent becomes the three exact isolated U7 specs", () => {
  const options: E2ECliOptions = {
    target: "web",
    selection: { kind: "suites", names: ["design-agent"] },
    build: false,
    profile: { mode: "auto" },
  };
  const runner = compileE2EOrchestrationPlan(options, runtime).runners[0];
  assert.ok(runner);

  const serialized = runner.env?.[WDIO_SPEC_PLAN_ENV];
  assert.ok(serialized);
  assert.deepEqual(
    parseWdioSpecPlan(serialized, {
      target: WEB_TARGET,
      automationProfile: WEB_CHROMIUM_PROFILE,
    }),
    [
      e2eSpec("specs/design-agent/commit-rollback.e2e.ts"),
      e2eSpec("specs/design-agent/prompt-to-design.e2e.ts"),
      e2eSpec("specs/design-agent/reconnect-control.e2e.ts"),
    ],
  );
});

test("each non-empty macOS runner receives its exact owned partition", () => {
  const options: E2ECliOptions = {
    target: "macos",
    selection: { kind: "suites", names: ["full"] },
    grep: "creation",
    build: false,
    profile: { mode: "auto" },
  };
  const plan = compileE2EOrchestrationPlan(options, runtime);
  const executionPlan = createTargetExecutionPlan({
    target: MACOS_TARGET,
    concreteSpecs: resolveSpecSelection(options.selection, MACOS_TARGET),
    profileSelection: { mode: "auto" },
  });

  assert.equal(plan.runners.length, 2);
  for (const runner of plan.runners) {
    const partition = executionPlan.partitions.find(
      ({ profile }) => runner.label === `Run ${profile.id}`,
    );
    assert.ok(partition);
    const serialized = runner.env?.[WDIO_SPEC_PLAN_ENV];
    assert.ok(serialized);
    assert.deepEqual(
      parseWdioSpecPlan(serialized, {
        target: MACOS_TARGET,
        automationProfile: partition.profile,
      }),
      partition.specs,
    );
    assert.deepEqual(runner.args.slice(-4), [
      "--mochaOpts.grep",
      "creation",
      "--crystal-profile-scope",
      "owned",
    ]);
  }
});

test("an explicit spec also travels only through the internal plan channel", () => {
  const options: E2ECliOptions = {
    target: "macos",
    selection: {
      kind: "spec",
      path: "specs/editor/creation/create-frame.e2e.ts",
    },
    build: false,
    profile: { mode: "forced", id: "macos-embedded" },
  };
  const runner = compileE2EOrchestrationPlan(options, runtime).runners[0];
  assert.ok(runner);
  assert.equal(runner.args.includes("--spec"), false);
  const serialized = runner.env?.[WDIO_SPEC_PLAN_ENV];
  assert.ok(serialized);
  assert.equal(
    parseWdioSpecPlan(serialized, {
      target: MACOS_TARGET,
      automationProfile: MACOS_EMBEDDED_PROFILE,
    }).flat().length,
    1,
  );
});

test("a forced Mac2 suite plan contains only profile-eligible specs", () => {
  const options: E2ECliOptions = {
    target: "macos",
    selection: { kind: "suites", names: ["full"] },
    build: false,
    profile: { mode: "forced", id: "macos-mac2" },
  };
  const runner = compileE2EOrchestrationPlan(options, runtime).runners[0];
  assert.ok(runner);
  const serialized = runner.env?.[WDIO_SPEC_PLAN_ENV];
  assert.ok(serialized);
  const specs = parseWdioSpecPlan(serialized, {
    target: MACOS_TARGET,
    automationProfile: MACOS_MAC2_PROFILE,
  }).flat();

  assert.ok(specs.includes(e2eSpec("specs/editor/creation/create-arrow.e2e.ts")));
  assert.ok(!specs.includes(e2eSpec("specs/editor/creation/create-frame.e2e.ts")));
});
