import assert from "node:assert/strict";
import test from "node:test";

import {
  MAC2_NATIVE_POINTER_PORT,
  NativePointerDirectEvalClient,
  mac2NativePointerBaseUrl,
} from "../../../services/nativePointer/directEval.ts";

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

test("Mac2 native-pointer side-channel has one loopback endpoint contract", () => {
  assert.equal(MAC2_NATIVE_POINTER_PORT, 4445);
  assert.equal(mac2NativePointerBaseUrl(), "http://127.0.0.1:4445");
});

test("direct-eval waits for readiness before invoking the test-only plugin", async () => {
  const calls: FetchCall[] = [];
  const responses = [
    jsonResponse({ value: { ready: false } }),
    jsonResponse({ value: { ready: true } }),
    jsonResponse({ value: { protocolVersion: 3 } }),
  ];
  const client = new NativePointerDirectEvalClient({
    baseUrl: mac2NativePointerBaseUrl(),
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
      "plugin:glaze-e2e-native-pointer|capabilities",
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
    /glaze-e2e-native-pointer\|capabilities/,
  );
  assert.doesNotMatch(String(request.script), /arguments\[0\]/);
});

test("direct-eval serializes perform payloads without executable interpolation", async () => {
  const calls: FetchCall[] = [];
  const client = new NativePointerDirectEvalClient({
    baseUrl: mac2NativePointerBaseUrl(),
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
      "plugin:glaze-e2e-native-pointer|perform",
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

test("direct-eval readiness failure names the endpoint and timeout", async () => {
  const client = new NativePointerDirectEvalClient({
    baseUrl: mac2NativePointerBaseUrl(),
    fetcher: async () => {
      throw new Error("connection refused");
    },
    readinessTimeoutMs: 0,
    pollIntervalMs: 0,
  });

  await assert.rejects(
    client.waitUntilReady(),
    /native-pointer side-channel.*127\.0\.0\.1:4445.*0ms.*connection refused/i,
  );
});
