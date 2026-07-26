import assert from "node:assert/strict";
import test from "node:test";

import { config } from "../../config/targets/macos.ts";
import {
  MAC2_NATIVE_POINTER_PORT,
  mac2NativePointerBaseUrl,
} from "../../services/nativePointer/directEval.ts";

function singleCapability(): Readonly<Record<string, unknown>> {
  const capabilities = config.capabilities;
  assert.ok(Array.isArray(capabilities));
  assert.equal(capabilities.length, 1);
  const [capability] = capabilities;
  assert.notEqual(capability, undefined);
  return capability as Readonly<Record<string, unknown>>;
}

function isServiceTuple(value: unknown): value is readonly [unknown, unknown] {
  return Array.isArray(value) && value.length === 2;
}

test("Mac2 relaunches the E2E app with the one native-pointer side-channel port", () => {
  const capability = singleCapability();

  assert.equal(capability["appium:noReset"], false);
  assert.deepEqual(capability["appium:environment"], {
    TAURI_WEBDRIVER_PORT: String(MAC2_NATIVE_POINTER_PORT),
  });
});

test("Mac2 composes Appium with one direct-eval native-pointer worker service", () => {
  const services = config.services ?? [];
  const nativePointer = services.find((service) => {
    if (!isServiceTuple(service)) return false;
    const [implementation] = service;
    return (
      typeof implementation === "function" &&
      implementation.name === "GlazeNativePointerService"
    );
  });

  assert.notEqual(nativePointer, undefined);
  if (!isServiceTuple(nativePointer)) {
    throw new Error("Missing native-pointer service tuple");
  }
  assert.deepEqual(nativePointer[1], {
    directEval: { baseUrl: mac2NativePointerBaseUrl() },
  });
  assert.equal(
    services.some(
      (service) => Array.isArray(service) && service[0] === "appium",
    ),
    true,
  );
});
