import assert from "node:assert/strict";
import test from "node:test";

import {
  NATIVE_PAGE_RUNTIME_SCRIPT,
  directEvalPageRuntimeScript,
  parseNativePageRuntimeResult,
} from "../../../services/nativeRuntime/pageRuntime.ts";

test("embedded page runtime is one fixed operation switch with no caller interpolation", () => {
  assert.match(NATIVE_PAGE_RUNTIME_SCRIPT, /arguments\[0\]/);
  assert.match(NATIVE_PAGE_RUNTIME_SCRIPT, /window\.sessionStorage/);
  assert.match(NATIVE_PAGE_RUNTIME_SCRIPT, /window\.location\.reload/);
  assert.match(NATIVE_PAGE_RUNTIME_SCRIPT, /enable-session-storage-faults/);
});

test("direct eval encodes raw storage data instead of interpolating executable text", () => {
  const raw = '</script>"; window.__escaped = false; //';
  const script = directEvalPageRuntimeScript("set-session-storage-item", {
    key: "sticky-text",
    value: raw,
  });

  assert.match(script, /JSON\.parse\(atob\(/);
  assert.doesNotMatch(script, /window\.__escaped/);
  assert.match(script, /set-session-storage-item/);
});

test("page runtime parses exact results per operation", () => {
  assert.deepEqual(
    parseNativePageRuntimeResult("document-identity", {
      kind: "document-identity",
      id: "document-1",
    }),
    { kind: "document-identity", id: "document-1" },
  );
  assert.deepEqual(
    parseNativePageRuntimeResult("reload-main-webview", {
      kind: "reload-scheduled",
    }),
    { kind: "reload-scheduled" },
  );
  assert.deepEqual(
    parseNativePageRuntimeResult("get-session-storage-item", {
      kind: "session-storage-value",
      key: "sticky-text",
      value: null,
    }),
    { kind: "session-storage-value", key: "sticky-text", value: null },
  );
  assert.deepEqual(
    parseNativePageRuntimeResult("enable-session-storage-faults", {
      kind: "session-storage-faults",
      read: true,
      write: false,
    }),
    {
      kind: "session-storage-faults",
      read: true,
      write: false,
    },
  );
});

test("page runtime rejects cross-operation, inexact, and malformed results", () => {
  for (const value of [
    null,
    { kind: "reload-scheduled", extra: true },
    { kind: "session-storage-value", key: "sticky-text", value: 16 },
    { kind: "session-storage-faults", read: true, write: "no" },
  ]) {
    assert.throws(
      () => parseNativePageRuntimeResult("reload-main-webview", value),
      /native page runtime/i,
    );
  }
});
