import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { waitUntilValue } from "../../harness/core/wait.js";

test("waitUntilValue returns the matching observable value through browser.waitUntil", async () => {
  const observed = [1, 2, 3];
  const optionsSeen: unknown[] = [];
  _setGlobal(
    "browser",
    {
      async waitUntil(condition: () => Promise<boolean>, options: unknown) {
        optionsSeen.push(options);
        while (!(await condition())) {}
        return true;
      },
    },
    false,
  );

  const value = await waitUntilValue(
    async () => observed.shift() ?? 3,
    (candidate) => candidate === 3,
    { description: "position to settle", timeout: 321, interval: 17 },
  );

  assert.equal(value, 3);
  assert.deepEqual(optionsSeen, [
    { timeout: 321, interval: 17, timeoutMsg: "Timed out waiting for position to settle" },
  ]);
});

test("waitUntilValue timeout reports the last observed value and keeps the driver error as cause", async () => {
  const driverError = new Error("waitUntil timeout");
  let value = 40;
  _setGlobal(
    "browser",
    {
      async waitUntil(condition: () => Promise<boolean>) {
        await condition();
        value = 41;
        await condition();
        throw driverError;
      },
    },
    false,
  );

  await assert.rejects(
    waitUntilValue(async () => ({ x: value, y: 280 }), () => false, {
      description: "position {x: 320, y: 280}",
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /position \{x: 320, y: 280\}/);
      assert.match(error.message, /last observed: \{"x":41,"y":280\}/i);
      assert.equal(error.cause, driverError);
      return true;
    },
  );
});

test("waitUntilValue reports that no value was observed when the driver fails first", async () => {
  _setGlobal(
    "browser",
    {
      async waitUntil() {
        throw new Error("session closed");
      },
    },
    false,
  );

  await assert.rejects(
    waitUntilValue(async () => 1, () => true, { description: "session value" }),
    /last observed: <none>/i,
  );
});
