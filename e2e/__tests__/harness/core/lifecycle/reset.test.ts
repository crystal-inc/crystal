import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { _setGlobal } from "@wdio/globals";
import {
  openFixtureWithRecovery,
  parseResetStatus,
  readResetStatus,
  resetFixtureLabel,
} from "../../../../harness/core/lifecycle/reset.ts";
import { MACOS_EMBEDDED_PROFILE } from "../../../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET } from "../../../../harness/core/runtime/target.ts";

describe("fixture reset lifecycle", () => {
  it("uses cold boot when no reset control exists", async () => {
    const calls: string[] = [];
    const mode = await openFixtureWithRecovery({
      tryCheap: async () => false,
      cold: async () => {
        calls.push("cold");
      },
      recover: async () => {
        calls.push("unexpected recovery");
      },
    });
    assert.equal(mode, "cold");
    assert.deepEqual(calls, ["cold"]);
  });

  it("uses cheap reset without cold boot when the control is ready", async () => {
    let coldCalls = 0;
    const mode = await openFixtureWithRecovery({
      tryCheap: async () => true,
      cold: async () => {
        coldCalls += 1;
      },
      recover: async () => {
        coldCalls += 100;
      },
    });
    assert.equal(mode, "cheap");
    assert.equal(coldCalls, 0);
  });

  it("performs exactly one dedicated recovery after cheap reset failure", async () => {
    let coldCalls = 0;
    let recoveryCalls = 0;
    let observedFailure: unknown;
    const mode = await openFixtureWithRecovery({
      tryCheap: async () => {
        throw new Error("reset failed");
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
    assert.equal(mode, "recovery");
    assert.equal(coldCalls, 0);
    assert.equal(recoveryCalls, 1);
    assert.match(String(observedFailure), /reset failed/);
  });

  it("does not fall back to cold after a failed dedicated recovery", async () => {
    let coldCalls = 0;
    let recoveryCalls = 0;
    await assert.rejects(
      openFixtureWithRecovery({
        tryCheap: async () => {
          throw new Error("reset failed");
        },
        cold: async () => {
          coldCalls += 1;
        },
        recover: async () => {
          recoveryCalls += 1;
          throw new Error("recovery failed");
        },
      }),
      /recovery failed/,
    );
    assert.equal(coldCalls, 0);
    assert.equal(recoveryCalls, 1);
  });

  it("parses the accessible ready report and keeps stable labels", () => {
    const report = parseResetStatus(
      JSON.stringify({
        state: "ready",
        fixtureId: "single-rectangle",
        generation: 4,
        bootId: "boot-1",
        engineId: "engine-1",
        timings: { renderer: 2 },
      }),
    );
    assert.equal(report.state, "ready");
    assert.equal(
      resetFixtureLabel("single-rectangle"),
      "Reset E2E fixture: single-rectangle",
    );
  });

  it("parses failed reset diagnostics with partial phase timings", () => {
    const report = parseResetStatus(
      JSON.stringify({
        state: "failed",
        fixtureId: "single-rectangle",
        generation: 5,
        bootId: "boot-1",
        engineId: "engine-1",
        reason: "renderer did not acknowledge",
        timings: { freeze: 1, rebuild: 4 },
      }),
    );

    assert.equal(report.state, "failed");
    if (report.state !== "failed") assert.fail("expected failed report");
    assert.equal(report.reason, "renderer did not acknowledge");
    assert.deepEqual(report.timings, { freeze: 1, rebuild: 4 });
  });

  it("reads embedded reset status through the shared accessible value contract", async () => {
    const selectors: string[] = [];
    const attributes: string[] = [];
    _setGlobal(
      "browser",
      {
        async $$(selector: string) {
          selectors.push(selector);
          return [
            {
              async getAttribute(name: string) {
                attributes.push(name);
                return JSON.stringify({
                  state: "ready",
                  fixtureId: "empty-canvas",
                  generation: 1,
                  bootId: "boot-1",
                  engineId: "engine-1",
                  timings: { renderer: 2 },
                });
              },
            },
          ];
        },
        async execute() {
          throw new Error("embedded status read must not bypass the locator");
        },
        async waitUntil(condition: () => Promise<boolean>) {
          if (await condition()) return true;
          throw new Error("fake timeout");
        },
      },
      false,
    );

    const status = await readResetStatus(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);

    assert.equal(status.state, "ready");
    assert.equal(status.generation, 1);
    assert.deepEqual(selectors, ["aria/E2E reset status"]);
    assert.deepEqual(attributes, ["value"]);
  });
});
