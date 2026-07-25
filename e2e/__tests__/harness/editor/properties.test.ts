import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { WEB_TARGET } from "../../../harness/core/runtime/target.ts";
import { WEB_CHROMIUM_PROFILE } from "../../../harness/core/runtime/automationProfile.ts";
import { createPropertyControl } from "../../../harness/editor/properties.ts";

test("property reads the visible value through its accessible name", async () => {
  const selectors: string[] = [];
  _setGlobal(
    "browser",
    {
      async $$(selector: string) {
        selectors.push(selector);
        return [
          {
            async getValue() {
              return "42";
            },
          },
        ];
      },
    },
    false,
  );

  const opacity = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    "Opacity",
  );
  assert.equal(await opacity.value(), "42");
  // Validated once at creation, re-queried on every read.
  assert.deepEqual(selectors, ["aria/Opacity", "aria/Opacity"]);
});

test("property rejects an ambiguous accessible name", async () => {
  _setGlobal(
    "browser",
    {
      async $$() {
        return [
          {
            async getValue() {
              return "1";
            },
          },
          {
            async getValue() {
              return "2";
            },
          },
        ];
      },
    },
    false,
  );

  await assert.rejects(
    createPropertyControl(WEB_TARGET, WEB_CHROMIUM_PROFILE, "Opacity"),
    /Expected one property control "Opacity", found 2/,
  );
});

test("property rejects an empty accessible name", async () => {
  _setGlobal(
    "browser",
    {
      async $$() {
        return [];
      },
    },
    false,
  );
  await assert.rejects(
    createPropertyControl(WEB_TARGET, WEB_CHROMIUM_PROFILE, "   "),
    /Property accessible name cannot be empty/,
  );
});

test("waitForValue polls the visible value until it matches", async () => {
  let current = "10";
  _setGlobal(
    "browser",
    {
      async $$() {
        return [
          {
            async getValue() {
              return current;
            },
          },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), false);
        current = "20";
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );

  const opacity = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    "Opacity",
  );
  await opacity.waitForValue("20");
});
