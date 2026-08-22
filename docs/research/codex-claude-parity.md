# Claude Code ↔ Codex/OpenAI parity for Crystal

Status: research note; Part 5 is the controlling architecture recommendation,
not an implementation plan.

Research date: 2026-08-21.

## Question and scope

How can Crystal preserve every behaviour and guarantee it currently relies on
from Claude Code, add an equivalent Codex/OpenAI path, and expose both through
one clean, provider-neutral entrypoint?

This note has five deliberately separate parts:

1. an inventory of what Crystal actually supports today, including inactive
   compatibility code that must not be confused with shipped behaviour;
2. a primary-source comparison with official Codex/OpenAI capabilities;
3. the historical bounded architecture and migration sequence;
4. a focused comparison with Pen.dev and similar user-local agent products; and
5. the controlling architecture for a durable, full agent with resumable chats.

Only primary sources were used: Crystal source/tests, official provider
documentation/source, and the compared products' own documentation,
repositories or published artifacts. Product behaviour inferred from code is
described as such. Product names, defaults, model aliases and hosted feature
availability are time-sensitive.

### Previous bounded implementation scope (historical)

The implementation scope was narrowed after the broad research was completed.
For that bounded MVP, parity meant only the active `LlmProviderPort` surface:

- `complete()`;
- `generateObject()`;
- `listModels()`;
- `stream()` and `streamObject()` continue to throw exactly as they do in the
  Claude adapter;
- the selected model resolves the provider/adapter.

Interactive sessions, provider event streams, MCP, approvals, hooks, subagents,
skills, provider selection UI, and cleanup of existing descriptors/comments are
**OUT OF SCOPE for that MVP**. The only UI/transport addition was a minimal chat
model picker that sends the selected model ID; the provider is always derived
centrally from that model. Parts 3 and 4 preserve this recommendation as
historical context. Part 5 supersedes it for the newly selected durable-agent
direction.

### Parity labels

| Label                   | Meaning                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Direct parity**       | Codex exposes the same semantic capability; only ordinary wire/type translation is needed.                                |
| **Adapter needed**      | The outcome is achievable, but provider lifecycle, policy, events or accounting differ and must be normalized explicitly. |
| **Missing / uncertain** | Official sources do not establish equivalent semantics, or Crystal's current contract itself is inconsistent/incomplete.  |

## Historical bounded conclusion

Crystal does not currently have a general-purpose, interactive Claude Code
runtime in its active product path. Its live path is a bounded server-side
batch pipeline: one planner plus sequential per-section realizers invoke `claude
-p`, require first-party subscription auth, request native JSON schema output,
disable tools and session persistence, validate the returned object again, and
stream **domain draft events** to a development-only client surface. The richer
ACP chat/MCP/permission implementation exists in the private AI package but is
intentionally unreachable from the product.

Codex can cover the active batch path. `codex exec` supports headless execution,
ephemeral runs and structured output; the TypeScript SDK wraps that CLI with a
programmatic interface; App Server provides the strongest officially documented
in-product authentication surface. For the narrow runtime parity, direct
`codex exec` is the smallest adapter and exposes the isolation flags explicitly.

No new agent-runtime abstraction is required for the current scope. Keep
`LlmProviderPort`, add a Codex adapter with the same implemented/unimplemented
methods as Claude, and add a model-to-provider resolver in front of the existing
provider registry. Shared code should be limited to truly identical mechanics
(request correlation, subprocess lifecycle, schema verification and normalized
usage/errors); provider argv, auth and envelope parsing remain in each adapter.

---

# Part 1 — Complete inventory of Crystal's current Claude Code support

## 1.1 The active end-to-end path

```text
Editor chat (development build only)
  → useLiveDraft / DraftGateway
  → oRPC eventIterator: /rpc/frontierDraft/generate
  → authenticated request-scope principal + request AbortSignal
  → bounded draft engine
      → Claude planner subprocess (120 s)
      → Claude realization subprocesses (240 s each)
      → schema validation, compilation, layout and candidate projection
  → planned | section-complete | candidate-revision | candidate | failed
  → local speculative overlay
  → explicit Keep commits; Cancel aborts without committing
```

- The editor creates the live-draft run, but passes it to chat only under the
  compile-time `import.meta.env.DEV` gate
  ([`Layout.tsx:206`](../../packages/client/product/src/features/editor/templates/primary/Layout.tsx#L206),
  [`AiChatSpace.tsx:47`](../../packages/client/product/src/features/editor/ai-chat/AiChatSpace.tsx#L47)).
- The client calls the server route with the caller's `AbortSignal`
  ([`draftGateway.ts:156`](../../packages/client/product/src/features/live-draft/draftGateway.ts#L156)).
  Unknown additive event kinds are skipped, while malformed known events fail
  the run; abort is a quiet cancellation and the underlying iterator is closed
  on every exit
  ([`draftGateway.ts:77`](../../packages/client/product/src/features/live-draft/draftGateway.ts#L77)).
- The browser intentionally owns a narrower mirror of the private server event
  contract. There is no generated/shared schema and compatibility is therefore
  checked only at runtime
  ([`contract.ts:4`](../../packages/client/product/src/features/live-draft/contract.ts#L4)).
- Candidate revisions are monotonic and idempotent by run, candidate, revision
  and source hash. They remain speculative until a terminal candidate and an
  explicit `finish()`; cancellation clears the overlay and aborts the request
  ([`liveDraftRun.ts:376`](../../packages/client/product/src/features/live-draft/liveDraftRun.ts#L376),
  [`liveDraftRun.ts:498`](../../packages/client/product/src/features/live-draft/liveDraftRun.ts#L498)).
- The route fails closed without a trusted request-scope principal and inherits
  a signal aborted when the HTTP response disconnects
  ([`frontier-draft.http.ts:11`](../../.private/crystal-server/apps/server/src/features/frontier-draft/adapters/inbound/frontier-draft.http.ts#L11),
  [`frontier-draft.http.ts:23`](../../.private/crystal-server/apps/server/src/features/frontier-draft/adapters/inbound/frontier-draft.http.ts#L23)).
- Both the product draft runtime and the development evaluator independently
  construct a planner and realizer with the same Claude adapter, `sonnet`, low
  effort and 120/240 second timeouts
  ([`register-frontier-draft-runtime.ts:33`](../../.private/crystal-server/apps/server/src/main/frontier-draft/register-frontier-draft-runtime.ts#L33),
  [`frontier-dev.module.ts:30`](../../.private/crystal-server/apps/server/src/features/frontier-dev/frontier-dev.module.ts#L30)).
  This duplicate composition is the first seam the common entrypoint should
  replace.
- Account ownership follows **where `crystal-server` executes**, not who opens
  the browser. The adapter does not read a token; its subprocess inherits the
  server process's allowlisted home/profile and `CLAUDE_CONFIG_DIR`. When the
  server runs locally under the end user's OS account, Claude uses that user's
  login. In the repository's independently deployed server topology, it would
  instead use the deployment operator/service account. The current editor entry
  is development-gated, but that does not make server execution user-local
  ([root README: independently deployed server](../../README.md#L35),
  [`Layout.tsx:206`](../../packages/client/product/src/features/editor/templates/primary/Layout.tsx#L206)).

## 1.2 Exact guarantees of the active Claude CLI adapter

The authoritative implementation is
[`claude-code-cli.adapter.ts`](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts).

| Concern                                                         | Current behaviour and guarantee                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Process/runtime                                                 | Spawns the external `claude` executable with Node `execFile`, no shell; configurable binary/cwd, 64 MiB output buffer, default 300 s timeout, `SIGTERM` kill signal, and request `AbortSignal` ([lines 75–105](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L75), [lines 207–260](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L207)).                                                                                                                                                                                                                                                                                                             |
| Auth                                                            | Before the first successful call per adapter instance, runs `claude --setting-sources '' auth status --json`. It accepts only `loggedIn: true`, `authMethod: claude.ai`, `apiProvider: firstParty`; API keys, setup/env tokens, Bedrock, Vertex/Agent Platform, Foundry and gateways are rejected. Only success is cached and error details are sanitized ([lines 122–126](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L122), [lines 262–297](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L262)).                                                                                                                                                |
| Environment isolation and account placement                     | Child environment is a strict allowlist: executable path, home/profile, temp, locale and `CLAUDE_CONFIG_DIR`. Provider keys/tokens, cloud credentials, proxies, shell helpers and gateways are not inherited. The CLI therefore discovers credentials belonging to the OS user/config directory of the machine running `crystal-server`; the adapter itself does not read the token ([lines 173–196](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L173)).                                                                                                                                                                                                                                                    |
| Plain completion                                                | Runs `claude -p <flattened prompt> --output-format json --setting-sources ''`, optionally with adapter-level model/effort. System and assistant messages are text-labelled because the CLI receives one prompt ([lines 151–165](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L151), [lines 302–353](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L302)).                                                                                                                                                                                                                                                                                           |
| Structured output                                               | Adds `--json-schema`, disables tools with `--tools ''`, adds `--safe-mode` and `--no-session-persistence`, and validates the returned `structured_output` independently against the requested schema ([lines 358–441](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L358)). Missing/invalid output, schema violation, truncation and missing usage are different domain errors.                                                                                                                                                                                                                                                                                                                               |
| Tools/MCP                                                       | They are **not available in the active path**. Structured generation explicitly disables tools. Plain completion ignores `request.tools` and always returns `toolCalls: []` ([lines 342–349](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L342)). `--setting-sources ''` also avoids project/user settings-backed MCP and customization.                                                                                                                                                                                                                                                                                                                                                                     |
| Streaming                                                       | Provider `stream()` and `streamObject()` throw `not implemented` ([lines 355–357](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L355), [lines 443–445](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L443)). The UI stream is the draft engine's stage/candidate stream, not Claude token or tool streaming.                                                                                                                                                                                                                                                                                                                                         |
| Sessions/resume                                                 | Structured calls are explicitly stateless and non-persistent. There is no resume, fork, reconnect or transcript API in the active adapter.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Configuration, hooks, skills, commands, instructions, subagents | Not intentionally loaded by this adapter. There is no corresponding application contract or event mapping. Managed/global behaviour not controlled by `--setting-sources ''` remains an isolation risk rather than a supported feature.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Model selection                                                 | Runtime composition pins the Claude alias `sonnet` and `effort: low`; the adapter also accepts another exact alias/id. `listModels()` returns one static descriptor named `claude-code-cli`, not live model discovery ([lines 39–55](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L39), [lines 238–248](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L238)).                                                                                                                                                                                                                                                                                       |
| Sampling contract                                               | `maxTokens`, `temperature`, `topP` and `stop` exist in the shared request type but are never forwarded. This is an unsupported promise in the present port, not provider parity ([`ai.types.ts:62`](../../.private/crystal-server/apps/server/src/features/ai/domain/ai.types.ts#L62)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Protocol                                                        | Parses one JSON result envelope. Non-JSON, `is_error`, missing `result`, missing structured output and maximum-token stop are handled explicitly. The adapter does not consume `stream-json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Cancellation/errors                                             | The request signal reaches auth and model subprocesses. Abort/process termination, CLI failures, invalid envelopes, truncation, schema invalidity and missing usage become distinct failure paths. The outer client treats user abort as cancellation, not `failed`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Usage/cost                                                      | Input usage folds ordinary, cache-read and cache-creation tokens; absent usage stays absent. `total_cost_usd` is evidence-only and never enters the completion/ledger response ([lines 132–149](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L132), [lines 452–464](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L452)). The adapter is a quality-only arm on the executing OS user's subscription—end user for a local executor, operator/service account for a central deployment—and opens no paid ledger branches ([lines 57–73](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L57)). |
| Telemetry                                                       | Request IDs and structured logs exist around the pipeline. The adapter records normalized usage but does not integrate Claude Code OpenTelemetry or token-level event traces.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### Contract defects that must not be copied

The generic [`LlmProviderPort`](../../.private/crystal-server/apps/server/src/features/ai/domain/ports/llm-provider.port.ts)
requires complete, stream, structured stream and model-list operations from every
provider. The Claude descriptor claims `tools: true`, even though the active
adapter ignores requested tools; it also advertises one static 200k-context
model while the actual model is selected separately. The sampling request
requires `maxTokens` but Claude ignores it. These are capability and interface
defects, not features to reproduce in Codex.

## 1.3 Behaviour enforced by tests

The Claude adapter's unit suite covers headless JSON invocation; strict
environment selection; acceptance of first-party subscription auth and
rejection of every supported alternate credential/provider shape; sanitized
auth errors; success-only auth caching; system-message labelling; cache token
accounting; absence-preserving usage; exclusion of external cost; model/effort;
invalid/missing/truncated structured output; schema conformance; stateless,
tool-free structured flags; signal forwarding; and static model description
([`claude-code-cli.adapter.test.ts`](../../.private/crystal-server/apps/server/__tests__/features/ai/adapters/outbound/claude-code-cli.adapter.test.ts)).

Opt-in live tests (`LIVE_PROVIDER_TESTS=1`) exercise a real conformant object and
non-zero usage. Draft route, engine, compiler, projection and client-run suites
then test the higher-level stream and explicit-commit semantics independently
of provider details. This separation should be preserved for Codex.

## 1.4 The ACP compatibility layer is dormant, not current product support

Crystal also contains an `ACPChatTransport` built on
`@agentclientprotocol/sdk`. It can spawn an injected agent CLI, initialize ACP
over NDJSON/stdin/stdout, create a cwd-scoped session, attach Crystal's HTTP MCP
server with a bearer token, reuse that session across messages, prepend a
system prompt only once, translate text/reasoning/tool updates to AI SDK chunks,
request permission from a FIFO UI queue, cancel the ACP session and kill a dead
process
([`transport.ts:46`](../../.private/crystal-ai/packages/ai/src/features/llm/acp/transport.ts#L46),
[`transport.ts:161`](../../.private/crystal-ai/packages/ai/src/features/llm/acp/transport.ts#L161),
[`transport.ts:243`](../../.private/crystal-ai/packages/ai/src/features/llm/acp/transport.ts#L243),
[`mapUpdate.ts:20`](../../.private/crystal-ai/packages/ai/src/features/llm/acp/mapUpdate.ts#L20),
[`permission.ts:44`](../../.private/crystal-ai/packages/ai/src/features/llm/acp/permission.ts#L44)).

Its limitations are equally explicit: `reconnectToStream()` always returns
`null`; no persistent resume/fork, auth/model discovery, configuration
isolation, hooks/skills/subagents or usage/cost mapping is implemented; plan and
unsupported media updates are ignored. More importantly, architecture tests
require that the active product has no reachable ACP, editor MCP bridge,
render-agent host or dependencies on `@repo/ai`/`@repo/ai-mcp`
([`noLegacyAi.architecture.test.ts:19`](../../packages/client/product/__tests__/platform/noLegacyAi.architecture.test.ts#L19),
[`buildKind.architecture.test.ts:55`](../../packages/client/product/__tests__/platform/buildKind.architecture.test.ts#L55)).

Therefore ACP is useful prior art for event and permission normalization, but it
is not a shipped parity baseline and should not become the universal provider
contract by default.

---

# Part 2 — Official Claude Code and Codex/OpenAI capability comparison

## 2.1 Which Codex integration surface fits which job

| Surface              | Official capability                                                                                                                                                                                                                                                                                                                          | Recommended Crystal role                                                                                                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `codex exec`         | Headless/CI execution; progress on stderr or JSONL with `--json`; default read-only sandbox; `--ephemeral`; `--output-schema` and final-output file; required MCP handling; resume by thread ID or latest run ([official non-interactive guide](https://learn.chatgpt.com/docs/non-interactive-mode)).                                       | Fallback batch adapter, diagnostics and live smoke tests. It matches today's `claude -p` shape but is too process-oriented for the future UI.                                                                                                    |
| TypeScript Codex SDK | Server-side Node library `@openai/codex-sdk` that drives the bundled CLI/JSONL; start a thread, run with output schema and abort signal, continue the same thread, or resume by ID; exposes model/effort/sandbox/approval/web-search/cwd, environment and config overrides ([official SDK guide](https://learn.chatgpt.com/docs/codex-sdk)). | Convenient programmatic surface, but it does not explicitly expose every isolation flag used by direct exec (`--ignore-user-config`, `--ignore-rules`, `--ephemeral`). Use only after an isolation conformance test proves the required profile. |
| Codex App Server     | Long-running JSON-RPC integration with auth, model discovery, threads, turns, streamed typed items, approvals, MCP, sandbox policies, output schemas, interruption and history ([official App Server guide](https://learn.chatgpt.com/docs/app-server)).                                                                                     | **Preferred long-term adapter** and only official surface broad enough for rich Crystal chat/session/tool parity. Run it behind the server/native trust boundary, never in the browser.                                                          |
| Raw OpenAI API       | Direct Responses/API-key billing rather than the Codex product runtime and ChatGPT subscription semantics.                                                                                                                                                                                                                                   | A separate `openai-api` auth/billing adapter, not an interchangeable alias for `codex-chatgpt`.                                                                                                                                                  |

App Server uses a JSON-RPC-style protocol with JSONL over stdio. Clients initialize
once, then `thread/start|resume|fork`, `turn/start|steer|interrupt`, receive
thread/turn/item notifications, and finish on `turn/completed`. `turn/start`
supports model, reasoning effort, cwd, approval and sandbox policies plus
`outputSchema`; event items cover text, reasoning, plans, commands, file changes
and MCP calls. These semantics are a closer long-term fit than scraping CLI
stdout ([App Server lifecycle and API](https://learn.chatgpt.com/docs/app-server)).

## 2.2 Feature-by-feature parity matrix

This table covers both the active Crystal requirement and richer agent features
that exist in official runtimes but are not currently wired into the product.

For implementation, only the rows needed by `complete`, `generateObject`,
`listModels`, subprocess cancellation/auth/usage/error mapping and the unchanged
domain draft stream are **CURRENT SCOPE**. Streaming provider output, resume,
tools/MCP, permissions, sandbox expansion, native instructions, skills, hooks,
subagents, compaction, provider selection, other native/UI bridge changes and
provider telemetry are **RESEARCH ONLY — OUT OF SCOPE**. A minimal chat model
picker and transport of the selected model ID are current scope; the provider
is never a separate user choice and is derived only from that model. In
particular, the broader features' presence in this matrix is not a recommendation
to add them.

| Capability / guarantee             | Claude Code and Crystal today                                                                                                                                                                                                                                                                                                                                                                            | Official Codex/OpenAI equivalent                                                                                                                                                                                                                                                            | Assessment                                                                                                                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Headless single prompt             | Active: `claude -p`, one JSON envelope. Official Claude also offers `-p`, stdin, JSON and `stream-json` ([Claude CLI](https://code.claude.com/docs/en/cli-reference), [headless](https://code.claude.com/docs/en/headless)).                                                                                                                                                                             | `codex exec`, SDK `thread.run()`, or App Server thread + turn.                                                                                                                                                                                                                              | **Direct parity**.                                                                                                                                                                                       |
| Native structured object           | Active: `--json-schema`, local schema revalidation, fail on missing usage/truncation.                                                                                                                                                                                                                                                                                                                    | `codex exec --output-schema`/`-o`; App Server `turn/start.outputSchema`.                                                                                                                                                                                                                    | **Direct parity**, with an adapter to map terminal item/output and independently validate the schema.                                                                                                    |
| Domain draft stream                | Active: planner/section/candidate events are produced by Crystal, not Claude.                                                                                                                                                                                                                                                                                                                            | Provider-independent; the same draft engine can consume Codex structured results.                                                                                                                                                                                                           | **Direct parity** if the provider stays below the draft engine.                                                                                                                                          |
| Token/tool/reasoning stream        | Active Claude adapter: absent. Dormant ACP maps text, thoughts and tool status. Official Agent SDK has raw API deltas, complete assistant messages and a terminal result ([Claude streaming output](https://code.claude.com/docs/en/agent-sdk/streaming-output)).                                                                                                                                        | App Server emits typed thread/turn/item notifications and token usage; `codex exec --json` emits JSONL item/error/turn events.                                                                                                                                                              | **Adapter needed** for one canonical event union. This is new active functionality, not required to preserve today's path.                                                                               |
| Process ownership                  | Active: one process per completion plus auth preflight.                                                                                                                                                                                                                                                                                                                                                  | `codex exec` can match this; SDK/App Server favour a runtime/thread lifecycle.                                                                                                                                                                                                              | **Adapter needed**; lifecycle belongs inside each adapter, not the shared use case.                                                                                                                      |
| Cancellation                       | Active: AbortSignal → child signal/SIGTERM; client abort is quiet. Claude SDK interrupt is strongest in streaming mode and requires consuming its terminal result.                                                                                                                                                                                                                                       | App Server `turn/interrupt`, followed by terminal `turn/completed` with interrupted status.                                                                                                                                                                                                 | **Direct semantic parity**, **adapter needed** for graceful interrupt, terminal drain and hard-kill fallback.                                                                                            |
| Resume/continue/fork               | Active: deliberately absent/non-persistent. Official Claude sessions support continue, resume by ID, fork and external `SessionStore`; transcripts are JSONL and do not capture filesystem state ([Claude sessions](https://code.claude.com/docs/en/agent-sdk/sessions), [session storage](https://code.claude.com/docs/en/agent-sdk/session-storage)).                                                  | App Server and SDK support start/resume; App Server also forks, lists, reads, archives and compacts persisted threads. `codex exec resume` covers CLI.                                                                                                                                      | **Direct parity** for a future stateful mode; storage and filesystem-version guarantees need an application adapter.                                                                                     |
| Ephemeral/no persistence           | Active: `--no-session-persistence`.                                                                                                                                                                                                                                                                                                                                                                      | `codex exec --ephemeral`; App Server/SDK thread persistence must be selected/configured explicitly.                                                                                                                                                                                         | **Direct parity** in exec; **adapter needed** elsewhere.                                                                                                                                                 |
| First-party subscription auth only | Active: machine-readable Claude auth status accepts only claude.ai/firstParty. Official docs warn third-party products generally may not offer claude.ai subscription login without prior Anthropic approval ([Claude authentication](https://code.claude.com/docs/en/authentication)).                                                                                                                  | `codex login status`; App Server `account/read` returns machine-readable `account.type` (`chatgpt`/`apiKey`) and plan type; managed ChatGPT login and API-key auth are distinct.                                                                                                            | **Adapter needed**. Define `claude-subscription`, `codex-chatgpt`, and `openai-api` as different auth/billing profiles. Claude commercial authorization is an external blocker, not code parity.         |
| Quality-only external cost         | Active: subscription calls open no paid ledger branch; reported external cost is evidence only. Official Claude result cost includes the whole agent tree while basic usage may not include subagents ([Claude cost tracking](https://code.claude.com/docs/en/agent-sdk/cost-tracking)).                                                                                                                 | Codex terminal usage exposes input, cached input, output and reasoning output tokens. ChatGPT-plan limits and API-key billing are different regimes.                                                                                                                                        | **Adapter needed**. Normalize token evidence, never manufacture USD or mix subscription and API ledger arms.                                                                                             |
| Model and effort                   | Active: fixed `sonnet`/low, static descriptor. Official Claude supports aliases, exact IDs, per-agent/skill settings and allowlists ([Claude model config](https://code.claude.com/docs/en/model-config)).                                                                                                                                                                                               | App Server `model/list` returns current models, supported efforts/modalities/personality/defaults; turn-level model/effort are supported.                                                                                                                                                   | **Direct parity**, but select by capability/logical tier and discover at runtime. Do not hardcode transient aliases in domain code.                                                                      |
| Sampling parameters                | Shared Crystal port promises maxTokens/temperature/topP/stop; active Claude path ignores them.                                                                                                                                                                                                                                                                                                           | Codex agent surfaces expose reasoning/model controls, not a guaranteed 1:1 sampling contract for every field.                                                                                                                                                                               | **Missing / uncertain**. Remove unsupported required knobs or expose per-operation capability/config, rather than emulate silently.                                                                      |
| Tools                              | Active structured path disables all tools; plain path ignores definitions despite claiming support. Official Claude distinguishes available tools, `allowedTools` pre-approval and `disallowedTools` removal ([Claude tools](https://code.claude.com/docs/en/tools-reference)).                                                                                                                          | Codex App Server reports command/file/MCP/dynamic-tool items; config can disable shell and other tool surfaces.                                                                                                                                                                             | **Direct parity** for `tools: none`; **adapter needed** for a future tool loop and approvals. Fix current false descriptor first.                                                                        |
| MCP transports/config              | Inactive ACP attaches one HTTP Crystal MCP server. Official Claude supports stdio, Streamable HTTP, legacy SSE/WebSocket, scopes, OAuth, resources, prompts and elicitation ([Claude MCP](https://code.claude.com/docs/en/mcp)).                                                                                                                                                                         | Codex supports stdio and Streamable HTTP, bearer/OAuth, project/user config, server instructions, allow/deny lists, required servers, timeouts and approval policies ([Codex MCP](https://learn.chatgpt.com/docs/extend/mcp)).                                                              | **Adapter needed** for the common subset. Legacy Claude SSE/WebSocket and richer content/status semantics are provider-specific; required-server fail-closed behaviour must be explicit.                 |
| Permissions/approvals              | Active: none because tools are off. Dormant ACP has FIFO choice/timeout/deny. Official Claude decision order is hooks → deny → ask → mode → allow → callback and supports default/dontAsk/acceptEdits/bypass/plan/auto ([Claude SDK permissions](https://code.claude.com/docs/en/agent-sdk/permissions)).                                                                                                | App Server sends server-initiated command/file approval requests with accept, session-accept, decline or cancel; also permission requests/MCP elicitation.                                                                                                                                  | **Adapter needed**. Normalize intent and scope, preserve provider-specific choices as metadata, default fail-closed when no UI can answer.                                                               |
| Sandbox                            | Active batch generation disables tools; process itself is not placed in an additional Crystal sandbox. Claude Bash sandbox is Seatbelt/bubblewrap, mostly broad-read/cwd-write, does not cover every tool and may fall back unless configured fail-closed ([Claude sandbox](https://code.claude.com/docs/en/sandboxing)).                                                                                | Codex supports OS-enforced read-only, workspace-write and full-access policies, with network separate/off by default and protected metadata ([Codex sandboxing](https://learn.chatgpt.com/docs/sandboxing), [approvals/security](https://learn.chatgpt.com/docs/agent-approvals-security)). | **Adapter needed**; policy names are not equivalent. Express allowed effects (read roots, write roots, network, fallback) in the domain, then compile per provider.                                      |
| Configuration isolation            | Active uses env allowlist, empty setting sources, safe mode, tools off and no persistence. Official Claude `--bare` disables hooks/skills/commands/agents/plugins/MCP/memory/CLAUDE.md, but managed/global/connectors still require host isolation ([Claude headless](https://code.claude.com/docs/en/headless), [SDK feature loading](https://code.claude.com/docs/en/agent-sdk/claude-code-features)). | `codex exec --ignore-user-config --ignore-rules --ephemeral`, explicit config overrides (disable shell, multi-agent, apps, web search and project docs), and isolated config home can approximate deterministic mode.                                                                       | **Adapter needed; exact full parity uncertain**. Define a tested `deterministicBare` profile and use an isolated runtime home/filesystem, not a single flag.                                             |
| Instructions/memory                | Active: intentionally not loaded. Official Claude supports managed/user/project/local `CLAUDE.md`, rules, lazy subdirectory loading and auto-memory; `CLAUDE.md` is guidance, not enforcement ([Claude memory](https://code.claude.com/docs/en/memory)).                                                                                                                                                 | Codex reads global then root-to-cwd `AGENTS.md`, with closer files overriding, plus configured fallback filenames ([Codex AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)).                                                                                        | **Adapter needed**. Use a canonical application instruction, then explicitly choose whether provider-native repository instructions are enabled. Never assume CLAUDE.md and AGENTS.md merge identically. |
| Skills/commands                    | Active: not loaded. Official Claude skills use `SKILL.md`, may auto-invoke or run as slash commands, set tools/model/effort/context/hooks; legacy `.claude/commands` remains supported ([Claude skills](https://code.claude.com/docs/en/skills), [commands](https://code.claude.com/docs/en/commands)).                                                                                                  | Codex skills use `SKILL.md`, optional scripts/references/assets, explicit or implicit invocation, repository `.agents/skills`, and plugins ([Codex skills](https://learn.chatgpt.com/docs/build-skills)).                                                                                   | **Adapter needed**. A portable skill subset is possible, but frontmatter, discovery roots, command semantics and hooks differ.                                                                           |
| Hooks                              | Active: not loaded. Official Claude supports command/HTTP/MCP/prompt and experimental agent handlers across a broad lifecycle; SDK callback coverage differs by language ([Claude hooks](https://code.claude.com/docs/en/hooks), [SDK hooks](https://code.claude.com/docs/en/agent-sdk/hooks)).                                                                                                          | Codex supports lifecycle hooks including pre/post tool, permissions, prompt, compaction, subagent/session start/stop; not every hosted tool is hookable ([Codex hooks](https://learn.chatgpt.com/docs/hooks)).                                                                              | **Adapter needed**. Define only stable business/audit events as shared hooks; keep provider lifecycle hooks behind an escape hatch. No 1:1 event-set guarantee.                                          |
| Subagents                          | Active: not loaded. Official Claude subagents have isolated or forked context, tools/model/effort/MCP/skills/hooks/memory, foreground/background, worktrees, resume and bounded nesting/concurrency ([Claude subagents](https://code.claude.com/docs/en/sub-agents)).                                                                                                                                    | Codex supports parallel custom agents with models/instructions; agent threads are inspectable and inherit sandbox/permission mode ([Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)).                                                                        | **Adapter needed**. Common core: role, instructions, model policy, tool policy, maximum concurrency/depth and parent correlation. Background/resume/team details remain provider-specific.               |
| Context/compaction                 | Active: single stateless prompts. Official Claude persists transcript, supports compaction hooks and file checkpointing with documented exclusions.                                                                                                                                                                                                                                                      | App Server exposes thread persistence and compact operations; token usage/context errors are typed.                                                                                                                                                                                         | **Adapter needed**; persistence does not version filesystem state for either provider. Store Crystal workspace revision/hash alongside thread IDs.                                                       |
| Errors                             | Active maps a small JSON envelope into domain errors. Official Claude SDK has result subtypes plus auth/billing/rate/invalid/server/unknown errors, and can emit both a terminal error result and an exception; parsers must tolerate unknown values ([Claude SDK references](https://code.claude.com/docs/en/agent-sdk/typescript)).                                                                    | App Server distinguishes context window, usage limit, HTTP/stream retry, bad request, unauthorized, sandbox, internal and other errors, with terminal failed/interrupted status.                                                                                                            | **Adapter needed**. Preserve stable domain categories plus retryability/provider code/raw evidence; unknown must remain forward-compatible.                                                              |
| Native/UI bridge                   | Active browser receives only Crystal domain events from a trusted server; no provider credential reaches it. Official Claude has separate Desktop/IDE/web/native surfaces with differing features ([Claude platforms](https://code.claude.com/docs/en/platforms)).                                                                                                                                       | App Server is explicitly intended for deep product integrations.                                                                                                                                                                                                                            | **Direct architectural parity**: keep the browser thin; host App Server/SDK/CLI behind the existing server or a trusted native sidecar and expose typed Crystal RPC/SSE.                                 |
| Telemetry                          | Active: logs/request IDs + normalized usage, no provider-native OTel. Claude CLI/SDK can export OTel metrics/logs/traces, with content redacted by default ([Claude monitoring](https://code.claude.com/docs/en/monitoring-usage), [SDK observability](https://code.claude.com/docs/en/agent-sdk/observability)).                                                                                        | App Server client info, service/tags, item/usage events and feedback upload support integration telemetry.                                                                                                                                                                                  | **Adapter needed**. Use one Crystal trace/run ID, W3C trace context where available, redact provider payloads by default, and separately record provider-native session/turn IDs.                        |
| Testing/replay                     | Active has strong injected-process unit tests and opt-in live tests. Official Claude supports safe/bare modes, injected SDK transport in Python and observable protocol, but documents no stable mock model or deterministic replay harness.                                                                                                                                                             | Codex JSONL/JSON-RPC boundaries are fixture-friendly; official docs do not promise deterministic model replay.                                                                                                                                                                              | **Adapter needed**. Contract fixtures + fake process/App Server + opt-in live capability tests; never assert generated prose.                                                                            |

## 2.3 Important non-equivalences

1. **Subscription identity is not a generic credential.** Claude subscription,
   ChatGPT subscription and OpenAI API-key traffic have different authorization,
   policy, limits and accounting. Provider selection must include an auth/billing
   profile, not only a model name.
2. **Sandbox labels are not portable.** Claude's Bash-focused sandbox and
   Codex's runtime sandbox cover different operations and have different read,
   write, network and fallback defaults.
3. **Native configuration is not portable.** `CLAUDE.md` versus `AGENTS.md`,
   settings precedence, skill roots/frontmatter, hook lifecycles, MCP scopes and
   subagent inheritance differ. A shared `enabled: true` boolean would conceal
   meaningful behaviour.
4. **Provider streams are not the product stream.** Crystal's current
   `planned`/candidate stream is a stable application protocol. Codex item events
   and Claude SDK messages should remain below it unless a new interactive agent
   surface explicitly consumes canonical agent events.
5. **ACP is not the common denominator.** Crystal's ACP layer is inactive and
   incomplete, while Codex's official deep-integration protocol is App Server
   JSON-RPC. ACP may be one adapter later, but making it the domain port would
   couple the product to the narrowest and least-proven surface.

## 2.4 Product-support and terms evidence for a user-authenticated desktop app

> This section records product documentation, open-source licensing and terms
> evidence. It is not legal advice and does not decide which agreement applies
> to a particular company, geography, account or distribution model. Terms can
> change; a commercial launch should review the then-current agreement with
> qualified counsel or obtain written confirmation from OpenAI.

### Short answer

**Yes: OpenAI officially documents building an application's own product UI on
Codex App Server, and App Server officially supports a Codex-managed ChatGPT
account login.** The App Server page says to use it for a deep integration in
one's own product, including authentication, history, approvals and streamed
events. Its auth API supports browser and device-code ChatGPT login, persists
and refreshes tokens itself, and reports account/plan type through
`account/read` ([App Server introduction](https://learn.chatgpt.com/docs/app-server),
[App Server auth endpoints](https://learn.chatgpt.com/docs/app-server)). The
official platform article is equally explicit: use App Server when the agent is
part of the product, while the application owns the interface and workflow
([Codex as a platform](https://learn.chatgpt.com/blog/codex-as-a-platform)).

This is strong **product-support evidence** for a local desktop integration. It
is not, by itself, a blanket legal conclusion that every consumer subscription
may be resold, pooled, remotely operated or used for unlimited unattended
commercial service. The applicable Terms still prohibit credential sharing,
reselling account access, bypassing limits and other misuse. The clean supported
shape is one user, one local Codex identity, and requests charged to that user's
own plan/workspace or API account.

### Supported integration surfaces

| Surface          | What OpenAI officially supports                                                                                                                                                                                                                                                                                                                                                  | Authentication evidence                                                                                                                                                                                                                                                                                                                             | Relevance to Crystal                                                                                                                                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `codex exec`     | CLI documentation supports repeatable scripts, pipelines and bounded non-interactive work; `--json`, structured schema/output and ephemeral execution are documented ([Codex CLI](https://learn.chatgpt.com/docs/codex/cli), [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)).                                                                       | It uses the CLI's stored login. `codex login` is the default browser-based ChatGPT flow, `codex login --device-auth` is the documented headless fallback, `codex login status` identifies the active method, and API-key login is separate ([Codex authentication](https://learn.chatgpt.com/docs/auth)).                                           | Best technical fit for the current narrow `complete`/`generateObject` adapter. The user should authenticate locally; Crystal should not read or proxy the token.                                                             |
| TypeScript SDK   | The official docs say it can be integrated into one's own application. The official repo states that it wraps `@openai/codex`, spawns the CLI and exchanges JSONL; it supports buffered/streamed runs and output schema ([SDK docs](https://learn.chatgpt.com/docs/codex-sdk), [SDK repository README](https://github.com/openai/codex/tree/main/sdk/typescript)).               | It inherits the local Codex CLI authentication rather than defining a separate public OAuth client.                                                                                                                                                                                                                                                 | Supported programmatic wrapper, but not necessary for the current port and does not expose every direct exec isolation flag.                                                                                                 |
| Codex App Server | The official page explicitly says “Embed Codex into your product” and recommends it for own-product authentication and lifecycle. The documented stable local transport is stdio JSONL; WebSocket is experimental/unsupported for production ([App Server](https://learn.chatgpt.com/docs/app-server)).                                                                          | `account/login/start` supports `chatgpt` browser flow and `chatgptDeviceCode`; Codex owns OAuth, token persistence and refresh. `chatgptAuthTokens` is experimental and only for hosts already owning the user's ChatGPT auth lifecycle. `account/read` exposes account/plan details ([auth endpoints](https://learn.chatgpt.com/docs/app-server)). | Strongest official basis for an in-app “Sign in with ChatGPT” experience. It is broader than current runtime scope, so keep it as the authentication/product-integration option rather than adding interactive features now. |
| API key          | Official authentication docs describe API-key login as usage-based access and recommend it for programmatic CLI/CI. The OpenAI Services Agreement expressly grants API integration into customer applications made available to end users ([authentication](https://learn.chatgpt.com/docs/auth), [OpenAI Services Agreement](https://openai.com/policies/services-agreement/)). | User/customer supplies an API key; usage follows API-organization retention/settings and standard API billing, not ChatGPT plan credits. Keys may not be bought, sold or transferred.                                                                                                                                                               | Clearest conventional business/API route, but it is not equivalent to “use my ChatGPT subscription” and must remain a separate billing/auth profile.                                                                         |

### Recommended local subscription-auth flow

For a Crystal desktop build that lets each user spend their own ChatGPT plan,
the strongest documented pattern is:

1. Run the official Codex binary/App Server locally under that OS user. Do not
   send their Codex credential to Crystal's servers.
2. For today's narrow provider adapter, invoke `codex exec` after a user-owned
   `codex login`; check only machine-readable auth/account state. For an embedded
   sign-in screen, use App Server `account/read` and
   `account/login/start(type: "chatgpt")`, or
   `chatgptDeviceCode` when the browser callback cannot work.
3. Let Codex own token issuance, refresh and storage. Official docs say cached
   credentials live in the OS keyring or `CODEX_HOME/auth.json` and must be
   treated like a password. Crystal should not parse, copy, sync or upload that
   file ([credential storage](https://learn.chatgpt.com/docs/auth)).
4. Confirm the returned account is `chatgpt`, preserve workspace/plan controls,
   and never fall back silently to an operator API key or shared account.
5. Keep execution local/trusted. OpenAI's auth docs explicitly warn not to expose
   programmatic Codex execution in untrusted or public environments. Enterprise
   unattended automation has a separate documented access-token mechanism for
   trusted scripts/private CI runners; general API calls should still use API
   keys ([automation authentication](https://learn.chatgpt.com/docs/auth)).

The current Claude adapter uses the account found through the executing
`crystal-server` process's home/config environment. That is the end user's
subscription only when the executor/server is local under that user's OS
account; in the independently deployed topology it is the operator/service
account. Codex has the same placement constraint. The supported user-account
desktop shape is a user-local sidecar/process; a centrally hosted Crystal
service should use its own business/API agreement and per-end-user controls
rather than copying consumer auth caches.

### Automation, credential sharing and plan limits

- OpenAI documents `codex exec`, SDK use, scripts and CI, so automation through
  those supported surfaces is product-supported. For non-interactive enterprise
  automation that needs ChatGPT workspace entitlements, Codex access tokens are
  explicitly limited to trusted scripts, schedulers and private CI.
- Consumer/individual Terms prohibit sharing account credentials or making the
  account available to another person. The business agreement likewise bars
  shared individual logins and reselling/leasing account access
  ([Europe Terms of Use](https://openai.com/policies/terms-of-use/),
  [OpenAI Services Agreement](https://openai.com/policies/services-agreement/)).
- The business agreement also prohibits circumventing usage limits, transferring
  API keys and extracting data except as permitted through the Services. Calling
  documented App Server/SDK/exec output surfaces is product-documented; this
  report does not infer permission for undocumented scraping or auth reuse.
- The authentication method determines workspace controls, retention/residency
  and billing. A ChatGPT login follows its workspace/plan; an API key follows
  the API organization and standard API rates
  ([Codex authentication](https://learn.chatgpt.com/docs/auth)).

### Redistribution and bundling

The official `openai/codex` repository contains CLI, App Server and SDK sources,
is Apache-2.0 licensed, and the TypeScript SDK package itself declares
Apache-2.0. The license grants reproduction/distribution in source or object
form subject to its conditions, including providing the license, marking
modified files, retaining relevant notices and carrying the repository NOTICE
where required ([official repository](https://github.com/openai/codex),
[license and redistribution conditions](https://github.com/openai/codex/blob/main/LICENSE),
[SDK package metadata](https://github.com/openai/codex/blob/main/sdk/typescript/package.json)).

That is evidence for redistributing the **open-source harness/software** under
its license. It does not bundle or transfer model-service entitlement: OpenAI's
platform article expressly separates the open-source harness/integration layer
from model access and managed services
([Codex as a platform](https://learn.chatgpt.com/blog/codex-as-a-platform)).
The Apache license also does not grant OpenAI trademarks beyond reasonable
attribution. Before shipping a binary, Crystal must inventory the exact release,
its `NOTICE`, transitive dependencies, update/security mechanism and branding.

Official sources reviewed here do **not** establish all of the following:

- a special redistribution agreement or support/SLA for a Crystal-bundled
  prebuilt Codex binary beyond the open-source license;
- a right to resell or pool ChatGPT subscription access, share one account among
  users, or route end-user work through Crystal's/operator's subscription;
- a right for Crystal to collect ChatGPT OAuth tokens on its own backend;
- that experimental host-supplied `chatgptAuthTokens` or App Server WebSocket are
  production-supported;
- that every ChatGPT plan/workspace enables Codex or every model indefinitely;
- that a consumer subscription automatically satisfies a company's commercial,
  privacy, support or data-processing requirements.

### Contrast with Anthropic/Claude Code

Anthropic's current position is materially stricter and explicit. Its official
legal/compliance page says subscription OAuth is for ordinary use of Claude
Code/native Anthropic applications; third-party developers may not offer
Claude.ai login or route Free/Pro/Max credentials on users' behalf, and products
using Claude capabilities should use an API key through Console or a supported
cloud provider ([Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)).

The surrounding terms evidence points the same way without replacing the
product-specific restriction: Anthropic's Consumer Terms prohibit sharing
credentials/account access and restrict automated or non-human access except
through expressly allowed surfaces, while its Commercial Terms prohibit resale
of the services unless Anthropic approves it
([Anthropic Consumer Terms](https://www.anthropic.com/legal/consumer-terms),
[Anthropic Commercial Terms](https://www.anthropic.com/legal/commercial-terms)).

Therefore Crystal's present first-party Claude subscription adapter is a
technical implementation but **not evidence of an officially supported
third-party end-user subscription integration**. For Claude, the documented
third-party production route is API/cloud-provider auth unless Anthropic gives
separate approval. For Codex, by contrast, OpenAI explicitly documents own-
product App Server integration and Codex-managed ChatGPT account login. The
remaining caution is terms/application-specific, not an absence of product
documentation.

---

# Part 3 — Historical architecture for the previous narrow scope

## 3.1 Keep the existing port as the single entrypoint

Do not add an `AgentRuntime`, session abstraction, canonical agent event stream
or capability framework. The current use cases already depend on the correct
minimal seam:

```ts
interface LlmProviderPort {
  complete(request: CompletionRequest): Promise<CompletionResponse>;
  generateObject(request: ObjectRequest): Promise<ObjectResponse>;
  listModels(): Promise<readonly ModelDescriptor[]>;
  stream(request: CompletionRequest): AsyncIterable<StreamChunk>; // throws
  streamObject(request: ObjectRequest): AsyncIterable<StreamChunk>; // throws
}
```

Implement `CodexCliAdapter` behind exactly this port. Match Claude behaviour:

- `complete` returns one normalized final text response;
- `generateObject` requests native schema output, parses it, validates it again
  with the shared schema verifier, requires usable usage and distinguishes
  truncation/invalid output/provider failure;
- `listModels` returns the configured Codex model descriptors needed by routing;
- `stream` and `streamObject` deliberately throw `not implemented`;
- `AbortSignal`, timeout, environment isolation and external-cost evidence obey
  the same application guarantees while provider-specific flags stay local.

The existing `CompletionRequest.provider` can be validated after model
resolution for compatibility, but the **selected model is authoritative for
routing**. A contradictory provider/model pair must fail rather than silently
calling a different provider.

## 3.2 Minimal routing and composition

```text
FrontierDraft / FrontierDev
           |
           | complete / generateObject / listModels
           v
   model-selected LlmProviderPort call
           |
           v
   ModelProviderResolver(model)
           |
           v
     ProviderRegistryPort
        /             \
       v               v
ClaudeCodeCliAdapter   CodexCliAdapter
```

The smallest clean addition is a resolver from the selected model to a
registered `LlmProviderPort`. It may be a dedicated port or a model-aware method
on the existing provider registry:

```ts
interface ModelProviderResolverPort {
  resolve(model: ModelId): ProviderId;
}
```

Build the model-to-provider map from explicit application configuration and the
adapters' supported model descriptors. Fail during composition when the same
model ID maps to multiple adapters, and fail the request when a model is
unknown. If both `provider` and `model` remain in the request during migration,
resolve by model and use `provider` only as a consistency check.

Register both adapters once in the server composition root. Frontier Draft and
Frontier Dev should depend on the same registry/resolver and configured planner
and realizer model IDs; neither feature should import a concrete adapter or
duplicate provider timeouts and model descriptors. This keeps the current port
as the single invocation seam and avoids a second agent-runtime abstraction.

## 3.3 Shared code versus provider-owned code

| Concern                                         | Shared                                               | Claude adapter                   | Codex adapter                                              |
| ----------------------------------------------- | ---------------------------------------------------- | -------------------------------- | ---------------------------------------------------------- |
| Domain requests/responses and errors            | Yes                                                  | Uses them                        | Uses them                                                  |
| JSON Schema preflight and terminal revalidation | `assertVerifiableJsonSchema` / `findSchemaViolation` | Uses them                        | Uses them                                                  |
| Model routing                                   | Resolver/registry                                    | Declares supported Claude models | Declares supported Codex models                            |
| Process lifecycle primitives                    | Optional small subprocess helper                     | Supplies Claude argv/protocol    | Supplies Codex argv/protocol                               |
| Auth preflight                                  | Common result shape only                             | Claude subscription rules        | `codex login status` or App Server `account/read` evidence |
| Output and usage parsing                        | No                                                   | Claude JSON result               | Codex JSONL terminal events                                |
| Isolation flags and environment                 | No                                                   | Claude-specific                  | Codex-specific                                             |

A shared subprocess helper is justified only for genuinely identical mechanics:
`execFile`, an environment allowlist, timeout/`AbortSignal`, graceful termination
followed by a bounded forced kill, bounded stdout/stderr and safe diagnostics.
Exact argv, config isolation, auth, parsing and usage mapping remain in each
adapter; hiding those differences in a generic compiler would make failures
harder to reason about.

## 3.4 Exact Codex adapter contract

`CodexCliAdapter` should use the direct non-interactive `codex exec` surface for
the first implementation. It provides the narrow contract without taking on
App Server lifecycle or depending on SDK options that do not currently expose
every isolation flag Crystal needs.

### `complete`

- run one non-interactive `codex exec` invocation for the selected model;
- collect the final assistant text and terminal usage from the structured output
  rather than treating arbitrary stdout as the answer;
- preserve the Crystal request ID, selected model and normalized usage in the
  response;
- distinguish cancellation, timeout, authentication, malformed protocol,
  truncation/context limit and provider process failure.

### `generateObject`

- validate the requested JSON Schema locally before starting Codex;
- use Codex native output schema (`--output-schema`) and a final-output file
  (`-o`) or the equivalent structured SDK/App Server field;
- run ephemerally and ignore user/repository customization where supported:
  `--ignore-user-config`, `--ignore-rules`, `--ephemeral`;
- keep the native sandbox read-only and explicitly disable unused ambient
  surfaces such as shell, multi-agent, apps and web search through supported
  configuration overrides;
- parse the terminal object, then validate it again with the same verifier used
  by Claude;
- map `turn.completed.usage.input_tokens`, `cached_input_tokens`,
  `output_tokens` and `reasoning_output_tokens` without inventing missing values;
- fail when a required terminal result or usable usage evidence is absent.

### `listModels` and the two streaming methods

`listModels` returns the configured, supported Codex descriptors used by the
resolver and the minimal chat model picker. The product catalog is the union of
static provider catalogs gated by provider CLI/auth availability: models from a
provider whose local CLI is not connected are not selectable. The chat request
transports only the selected model ID; it does not add a provider selector.
Exact per-model entitlement discovery is unnecessary. `stream` and
`streamObject` throw exactly as the Claude adapter does today.

Default selection preserves today's behaviour: choose the configured Claude
Sonnet model when Claude is connected; otherwise choose the configured Codex
default when Codex is connected. If neither provider is connected, expose no
selectable model and return an actionable authentication/setup error.

### Auth mode

For a local desktop, user-authenticated flow, preflight with `codex login status`
(or App Server `account/read` only if App Server is chosen later). Do not read or
copy `auth.json`. Accept only the user's existing ChatGPT/Codex subscription
login and fail closed for API-key auth; API-key configuration and fallback are
out of scope for this work.

This is a deployment constraint, not only an adapter flag: `CodexCliAdapter`
must execute under the end user's local OS identity/config home for the selected
model to mean “use this user's ChatGPT subscription.” Running it in the
independently deployed `crystal-server` would use the server operator/service
account unless a different, explicitly authorized API/business arrangement is
configured.

## 3.5 Contract and adapter tests

1. Run a shared `LlmProviderPort` conformance suite against both adapters:
   `complete`, `generateObject`, `listModels`, and the deliberate throws from
   `stream`/`streamObject`.
2. Add Codex fake-process tests for exact argv/config/environment, auth
   preflight, JSONL framing, output-schema file handling, local revalidation,
   usage mapping, bounded output, abort, timeout and safe error redaction.
3. Keep the existing Claude adapter tests and add characterization only where it
   protects behaviour needed for parity. Do not fix unrelated descriptors or
   comments as part of this work.
4. Add opt-in live tests for one Claude and one Codex structured object request;
   assert schema, usage and cancellation invariants rather than exact prose.
5. Re-run existing Frontier Draft/Dev tests with a fake registry to prove that
   planner/realizer model selection routes to the expected adapter and leaves
   the current draft/Keep/Cancel domain protocol unchanged.

## 3.6 Recommended migration sequence

1. Characterize the active Claude port behaviour and current frontier
   composition without expanding it.
2. Add the model-to-provider resolver and register Claude through it while
   preserving current output.
3. Implement `CodexCliAdapter` for the same five port methods, including the two
   intentional streaming throws.
4. Register both adapters once and remove duplicate direct Claude construction
   from Frontier Draft/Dev composition.
5. Run shared conformance, provider-specific fake-process and opt-in live tests.
6. Roll out Codex by selecting a configured Codex model; rollback is selecting
   the existing Claude model, with no product-protocol change.

## 3.7 Explicitly out of scope

The broader research above is retained for future decisions, but this parity
work does **not** add:

- interactive sessions, resume/fork/compact or a new event protocol;
- real streaming implementations;
- MCP, tools, approvals, hooks, skills, commands or subagents;
- a generalized sandbox/capability framework;
- App Server thread lifecycle or an Agent SDK runtime abstraction;
- a provider selector or UI/native bridge work beyond the minimal model picker
  and selected-model transport;
- ACP revival/removal;
- cleanup of existing comments, model capability descriptors or ignored
  sampling fields unless a failing parity test makes a minimal change necessary.

## Historical bounded recommendation

Keep `LlmProviderPort` as Crystal's one shared invocation entrypoint. Add one
model-to-provider resolver, register `ClaudeCodeCliAdapter` and
`CodexCliAdapter`, and make the selected model authoritative for routing. Share
domain contracts, schema verification, narrowly identical process mechanics and
conformance tests; keep auth, CLI flags, isolation and protocol parsing inside
the provider adapters.

For a user-authenticated desktop flow, OpenAI provides direct product-support
evidence for embedding Codex through its SDK/App Server and for Codex-managed
ChatGPT login. Anthropic's official guidance says third-party products should
not route Claude Free/Pro/Max OAuth credentials without separate approval, so
Crystal's current Claude subscription path should be reviewed with Anthropic.
That contrast is evidence from product documentation and terms, not legal
advice; a production launch still needs review for Crystal's exact distribution,
account and commercial model.

---

# Part 4 — Focused follow-up: Pen.dev, comparable products and the Codex MVP

This part answers the earlier bounded follow-up questions and is historical.
Part 5 is controlling for the durable-agent direction. The earlier target was
exactly the current stateless
`LlmProviderPort`: `complete`, `generateObject`, `listModels`, plus the same
intentional throws from `stream` and `streamObject`. The only UI/transport
addition is a minimal chat model picker carrying a model ID; provider selection
remains derived and is not exposed.

## 4.1 “PenDF” is Pen.dev, formerly Pencil.dev

The product meant by “PenDF” is **Pen.dev**, formerly **Pencil.dev**. The current
package is `@pen.dev/cli`; the previous published package was
`@pencil.dev/cli`. The documentation is branded Pen.dev while it remains hosted
at `docs.pencil.dev`. This identity is confirmed for this research; it is not a
fuzzy name match.

Pen.dev exposes two materially different integration modes:

### Local MCP mode

The Pen desktop app or editor extension starts a local `pencil` MCP server.
Claude Code or Codex CLI runs as a separate first-party agent process, keeps its
own login, and connects to Pen for design tools. Pen documents both Claude Code
authentication and checking the `pencil` server with Codex `/mcp`; it also says
the design operations and files stay local
([Pen.dev AI integration](https://docs.pencil.dev/getting-started/ai-integration),
[installation and MCP setup](https://docs.pencil.dev/getting-started/installation)).

This mode is **not** a Claude/Codex provider wrapper. The agent owns its model,
session and provider authentication, while Pen is a tool server. It is useful
evidence that a desktop product can compose with user-local official agents,
but it does not solve Crystal's bounded LLM port.

### Headless Pen CLI agent mode

The current `@pen.dev/cli` is a standalone, GUI-free editor/agent runner. Its
official docs cover headless prompts, model selection, batch processing and a
Pen-specific login or CI key
([Pen.dev CLI](https://docs.pencil.dev/for-developers/pen-cli)). The
versioned public package README for `@pen.dev/cli@0.3.3` additionally documents
`--agent claude|codex|gemini`, with the agent also inferable from the selected
model; the old `@pencil.dev/cli` package exposed the same provider selector
([current package](https://www.npmjs.com/package/@pen.dev/cli/v/0.3.3),
[legacy package](https://www.npmjs.com/package/@pencil.dev/cli)). The web docs
currently show only Claude models, so the versioned package and web docs have
documentation drift. Claims about multi-provider behaviour below are therefore
tied to the inspected `0.3.3` artifact, not asserted as an unversioned Pen API.

The published `0.3.3` package metadata directly depends on
`@anthropic-ai/claude-agent-sdk` and `@openai/codex-sdk`. Inspection of that
officially published, bundled artifact shows:

- a central model-to-agent resolver and separate Claude and Codex adapters;
- static provider model catalogs rather than live account-specific discovery;
- Claude Agent SDK `query` and Codex SDK `startThread`/`resumeThread` plus
  streamed runs;
- a common internal event vocabulary, `AbortController` cancellation and an
  injected Pen MCP server;
- a Codex SDK executable override aimed at its packaged platform runtime, while
  provider authentication still comes from the executing user's environment
  and home unless an API key is supplied.

These are **source observations from the official npm artifact**, not promises
in Pen's public CLI contract. The source is bundled/obfuscated and the package
declares `UNLICENSED`; no public source repository was found. Pen also requires
its own Pen login/key independently of the model provider's authentication.

The transferable lesson is the clean resolver → provider-adapter shape and
provider-native auth. Pen is not evidence that Crystal should adopt its runtime:
Pen needs persistent sessions, streaming, permissions and MCP tools, while
Crystal's active contract needs only three bounded methods. Its Codex SDK path
also uses a packaged runtime rather than requiring the user's `codex` binary on
`PATH`.

## 4.2 Comparable user-local agent integrations

The following are implementation observations from the projects' own public
repositories and docs. They show established patterns, not OpenAI or Anthropic
endorsement of those third-party products.

| Product     | First-party source evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Observed integration pattern                                                                                                                                                   | Relevance and limit for Crystal                                                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Happy       | Happy tells users to run `happy claude` or `happy codex`. Its current Codex entrypoint checks for the user's installed `codex` executable, then drives its App Server client; the Claude path launches a local Claude runtime and inherits the process environment ([project README](https://github.com/slopus/happy), [Codex source](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/codex/runCodex.ts), [Claude source](https://github.com/slopus/happy/blob/main/packages/happy-cli/src/claude/claudeLocal.ts)). | Local wrapper, separate provider implementations, inherited local auth/home, one application protocol over richer interactive sessions.                                        | Strong evidence for preserving user-local auth and hiding provider lifecycles behind adapters. It uses App Server because it needs turns, approvals, resume and mobile control, none of which belongs in this MVP.                |
| Vibe Kanban | Users authenticate their chosen coding agent before starting Vibe Kanban. The Codex executor starts a pinned official `@openai/codex` App Server and translates its protocol; Claude has a separate executor ([project README](https://github.com/BloopAI/vibe-kanban), [Claude setup](https://github.com/BloopAI/vibe-kanban/blob/main/docs/agents/claude-code.mdx), [Codex executor](https://github.com/BloopAI/vibe-kanban/blob/main/crates/executors/src/executors/codex.rs)).                                                   | Shared executor interface with provider-specific command building and event normalization; runtime package is pinned, while authentication is prepared separately by the user. | Supports the same adapter boundary, but again optimizes for interactive coding-agent execution rather than structured one-shot completion. A pinned package is not the same requirement as using the user's installed CLI binary. |
| `acpx`      | Its built-in registry maps Claude and Codex to their ACP adapters; child processes inherit the current environment. It exposes NDJSON, named sessions, resume/load, cancellation and provider config through one bridge ([agent registry](https://github.com/openclaw/acpx/blob/main/docs/agents.md), [CLI and environment](https://github.com/openclaw/acpx/blob/main/docs/CLI.md), [repository](https://github.com/openclaw/acpx)).                                                                                                | A generic protocol bridge over local agent processes and their existing authentication.                                                                                        | Demonstrates a reusable adapter protocol, but ACP sessions/events are a much larger and less direct dependency than Crystal's current port. It should not be introduced for this bounded parity work.                             |
| OpenPencil  | The project documents a desktop chat backed by locally installed Claude Code, Codex or Gemini agents connected to the product's local MCP server ([official repository](https://github.com/open-pencil/open-pencil#coding-agents-desktop)).                                                                                                                                                                                                                                                                                          | User-local agent runtime/auth plus a product-owned local tool server.                                                                                                          | Corroborates Pen's MCP pattern, not the headless structured-provider adapter Crystal needs.                                                                                                                                       |

Across these projects, “use the user's subscription” means “execute on the same
machine and under the same OS user whose official CLI owns the login state.” It
does not mean reading a token out of that CLI. In a central Crystal deployment,
the inherited account would instead belong to the service/operator unless a
separate user-local executor is introduced.

## 4.3 Exact surface comparison for the current `LlmProviderPort`

| Requirement                               | Raw `codex exec`                                                                                                                                                                    | `@openai/codex-sdk`                                                                                                                                                                                  | `codex app-server`                                                                                                                                                                                                  |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime shape                             | One child process per bounded request; direct match for current Claude `-p`.                                                                                                        | Node wrapper that spawns a Codex CLI process and parses JSONL ([official SDK source](https://github.com/openai/codex/tree/main/sdk/typescript)).                                                     | Long-lived stdio JSON-RPC server; initialize, account/model requests, thread, turn and notification lifecycle ([official App Server guide](https://learn.chatgpt.com/docs/app-server)).                             |
| User-installed CLI and saved auth         | Directly executes the configured/discovered user CLI; uses that OS user's saved Codex auth by default.                                                                              | Uses its packaged/pinned platform CLI by default; `codexPathOverride` can force the user's installed binary. Saved auth still comes from the effective environment/home unless `apiKey` is supplied. | Executes the chosen Codex binary and uses its auth store; also exposes machine-readable `account/read` and managed login.                                                                                           |
| Auth/account discovery                    | `codex login status` reports whether the CLI is logged in and the active auth mode, but it is not the App Server's typed account object.                                            | No public account-read method; it relies on the spawned CLI/auth environment.                                                                                                                        | `account/read` returns machine-readable `chatgpt` versus `apiKey` account state and plan type.                                                                                                                      |
| Structured output                         | Native `--output-schema`, final-output file and JSONL `turn.completed.usage` ([non-interactive guide](https://learn.chatgpt.com/docs/non-interactive-mode)).                        | `run(..., { outputSchema, signal })`, final response and usage.                                                                                                                                      | Inline `turn/start.outputSchema`, typed item/terminal notifications.                                                                                                                                                |
| Statelessness and native config isolation | Direct `--ephemeral`, `--ignore-user-config`, `--ignore-rules`, explicit sandbox and config overrides ([CLI command reference](https://learn.chatgpt.com/docs/developer-commands)). | Public SDK options do not expose those three exec flags. Config/environment overrides help, but do not prove the same isolation contract.                                                            | `thread/start` supports an ephemeral thread and config overrides, but exact rule/user-config isolation requires more host/config work than the raw flags.                                                           |
| Cancellation                              | Host aborts/terminates the one child process and drains it; semantic fit with the existing adapter.                                                                                 | Public `AbortSignal` is passed to the spawned process.                                                                                                                                               | Native `turn/interrupt`, then terminal interrupted state; requires a graceful-drain and hard-restart fallback.                                                                                                      |
| Timeout                                   | No dedicated request-timeout flag; Crystal owns a timer and terminates the child.                                                                                                   | No built-in turn timeout; Crystal combines a timer with `AbortController`.                                                                                                                           | Crystal owns a timer, sends `turn/interrupt`, then kills/restarts if the server does not settle.                                                                                                                    |
| Environment isolation                     | Crystal can pass an explicit allowlist to the child. It must retain the minimum needed for executable lookup, `HOME`/`CODEX_HOME` and OS credential storage.                        | `env` can be supplied, but defaults to inheriting the entire parent environment; providing `env` replaces inheritance.                                                                               | Host controls the App Server process environment; longer lifetime increases the scope of any accidental inheritance.                                                                                                |
| Usage and error framing                   | `--json` gives JSONL item/error/turn events; terminal usage includes input, cached input, output and reasoning-output tokens.                                                       | SDK maps the same JSONL into response/usage and throws on failed turns.                                                                                                                              | Typed protocol includes turn status, errors and usage.                                                                                                                                                              |
| Model discovery                           | No stable `exec` subcommand. `codex debug models` prints JSON but the command is officially **Experimental**.                                                                       | No public `listModels()` method.                                                                                                                                                                     | `model/list` is the official programmatic catalog endpoint and returns IDs, display name, default and supported reasoning efforts/modalities, but the `app-server` developer command is currently **Experimental**. |
| Fit for this MVP                          | **Best.** Smallest process/protocol surface and strongest deterministic one-shot controls.                                                                                          | Convenient parser, but weaker public isolation controls and no model discovery; little net value for this adapter.                                                                                   | Capable but disproportionate lifecycle and maturity cost for three stateless methods.                                                                                                                               |

The SDK convenience is real, but its public abstraction does not expose direct
exec's `--ephemeral`, `--ignore-user-config` or `--ignore-rules`. The official
SDK source also makes clear that it is a CLI/JSONL wrapper, not a distinct model
transport. For Crystal, a small process adapter does not give up a lower-level
service API; it keeps controls that the SDK currently hides.

## 4.4 Can Crystal list the models available to the logged-in account?

Official surfaces provide three different answers:

1. **Raw CLI:** the stable `codex exec` contract has no model-list operation.
   `codex debug models` can print the model catalog Codex sees as JSON and can
   optionally use only the bundled catalog, but OpenAI marks the command
   Experimental ([CLI command reference](https://learn.chatgpt.com/docs/developer-commands)).
   It is useful diagnostics, not a stable product contract.
2. **TypeScript SDK:** the public SDK has thread/run methods but no
   `listModels()` API ([official SDK source](https://github.com/openai/codex/tree/main/sdk/typescript)).
3. **App Server:** `model/list` is the intended machine-readable endpoint. It
   returns the visible catalog and capability metadata, and official source
   tests explicitly use the remote ChatGPT catalog as the source of truth for a
   ChatGPT account
   ([App Server model API](https://learn.chatgpt.com/docs/app-server),
   [official model-list test](https://github.com/openai/codex/blob/main/codex-rs/app-server/tests/suite/v2/model_list.rs)).

A local check on 2026-08-21 initialized the installed official App Server under
the current logged-in OS user and successfully received seven entries from
`model/list`, including one default. That proves the protocol works in this
environment; it does **not** promise the same count, models or entitlements for
another user or date. Even `model/list` should be treated as a current account-
context catalog, not an immutable guarantee that every subsequent request will
succeed.

An `exec` + App Server hybrid is technically coherent: inference can remain
bounded while a short-lived App Server handles `account/read` and `model/list`.
It is not justified for the parity MVP. It would add a second protocol,
handshake, version compatibility and an Experimental command solely to improve
a method that the current Claude adapter already implements as a static catalog.
The same hybrid becomes justified only if Crystal makes a typed ChatGPT-only
account assertion or exact live account-aware model discovery a hard product
guarantee; neither is part of the bounded port contract selected for this MVP.

For MVP, `listModels` should therefore return a configured/static Codex catalog,
exactly as the Claude adapter does. The combined chat catalog gates those static
models by provider CLI/auth availability, so a disconnected provider contributes
no selectable models; it does not attempt per-model entitlement discovery. An
actual `codex exec` call remains the authoritative availability check.
`codex debug models` may be an optional diagnostic filter but must not be the
routing source. Exact live account-aware discovery via App Server is optional
and out of scope for this MVP.

## 4.5 Historical bounded MVP recommendation

Use the existing `LlmProviderPort` as the only application entrypoint, resolve
the provider from the selected model, and implement Codex with **raw
`codex exec` against the configured/user-installed official CLI**.

The Codex adapter should:

1. preflight the local CLI/auth state with `codex login status`, without reading
   or copying the credential store;
2. run under the same local OS user who owns the intended ChatGPT account;
3. use `--ephemeral`, `--ignore-user-config`, `--ignore-rules`, JSONL, a
   read-only sandbox, explicit feature/tool-disable overrides and a minimal
   environment allowlist;
4. use `--output-schema` and independently revalidate `generateObject` output;
5. map terminal usage/error events, bound stdout/stderr, and implement abort and
   timeout in the host process;
6. return a configured static Codex list from `listModels`, include it in the
   chat picker only while the Codex CLI/auth preflight is connected, and route
   solely from the selected model ID;
7. default to the connected Claude Sonnet model first, preserving current
   behaviour, then the connected configured Codex default; and
8. keep `stream` and `streamObject` throwing exactly as they do for Claude.

Do **not** use the TypeScript SDK, App Server, an exec/App Server hybrid, ACP,
MCP or a new session/event abstraction in this MVP. Pen.dev, Happy and Vibe
Kanban validate the resolver-and-adapters architecture, but their richer runtime
choices follow from richer product requirements that Crystal does not currently
have.

---

# Part 5 — Controlling direction: a durable, full agent

This section supersedes the bounded architecture recommendation in Parts 3 and
4 for the newly selected product direction: a real multi-turn agent chat that
can use tools, surface approvals and subagents, close, and resume later. The
bounded `LlmProviderPort` research remains correct for structured one-shot jobs;
it is no longer sufficient as the chat runtime.

## 5.1 Short answer: yes, Crystal still needs its own wrapper

**Yes.** The fact that an official SDK is itself a wrapper around a CLI/runtime
does not make a Crystal wrapper redundant. The two wrappers sit at different
seams and remove different complexity:

```text
Crystal chat UI / application use cases
                 |
                 v
   Crystal AgentSession module
   AgentRuntimePort + durable Crystal session record
                 |
                 v
       model -> provider resolver
          /                    \
         v                      v
ClaudeAgentSdkAdapter      CodexAppServerAdapter
         |                      |
         v                      v
@anthropic-ai/             official Codex
claude-agent-sdk           App Server protocol
         |                      |
         v                      v
Claude Code runtime        Codex CLI/runtime
```

The official provider layer owns its agent loop, model protocol, tool execution,
context management and native session transcript. The Crystal module owns the
product meaning of a chat: which user and workspace it belongs to, the chosen
model/provider, the provider session/thread reference, durable UI history,
normalized events and approvals, reconnect policy, retention, authorization and
workspace-version checks.

This should be a **deep module**, not a method-for-method façade. A wrapper that
only renames `startThread` to `startSession` is shallow and adds no value. A
small Crystal interface that hides two different provider lifecycles, storage
models, event grammars and approval protocols earns its seam. There are now two
real adapters, so this is no longer a hypothetical abstraction.

## 5.2 What Crystal actually has today

The active Claude implementation is not a persistent Claude agent:

- `LlmProviderPort` exposes completions, structured generation and model
  listing, but no session identity, turn, resume, interaction or history method
  ([current port](../../.private/crystal-server/apps/server/src/features/ai/domain/ports/llm-provider.port.ts#L23)).
- `complete` starts a fresh `claude -p` child process with one flattened prompt,
  consumes one JSON result and discards the provider session identity
  ([active adapter](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L302)).
- `generateObject` is also prompt-only and explicitly passes
  `--no-session-persistence`
  ([structured path](../../.private/crystal-server/apps/server/src/features/ai/adapters/outbound/claude-code-cli.adapter.ts#L358)).
- `stream` and `streamObject` throw, tools are disabled or ignored, and the
  product has no path for provider approvals, subagent events or resume.

The plain `complete` path does not pass `--no-session-persistence`, so the report
does not claim that the upstream CLI can never write a transcript. The stronger
and code-verifiable claim is that Crystal neither captures a session ID nor
offers any follow-up/resume operation; every application call is a new process
and no persisted provider session is reachable through the port.

Upstream Claude has much more capability. The Claude Agent SDK uses the same
agent loop, tools and context management as Claude Code and its TypeScript
package bundles a Claude Code runtime
([Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)). It
supports `continue`, resume by session ID, forks and persisted transcripts;
sessions restore conversation context but explicitly **do not restore the
filesystem**
([Claude sessions](https://code.claude.com/docs/en/agent-sdk/sessions)). A
`SessionStore` can mirror the default local JSONL transcripts to S3, Redis,
Postgres or another backend, including subagent transcript subpaths, so another
host can resume them
([Claude external session storage](https://code.claude.com/docs/en/agent-sdk/session-storage)).

Claude also exposes incremental text/tool events, subagent correlation through
`parent_tool_use_id`, runtime approvals through `canUseTool`, clarifying
questions and streaming input for interruption or follow-up
([streaming output](https://code.claude.com/docs/en/agent-sdk/streaming-output),
[approvals and user input](https://code.claude.com/docs/en/agent-sdk/user-input),
[TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript)).
Therefore the missing functionality is in Crystal's current adapter/interface,
not in Claude Code itself.

## 5.3 Codex SDK versus App Server for a persistent chat

Both official Codex surfaces sit above the Codex runtime, but they have
different interface depth for a rich product client.

| Requirement               | TypeScript Codex SDK                                                                                                                                                                                                                                                                       | Codex App Server                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Basic persistent thread   | Official docs support start, repeated `run()` on the same thread and `resumeThread(id)` after a restart ([Codex SDK](https://learn.chatgpt.com/docs/codex-sdk)).                                                                                                                           | `thread/start`, `thread/resume` and `thread/fork` are first-class protocol methods ([App Server lifecycle](https://learn.chatgpt.com/docs/app-server)).                                                                                                                                                                                                                                        |
| What it wraps             | The official package is a programmatic wrapper over the Codex CLI/JSONL and normally uses its packaged runtime ([official SDK repository](https://github.com/openai/codex/tree/main/sdk/typescript)).                                                                                      | App Server is a protocol implemented by the Codex runtime itself and is explicitly the interface used for rich clients such as the VS Code extension.                                                                                                                                                                                                                                          |
| Event lifecycle           | The SDK offers buffered and streamed runs and maps CLI JSONL into SDK events, which is sufficient for task progress and a final result.                                                                                                                                                    | Explicit `thread/*`, `turn/*` and `item/*` lifecycle: started, deltas, tool progress, completed/failed/interrupted and thread status changes. The client stays subscribed to typed notifications.                                                                                                                                                                                              |
| History UI                | The public TypeScript interface starts/resumes a known thread; it does not provide the rich `thread/list`, `thread/read`, archive, naming and status surface documented for App Server. Crystal would need to own more indexing itself.                                                    | `thread/list`, `thread/read`, `thread/resume`, name, archive/unarchive, status and stored turn history are designed to power a conversation UI.                                                                                                                                                                                                                                                |
| Interactive approvals     | The SDK can select an approval policy, but its public run abstraction does not expose the complete server-request/response approval protocol required for a rich UI. Treat interactive approval parity as unsupported through this interface unless a pinned SDK version proves otherwise. | Server-initiated JSON-RPC requests cover command, file, permission and MCP approval/elicitation; the client returns an explicit decision and receives resolution/completion events ([App Server approvals](https://learn.chatgpt.com/docs/app-server)).                                                                                                                                        |
| Cancellation and steering | `AbortSignal` can cancel the spawned SDK run. Continuing later uses the thread ID.                                                                                                                                                                                                         | `turn/steer` adds input to an active turn; `turn/interrupt` ends it with terminal `interrupted` status.                                                                                                                                                                                                                                                                                        |
| Subagents                 | The underlying Codex runtime supports subagents, but the TypeScript SDK is not documented as a child-thread management interface. It may surface provider events; Crystal should not promise inspect/steer/resume of child threads from that alone.                                        | Codex exposes agent threads and subagent workflows; App Server stored-thread listings identify subagent source kinds and descendant metadata. Some descendant filters remain experimental, so the adapter must capability-gate them ([Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), [App Server thread history](https://learn.chatgpt.com/docs/app-server)). |
| Account/model integration | Passed through runtime configuration/auth; no rich account/history catalog interface in the TypeScript SDK.                                                                                                                                                                                | `account/read`, managed login and `model/list` live on the same connection as the session lifecycle.                                                                                                                                                                                                                                                                                           |
| Fit                       | Good for programmatic agents, CI and an internal worker whose host already knows the thread ID and does not need interactive approvals.                                                                                                                                                    | **Best fit for Crystal's full agent chat.** OpenAI explicitly recommends it for deep in-product integration with authentication, conversation history, approvals and streamed agent events.                                                                                                                                                                                                    |

For a full-fledged Crystal chat, use `CodexAppServerAdapter`. The TypeScript SDK
is not “wrong”; it is simply a smaller interface aimed at a different host. If
the product were limited to start/run/resume with non-interactive approval
policy, it could reduce implementation work. Once history browsing, pending
approvals, event-rich UI and subagent visibility are requirements, building
those back around the SDK recreates a partial App Server client indirectly.

App Server still requires defensive versioning. Generate protocol schemas from
the exact shipped Codex version, pin or compatibility-test the runtime, ignore
unknown additive notifications, and capability-gate experimental fields. The
official command reference currently marks `codex app-server` Experimental even
though the product-integration documentation is explicit about its intended use
([developer command maturity](https://learn.chatgpt.com/docs/developer-commands)).

## 5.4 Recommended Crystal interfaces

Do not widen `LlmProviderPort` with optional session methods. It remains the
right seam for bounded structured jobs such as Frontier planning/realization.
Add a separate durable-agent module because its invariants and lifecycle are
fundamentally different.

One small external interface can be expressed as a runtime that opens a session
handle:

```ts
interface AgentRuntimePort {
  openSession(
    input: StartAgentSession | ResumeAgentSession,
  ): Promise<AgentSessionPort>;
}

interface AgentSessionPort {
  readonly ref: AgentSessionRef;

  runTurn(input: AgentTurnInput): AsyncIterable<AgentEvent>;
  resolveInteraction(
    requestId: string,
    decision: AgentInteractionDecision,
  ): Promise<void>;
  interrupt(turnId: string): Promise<void>;
  close(): Promise<void>;
}
```

The interface includes behavioural guarantees beyond these method signatures:

- at most one active foreground turn per root session unless the provider
  explicitly reports supported concurrency;
- every event carries Crystal session/turn IDs and provider correlation IDs;
- a turn ends exactly once as completed, failed or interrupted;
- interaction requests are idempotently resolvable and become expired when the
  provider can no longer accept a response;
- `close()` releases the live session resources/subscription but does not delete
  durable chat history; an adapter may retain a shared provider runtime;
- resuming validates user ownership, provider auth and workspace identity
  before contacting the provider.

The provider adapters translate this interface:

- `ClaudeAgentSdkAdapter` uses the official Claude Agent SDK, captures
  `session_id`, configures a durable `SessionStore`, maps SDK messages and
  `canUseTool`/deferred interactions, and restores subagent subpaths.
- `CodexAppServerAdapter` owns one versioned App Server connection per local
  agent host (or a managed pool), performs initialize/subscribe, records
  `threadId`, maps thread/turn/item notifications and server requests, and uses
  `turn/interrupt` for cancellation.

The model-to-provider resolver remains shared with the bounded path. Callers
still select only a model; they never select or branch on a provider.

## 5.5 Persistence required to resume after a week

“Resume after a week” should mean that no Claude/Codex process needs to stay
alive. Crystal reopens the official runtime and resumes a recorded provider
session/thread. It does **not** mean an in-flight shell process or unanswered
approval remains alive for a week.

Use three related but distinct durable records:

1. **Crystal session record** — Crystal session ID, owner/tenant, provider,
   provider session/thread ID, model, auth profile, runtime host ID, timestamps,
   lifecycle status and protocol/runtime version.
2. **Crystal conversation projection** — normalized user-visible messages,
   tool summaries, approvals, subagent relationships and terminal turn states.
   This powers the UI independently of whether a provider can still enumerate
   its native transcript.
3. **Provider transcript plus workspace state** — provider-native transcript for
   exact resume, and separately the repository/worktree identity, absolute or
   logical cwd, commit/tree hash and any checkpoint policy.

The separation matters because conversation persistence is not filesystem
persistence. Claude documents this explicitly. Codex stores thread logs and can
persist Git metadata, but its transcript likewise does not make an old working
tree reappear. On resume, Crystal must compare the recorded workspace revision
with the current workspace and either restore a checkpoint/worktree, warn and
continue against current files, or refuse a misleading resume.

Claude's external `SessionStore` cannot be combined with SDK file checkpointing,
because checkpoint blobs are local and are not mirrored; this is direct evidence
that transcript durability and workspace durability must stay separate
([session-storage behaviour](https://code.claude.com/docs/en/agent-sdk/session-storage)).

Provider-specific durability constraints:

- Claude defaults to local JSONL under the executing user's Claude directory.
  Its current documented local cleanup default is 30 days, so a week-old session
  normally fits the default but must not become an application guarantee. For
  another host or ephemeral server, configure a Crystal-controlled
  `SessionStore`; implement `listSubkeys` if subagent transcripts must resume.
  The store is a best-effort mirror after the local write, and failed mirror
  batches are not automatically retried, so Crystal must monitor `mirror_error`
  and define what durability level the product promises
  ([Claude session storage](https://code.claude.com/docs/en/agent-sdk/session-storage)).
- Codex App Server persists rollout JSONL/history under the executing user's
  Codex home and can list/read/resume it. Official docs do not expose a Codex
  equivalent of Claude's pluggable external `SessionStore`. Exact resume should
  therefore be affined to the same durable user-local agent host/Codex home.
  A Crystal copy of visible messages is valuable for UI/audit, but replaying it
  into a new thread is not guaranteed to be identical to native resume.
- Store no provider token. The resumed runtime runs under the same user-local
  identity and performs a fresh auth/account check.
- No official source promises a specific time-based retention such as “at least
  seven days.” Crystal must own/verify retention and report a recoverable
  `session unavailable` state when the native transcript has been removed.

## 5.6 Events, approvals and subagents

A durable UI needs a provider-neutral event projection, but not a forced 1:1
union of every provider event. Keep a small stable core:

```text
session.opened | session.resumed
turn.started | turn.completed | turn.failed | turn.interrupted
message.delta | message.completed
tool.started | tool.progress | tool.completed
interaction.requested | interaction.resolved | interaction.expired
subagent.started | subagent.completed
usage.updated
```

Preserve provider event/item IDs and a sanitized provider detail payload for
diagnostics. Unknown provider events must not crash an existing chat; unknown
events that imply a required user action must fail closed rather than being
silently ignored.

Approval semantics cannot be flattened to a single boolean. The common decision
can be allow/deny/cancel, but the adapter must retain provider-specific scope
(one tool, turn or session), possible input modification and Codex execution-
policy amendments. Crystal stores the interaction before presenting it to the
client and resolves it idempotently.

Durable chat and durable pending work are different guarantees:

- Claude TypeScript supports a deferred approval/hook decision that can exit
  and resume from the persisted session; ordinary `canUseTool` callbacks can
  otherwise remain pending only while the query is alive.
- Codex App Server approvals are server-initiated requests on a live connection.
  The official docs do not promise that an unanswered request survives process
  loss and can be answered a week later.

Therefore a disconnected in-flight turn should become interrupted or
`interaction.expired`; after reconnect, Crystal resumes the conversation and
starts an explicit new turn. It must never show an old approval button as live
when the provider can no longer accept the answer.

Subagents are normalized as child activity of a root Crystal session, while
provider-native child IDs remain internal correlation data. Claude subagent
messages expose `parent_tool_use_id` and external session storage uses subagent
subpaths. Codex represents agent work in child agent threads and its supported
clients can inspect those threads; App Server persists spawn relationships and
can archive/delete descendants with the root. Full child-thread
listing/filtering is not uniformly stable across both providers, so the first
stable Crystal guarantee should be start/progress/summary/completion, not
arbitrary provider-native thread surgery.

## 5.7 Controlling recommendation

For a persistent, full Crystal agent:

1. Keep `LlmProviderPort` and the historical raw `codex exec` recommendation
   only for bounded structured generation.
2. Add a separate deep `AgentRuntimePort`/`AgentSessionPort` seam for durable
   chats.
3. Implement Claude with `@anthropic-ai/claude-agent-sdk`, a captured session ID
   and a durable `SessionStore` appropriate to the deployment topology.
4. Implement Codex with `codex app-server`, not raw `codex exec`; prefer it over
   the TypeScript SDK because the target now explicitly needs history,
   approvals, streamed lifecycle and subagent-aware clients.
5. Persist Crystal's session/index/event projection separately from the
   provider transcript, and persist/check workspace revision separately from
   both.
6. Route solely from the selected model, preserve user-local auth placement,
   and bind each provider session to the local runtime host that owns its auth
   and native transcript.
7. Treat completed-chat resume as durable; treat active processes and pending
   approvals as live leases that expire on disconnect unless the provider
   explicitly supports deferred recovery.

This architecture does not change the product-support/terms distinction in
Part 2. OpenAI explicitly documents App Server for own-product integrations and
managed ChatGPT login. Anthropic's current official guidance does not generally
permit a third-party product to route Claude Free/Pro/Max OAuth credentials
without separate approval. The Claude adapter should therefore use an approved
API/cloud-provider auth route or written Anthropic approval for the exact
subscription flow; the current local subscription adapter proves technical
placement, not commercial authorization.

This is the useful “own wrapper”: a product-owned session module over official
provider runtimes. Reimplementing Claude Code or Codex protocol/agent loops in
Crystal would be unnecessary and fragile; exposing either vendor SDK directly
to the UI would leak provider semantics and make cross-provider persistence,
authorization and migration impossible to own cleanly.
