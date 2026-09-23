import assert from "node:assert/strict";
import test from "node:test";

import {
  MAC2_NATIVE_RUNTIME_PORT,
  NativeRuntimeDirectEvalClient,
  mac2NativeRuntimeBaseUrl,
} from "../../../services/nativeRuntime/directEval.ts";

type FetchCall = Readonly<{
  input: string;
  init: RequestInit | undefined;
}>;

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("Mac2 native E2E runtime side-channel has one loopback endpoint contract", () => {
  assert.equal(MAC2_NATIVE_RUNTIME_PORT, 4445);
  assert.equal(mac2NativeRuntimeBaseUrl(), "http://127.0.0.1:4445");
});

test("direct-eval waits for readiness before invoking the test-only plugin", async () => {
  const calls: FetchCall[] = [];
  const responses = [
    jsonResponse({ value: { ready: false } }),
    jsonResponse({ value: { ready: true } }),
    jsonResponse({ value: { protocolVersion: 3 } }),
  ];
  const client = new NativeRuntimeDirectEvalClient({
    baseUrl: mac2NativeRuntimeBaseUrl(),
    fetcher: async (input, init) => {
      calls.push({ input: String(input), init });
      const response = responses.shift();
      if (response === undefined) throw new Error("Unexpected fetch");
      return response;
    },
    readinessTimeoutMs: 100,
    pollIntervalMs: 0,
  });

  await client.waitUntilReady();
  assert.deepEqual(
    await client.invoke(
      "plugin:crystal-e2e-runtime|capabilities",
      {},
      "resolved",
      "rejected",
    ),
    { protocolVersion: 3 },
  );
  assert.deepEqual(
    calls.map(({ input }) => input),
    [
      "http://127.0.0.1:4445/status",
      "http://127.0.0.1:4445/status",
      "http://127.0.0.1:4445/wdio/eval",
    ],
  );

  const request = JSON.parse(String(calls[2]?.init?.body)) as Readonly<
    Record<string, unknown>
  >;
  assert.equal(request.timeout_ms, 30_000);
  assert.match(
    String(request.script),
    /crystal-e2e-runtime\|capabilities/,
  );
  assert.doesNotMatch(String(request.script), /arguments\[0\]/);
});

test("direct-eval serializes perform payloads without executable interpolation", async () => {
  const calls: FetchCall[] = [];
  const client = new NativeRuntimeDirectEvalClient({
    baseUrl: mac2NativeRuntimeBaseUrl(),
    fetcher: async (input, init) => {
      calls.push({ input: String(input), init });
      return jsonResponse({ value: "ok" });
    },
  });
  const payload = {
    request: {
      protocolVersion: 3,
      programId: 'drag-"quoted"',
      ticks: [],
    },
  };

  assert.equal(
    await client.invoke(
      "plugin:crystal-e2e-runtime|perform",
      payload,
      "resolved",
      "rejected",
    ),
    "ok",
  );
  const body = JSON.parse(String(calls[0]?.init?.body)) as Readonly<
    Record<string, unknown>
  >;
  const script = String(body.script);
  assert.match(script, /JSON\.parse/);
  assert.doesNotMatch(script, /drag-"quoted"/);
});

test("direct-eval executes only a typed page-runtime operation", async () => {
  const calls: FetchCall[] = [];
  const client = new NativeRuntimeDirectEvalClient({
    baseUrl: mac2NativeRuntimeBaseUrl(),
    fetcher: async (input, init) => {
      calls.push({ input: String(input), init });
      return jsonResponse({
        value: { kind: "session-storage-mutated" },
      });
    },
  });
  const raw = '</script>"; window.__escaped = false; //';

  assert.deepEqual(
    await client.executePage("set-session-storage-item", {
      key: "sticky-text",
      value: raw,
    }),
    { kind: "session-storage-mutated" },
  );
  const body = JSON.parse(String(calls[0]?.init?.body)) as Readonly<
    Record<string, unknown>
  >;
  assert.match(String(body.script), /set-session-storage-item/);
  assert.doesNotMatch(String(body.script), /window\.__escaped/);
});

test("direct-eval readiness failure names the endpoint and timeout", async () => {
  const client = new NativeRuntimeDirectEvalClient({
    baseUrl: mac2NativeRuntimeBaseUrl(),
    fetcher: async () => {
      throw new Error("connection refused");
    },
    readinessTimeoutMs: 0,
    pollIntervalMs: 0,
  });

  await assert.rejects(
    client.waitUntilReady(),
    /native E2E runtime side-channel.*127\.0\.0\.1:4445.*0ms.*connection refused/i,
  );
});
