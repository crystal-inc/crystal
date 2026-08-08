# opencode's agentic loop — source-level read

**What was read:** `github.com/sst/opencode` (the repo self-identifies as `anomalyco/opencode`), branch `dev`, commit
`fe82a1b6ca4f535beb973b0867017e3f639f85ed`, authored 2026-08-08 03:39 UTC. `packages/opencode/package.json` declares
version `1.18.15`. Read on 2026-08-08. Everything below is true of that commit and nothing else — this codebase moves
fast and has two competing session implementations in flight.

> All paths are relative to the repo root. Line numbers are from that commit.

---

## 0. The single most important framing fact

**There are two complete agentic loops in this repo, and the good one is not the one that ships.**

| | V1 — shipping | V2 — in progress |
|---|---|---|
| Code | `packages/opencode/src/session/**` | `packages/core/src/session/**` + `packages/llm/**` |
| Loop entry | `SessionPrompt.loop` → `runLoop` (`packages/opencode/src/session/prompt.ts:1343`, `:1081`) | `SessionRunner.run` (`packages/core/src/session/runner/llm.ts:383`) |
| Provider layer | Vercel `ai` SDK (`streamText`) | their own protocol adapters (`packages/llm/src/route/protocol.ts`) |
| Durable truth | messages + parts tables | append-only event log, messages are a projection |
| Tool dispatch | the `ai` SDK executes | opencode executes |

Proof that V1 is what runs: the live HTTP handler imports `SessionPrompt`, `SessionCompaction`, `MessageV2` from
`packages/opencode/src/session/*` (`packages/opencode/src/server/routes/instance/httpapi/handlers/session.ts:8-16`),
and the shipping server mounts that group API (`packages/opencode/src/server/routes/instance/httpapi/server.ts`). The
V2 API from `@opencode-ai/server` is mounted alongside it
(`packages/opencode/src/server/routes/instance/httpapi/server.ts:74,102-107`), and `packages/sdk-next` +
`packages/cli` are being built against it — but V2's own header comment lists unchecked boxes for durable status,
interruption after runtime replacement, retry bounding, MCP tools, and plugin tools
(`packages/core/src/session/runner/llm.ts:43-91`).

`CONTEXT.md` at the repo root is a 226-line *design spec with a controlled vocabulary* for V2 (Context Epoch, Safe
Provider-Turn Boundary, Prompt Promotion, Session Drain, Model Tool Output…). It is the best artifact in the repo and
it describes code that is roughly 70% written. **Read it before the code**, but do not mistake it for the shipping
behavior. Where V2's spec and V1's code differ I say so.

---

## 1. The loop itself

### 1.1 V1: a `while(true)` over the persisted transcript

`runLoop` (`packages/opencode/src/session/prompt.ts:1081-1341`) is the whole agentic loop. Its shape:

```
while (true) {
  msgs = filterCompactedEffect(sessionID)        // re-read ALL history from SQLite  :1092
  { lastUser, lastAssistant, lastFinished, tasks } = MessageV2.latest(msgs)   // :1096
  if (terminal finish reason && no unanswered tool calls) break               // :1111-1130
  step++
  ...dispatch a pending subtask/compaction task, or run one provider turn...
}
compaction.prune({ sessionID })   // fire-and-forget, after the loop  :1338
return lastAssistant(sessionID)
```

Three things about this are the design, not incidental:

**(a) The loop's state is the database, not a variable.** Every iteration reloads the projected history
(`prompt.ts:1092`) and re-derives "what should happen next" from it. There is no in-memory conversation array carried
across steps. A step is therefore *idempotent-ish* and the loop can in principle be re-entered from a cold process.

**(b) The continue/finish decision is a finish-reason test with an empirical override.** `prompt.ts:1111-1116`:

```ts
if (lastAssistant?.finish && !["tool-calls"].includes(lastAssistant.finish)
    && !hasToolCalls && lastAssistant.parentID === lastUser.id) break
```

`hasToolCalls` exists because — per the comment at `prompt.ts:1103-1105` — *"Some providers return `stop` even when
the assistant message contains tool calls."* So the real rule is: **finish if the provider said a terminal reason AND
there is no unanswered local tool call.** Orphaned tool calls that a previous abort marked `interrupted` are excluded
(`isOrphanedInterruptedTool`, `prompt.ts:96-100`) or the loop would never terminate.

**(c) "Multi-step" is opencode's loop, not the SDK's.** `streamText` is called with `tools` that have `execute`, but
**no `stopWhen` / `maxSteps`** anywhere (`packages/opencode/src/session/llm.ts:280-353`) — so the SDK performs a
single generation-plus-tool-execution and returns; opencode drives the next turn itself. `maxRetries: 0`
(`llm.ts:323`) hands retry to their own policy. That is the right split and worth copying: you want the loop, not the
vendor's loop.

There is no planner. The only planning artifact is a `plan` **agent** whose system reminder tells the model to write a
markdown plan file (`packages/opencode/src/session/reminders.ts:76-88`, `session/prompt/plan-mode.txt`), plus a
`todowrite` tool. Multi-step work is driven purely by feeding tool results back.

Step bounding: `maxSteps = agent.steps ?? Infinity` (`prompt.ts:1178`) — **unbounded by default**. On the last step,
tools are not removed; instead an *assistant* message containing `MAX_STEPS_PROMPT` is appended
(`prompt.ts:1281`, text at `packages/core/src/session/runner/max-steps.ts:1-17`) — a prompt-level constraint, not an
enforced one.

**One provider turn** = `SessionProcessor.process` (`packages/opencode/src/session/processor.ts:627-683`). It
subscribes to the event stream, dispatches each event to `handleEvent`
(`processor.ts:278-537` — a 260-line switch over `reasoning-*`, `tool-input-*`, `tool-call`, `tool-result`,
`tool-error`, `step-start`, `step-finish`, `text-*`, `finish`), and **persists each fragment as it arrives**
(`session.updatePart(...)` / `updatePartDelta(...)`). It returns one of three words: `"stop" | "compact" |
"continue"` (`processor.ts:679-681`), which the outer loop switches on (`prompt.ts:1319-1329`).

### 1.2 V2: nested loops over a durable inbox

`SessionRunner.run` (`packages/core/src/session/runner/llm.ts:383-406`):

```
while (shouldRun) {                      // outer: drains QUEUED prompts
  needsContinuation = true; step = 1
  while (needsContinuation) {            // inner: continuation within one prompt
    result = runTurn(sessionID, promotion, step)
    needsContinuation = result.needsContinuation
    promotion = "steer"
    if (!needsContinuation) needsContinuation = hasPending(steer)   // :401
  }
  shouldRun = hasPending(queue)
}
```

The improvement over V1 is that **continuation is a fact, not an inference**: `needsContinuation` is set the moment a
non-provider-executed `tool-call` event arrives (`llm.ts:243-248`). No finish-reason sniffing at all.

Compaction is expressed as a **control-flow transition thrown as a defect** — `TurnTransitionError` carrying
`ContinueAfterCompaction` / `ContinueAfterOverflowCompaction` (`llm.ts:152-166`), caught in `runTurn` /
`runAfterOverflowCompaction` (`llm.ts:355-381`). Overflow recovery is allowed exactly once: a second overflow after
compaction dies with *"Post-compaction provider attempt cannot recover another overflow"* (`llm.ts:361`). Unusual
style, but the state machine is explicit and the once-only guarantee is enforced structurally.

---

## 2. Tool protocol

*(This section incorporates a second, independent deep read of the tool layer; citations verified.)*

### 2.1 Definition

**V1** — `Tool.Def` (`packages/opencode/src/tool/tool.ts:55-65`):

```
id, description, parameters: Schema.Decoder<unknown>, jsonSchema?: JSONSchema7,
execute(args, ctx) => Effect<ExecuteResult>, formatValidationError?
```

`ExecuteResult = { title, metadata, output: string, attachments? }` (`tool.ts:48-53`) — **output is always a
string.** Injected context (`tool.ts:36-46`): `sessionID`, `messageID`, `agent`, `abort: AbortSignal`, `callID`,
`extra`, **the entire message history** (`messages: SessionV1.WithParts[]`), plus two capabilities:
`metadata({title, metadata})` for streaming progress into the UI, and `ask(permissionRequest)`.

`Tool.wrap` (`tool.ts:99-149`) is the universal decorator: hoist the decoder once per init (`:111`), decode →
`InvalidArgumentsError` on failure, run, truncate output, then **`Effect.orDie`** (`:145`). That last one means V1
tools have **no typed error channel** — every failure is a defect that round-trips through a rejected Promise and the
SDK's `tool-error` event.

Registration is a hand-written array of 16 built-ins (`packages/opencode/src/tool/registry.ts:204-247`).

**V2** — `Tool.make({ description, input, output, structured?, execute, toModelOutput? })`
(`packages/core/src/tool/tool.ts:40-61`). Three real improvements:

- **input *and* output are schemas**, and `execute` has a typed failure channel `ToolFailure` (`tool.ts:53-56`).
- The tool value is **opaque**: `Tool.make` returns `Object.freeze({})` and stores the runtime in a module-level
  `WeakMap` (`tool.ts:69,76-78`, `runtimeOf` at `:152-156`). Callers may only reach `definition()`, `settle()`,
  `permission()`.
- `toModelOutput({input, output}) => Content[]` (`tool.ts:57-60`) **separates the domain return value from what the
  model sees.** Fallback when absent: a string output becomes one text part, anything else becomes *empty* content
  (`:125`).

Names are validated `/^[A-Za-z][A-Za-z0-9_-]{0,63}$/` (`tool.ts:134-137`) and the **registry key is the name** — the
tool carries no id. Registration is scoped and stacked with per-registration finalizers
(`packages/core/src/tool/registry.ts:85-111`); Location registrations shadow process-wide ones.

`packages/llm/src/tool.ts:48-69` has a third, lower-level tool type with two modes: typed (Effect schema) and
**dynamic** (raw JSON Schema, params `unknown`) — the dynamic mode exists for MCP/plugin/config-supplied schemas
(`tool.ts:112-124,166-205`). `execute` is optional (`:52`) so a caller can advertise a schema and dispatch itself.

### 2.2 Descriptions

V1 keeps them in **sibling `.txt` files imported as text** (Bun's text loader): `import DESCRIPTION from "./edit.txt"`
(`packages/opencode/src/tool/edit.ts:11`), and 13 more. Parameter descriptions are inline
`Schema.String.annotate({ description })` (`edit.ts:48-55`).

Descriptions are **not** per-provider, with three exceptions:

1. Shell's description is templated per shell and platform, **with the truncation limits and default timeout
   interpolated in** (`packages/opencode/src/tool/shell/prompt.ts:273-291`, `:97,148,197`).
2. `task`'s description gets the live, permission-filtered subagent roster appended (`registry.ts:260-273,320-326`).
3. Plugins may rewrite description *and* schema via `plugin.trigger("tool.definition", …)` (`registry.ts:313-317`).

Tool *selection* is model-conditioned: `apply_patch` **replaces** `edit`+`write` when
`modelID.includes("gpt-") && !oss && !gpt-4` (`registry.ts:292-296`); `websearch` only for the `opencode` provider or
behind exa/parallel flags (`registry.ts:58-60,288-291`).

By contrast, **system prompts are heavily per-model**: eight variants selected by substring on the model id
(`packages/opencode/src/session/system.ts:27-42` → `prompt/{anthropic,gpt,gemini,kimi,codex,beast,meta,trinity}.txt`),
applied at `packages/opencode/src/session/llm/request.ts:60`.

V2 has inline string-literal descriptions and no per-model conditioning yet
(e.g. `packages/core/src/tool/bash.ts:109`).

### 2.3 Schema and validation

Authoring is **Effect Schema** in both versions. zod appears only to box legacy plugin tools
(`registry.ts:122-132`, JSON-Schema conversion at `:369-416`).

Effect Schema → JSON Schema is `packages/opencode/src/tool/json-schema.ts`, and it is a wall of provider
workarounds, WeakMap-cached (`:6-22`): delete `additionalProperties: true` (`:49`); strip `null` from `anyOf` for
optional props (`:51-54`); collapse Effect's `number | "NaN" | "Infinity"` union back to `number` (`:56-63`); flatten
single-member `anyOf` / non-conflicting `allOf` (`:72-81`); **force `minimum: MIN_SAFE_INTEGER` / `maximum:
MAX_SAFE_INTEGER` onto every unbounded integer** (`:83-85`); and **inline all `$defs` refs** because several providers
reject `$ref` (`:121-144`). Then a *second* per-model pass, `ProviderTransform.schema`
(`packages/opencode/src/provider/transform.ts:1506-1645`), applied at `packages/opencode/src/session/tools.ts:98`.

Invalid model arguments have two paths:
- Tool-level decode failure → `InvalidArgumentsError` whose `message` getter is the model-facing prose *"…was called
  with invalid arguments … Please rewrite the input so it satisfies the expected schema"* (`tool.ts:24-34`). The
  per-tool `formatValidationError` hook is declared (`tool.ts:64`), threaded (`registry.ts:330`), and **implemented by
  zero tools** — dead code.
- SDK-level unresolvable call → `experimental_repairToolCall` first retries a lowercased name, otherwise **rewrites
  the call to a hidden `invalid` tool** carrying `{tool, error}` (`packages/opencode/src/session/llm.ts:296-312`;
  `packages/opencode/src/tool/invalid.ts:9-21`; excluded from `activeTools` at `llm.ts:317`). The alternative
  "native" runtime has no such repair — it returns a bare `"Unknown tool: …"` string
  (`packages/llm/src/tool-runtime.ts:23-35`), so **the two runtimes behave differently on a hallucinated tool name.**

### 2.4 Who executes

- **V1 default:** the `ai` SDK. `SessionTools.resolve` builds `Record<string, AITool>` with `tool({description,
  inputSchema, execute})` (`packages/opencode/src/session/tools.ts:99-133`), each `execute` bridging Effect→Promise
  and firing `tool.execute.before` / `.after` plugin hooks (`tools.ts:107-124`).
- **V1 native path** (`OPENCODE_EXPERIMENTAL_NATIVE_LLM`, gated to openai/anthropic/opencode with an API key at
  `packages/opencode/src/session/llm/native-runtime.ts:46-72`): opencode dispatches, forking each call into a
  `FiberSet`, merging results through an unbounded queue, and ending the stream only after `FiberSet.awaitEmpty`
  (`native-runtime.ts:103-140`).
- **V2:** opencode owns it. `toolMaterialization.settle(...)` runs inside `Effect.uninterruptibleMask` and is forked
  into a `FiberSet` (`packages/core/src/session/runner/llm.ts:250-271`). `settleWith`
  (`packages/core/src/tool/registry.ts:50-82`) rejects a `Stale tool call` when the registration identity captured at
  materialization no longer matches (`:60-61`) — a real hazard V1 does not address.

### 2.5 Failure, abort, timeout

Abort handling in V1 is the messiest part. On interrupt the finalizer waits **250 ms per in-flight tool** for its
`Deferred` (`processor.ts:571-575`) then rewrites every still-open tool part to `status: "error"`, `error: "Tool
execution aborted"`, `metadata.interrupted = true` (`processor.ts:577-593`). The 250 ms is an arbitrary constant.
Separately, *every* tool `execute` wrapper ends with `if (options.abortSignal?.aborted) yield*
processor.completeToolCall(...)` (`tools.ts:126-128`, repeated at `:213,:296,:378,:483`) — a workaround because a tool
that completes *after* the abort would otherwise have its result dropped by the SDK.

**Timeouts are per-tool; there is no generic tool timeout in either version.** shell: 2 min default, flag-overridable
(`shell.ts:347`); V2 bash: 2 min default with a **hard 10 min max enforced in the schema** (`core/src/tool/bash.ts:19-31`);
webfetch: 30 s default / 120 s max (`webfetch.ts:10-11`); MCP: 30 s per client (`packages/opencode/src/mcp/catalog.ts:11`).

**Doom-loop guard (V1 only):** if the last `DOOM_LOOP_THRESHOLD = 3` parts are the same tool with byte-identical input
(`JSON.stringify` comparison), a `doom_loop` permission prompt is raised (`processor.ts:29`, `:356-379`). V2 lists
this as unimplemented (`runner/llm.ts:55`).

### 2.6 Huge output — read this part twice

**V1 `Truncate`** (`packages/opencode/src/tool/truncate.ts`): `MAX_LINES = 2000`, `MAX_BYTES = 50 KB` (`:15-16`),
config-overridable (`:75-83`). Full text is written to `~/.local/share/opencode/tool-output/tool_<id>`
(`truncation-dir.ts:4`, `:69`) with **7-day retention swept hourly** (`:12,143-148`). Algorithm (`:85-141`): keep a
head (default) or tail slice up to whichever cap trips first, write the full text to disk, return
`preview + "...N lines|bytes truncated..." + hint`. The path is also exposed as `metadata.outputPath`
(`tool.ts:141-143`).

The hint is **agent-conditioned** (`truncate.ts:129-131`) — if the agent may call `task`, it says *"Use the Task tool
to have explore agent process this file with Grep and Read (with offset/limit). Do NOT read the full file yourself —
delegate to save context."* That is a nice trick: the truncation notice teaches the model the correct recovery
strategy for its own capabilities.

Tools may opt out by setting `metadata.truncated` themselves (`tool.ts:131-133`) — shell (tail direction), `read`,
`grep`, `glob` do. `read` layers its own caps: 2000 lines, **2000 chars per line**, 50 KB, and appends a *resumable*
hint `(Output capped at 50 KB. Showing lines A-B. Use offset=N to continue.)` (`read.ts:13-17,162-164,345`).

**V2 `ToolOutputStore`** (`packages/core/src/tool-output-store.ts`) — same numbers, three behavioral changes:
1. **Head + tail preview**, not head-only: `ceil(n/2)` head lines + `floor(n/2)` tail lines, with grapheme-safe byte
   prefix/suffix if bytes still exceed (`:50-96`).
2. The marker sits **between** head and tail and **its own byte cost is budgeted out** (`:98-104,159`).
3. Bounding is applied **centrally, exactly once**, at `packages/core/src/tool/registry.ts:75`. Per
   `packages/core/src/tool/AGENTS.md:51` `settle` is the *only* model-output bounding boundary; leaf tools return
   complete validated output. V2's bash keeps only a 1 MB *capture* limit and does no model-output truncation
   (`bash.ts:22,170`; `AGENTS.md:53`).

Their own docs flag the leak: *"The public Session result shape currently exposes managed `outputPaths`; full storage
encapsulation requires a future opaque managed-output reference design"* (`AGENTS.md:59`).

### 2.7 MCP

V1 only. Each MCP tool becomes an AI SDK `dynamicTool` with the server's raw `inputSchema` forced to a closed object
(`packages/opencode/src/mcp/catalog.ts:42-83`). Namespacing is **lossy**:
`sanitize(client) + "_" + sanitize(name)` where `sanitize = replace(/[^a-zA-Z0-9_-]/g, "_")` (`catalog.ts:117-119`) —
`my-server` and `my.server` collide. Resource keys got a proper percent-escape scheme (`catalog.ts:104-105`); tool
names did not. Consequence: `code-mode` has to reverse the join by longest-prefix match against known server names and
falls back to "first underscore" (`packages/opencode/src/tool/code-mode.ts:38-55`).

MCP tools also overwrite built-ins by key in the same flat record with no shadowing check
(`packages/opencode/src/session/tools.ts:489`). They do get one extra gate built-ins don't: an unconditional
`ctx.ask({ permission: key, patterns: ["*"], always: ["*"] })` (`tools.ts:408`).

---

## 3. Context management — the part we most need to get right

### 3.1 V1: five independent mechanisms

**(a) The projection: `filterCompacted` + `toModelMessages`.**
Every turn, the loop calls `MessageV2.filterCompactedEffect(sessionID)` (`message-v2.ts:574`), which loads the *entire*
session newest-first in 50-row pages (`stream`, `message-v2.ts:469-490`) and then walks backwards until it hits a
completed compaction, retaining a tail from `tail_start_id` (`filterCompacted`, `:521-572`). It then **reorders the
result** so the model sees `[compaction-user, summary, ...retained tail..., rest]` (`:564-570`) — the array is
deliberately *not* chronological, which is why `latest()` carries a comment warning about it (`:578-581`).

`toModelMessagesEffect` (`:131-415`) is the durable-parts → provider-messages projection, run fresh every turn. Its
drop/rewrite rules are the substance:

- assistant messages carrying an error are **dropped entirely**, unless the error is an abort that produced real
  content (`:248-256`);
- **pending/running tool calls are synthesized as `output-error` results** with `"[Tool execution was interrupted]"`,
  explicitly because *"Anthropic/Claude APIs require every `tool_use` to have a corresponding `tool_result`"*
  (`:349-360`);
- tool output whose part is marked `compacted` becomes the literal string `"[Old tool result content cleared]"`
  (`:293-295`);
- on a **model switch**, provider metadata is withheld and reasoning parts are lowered to plain text
  (`differentModel`, `:245`, `:362-376`);
- media in tool results is extracted into a *synthetic user message* for providers that can't carry it there, with a
  per-`npm`-package capability table (`supportsMediaInToolResult`, `:147-159`, injection at `:382-399`).

There is also a genuinely bizarre workaround at `:262-284`: an empty assistant text part adjacent to signed Anthropic
reasoning is replaced with a **single space**, because dropping it shifts signature positions and keeping it as `""`
gets filtered by the SDK and rejected by Anthropic. The comment admits they don't know where the shape originates.

**(b) Overflow detection is reactive, from real usage.** `isOverflow` (`packages/opencode/src/session/overflow.ts:22-34`)
compares the *reported token usage of the last completed turn* against `usable()` = `model.limit.input - reserved`, or
`context - maxOutputTokens`, with `reserved` defaulting to `min(20_000, maxOutputTokens)` (`overflow.ts:8-20`). Two
trigger points: after a turn (`prompt.ts:1161-1168`) and **mid-stream** at `step-finish`, which sets
`ctx.needsCompaction` and makes `Stream.takeUntil` cut the stream short (`processor.ts:477-482`,
`processor.ts:644`). A provider `ContextOverflowError` is also converted into `needsCompaction` rather than a failure
(`processor.ts:607-618`).

**(c) Compaction is a message in the transcript, not an operation.** `compaction.create` writes a **user message
carrying a `compaction` part** (`compaction.ts:552-575`). The loop later sees it in `tasks` and runs
`compaction.process` (`prompt.ts:1149-1159`). This is the mechanism I would steal first: the compaction boundary is
durable, ordered, and replayable, and `tail_start_id` records exactly where the retained tail begins
(`compaction.ts:454-459`).

Selection (`compaction.ts:224-275`): keep the last `tail_turns` (default 2, `:229`) turns that fit a budget
`preserve_recent_tokens`, defaulting to `min(8000, max(2000, 25% of usable))` (`:116-121`). If the oldest kept turn
doesn't fit, `splitTurn` (`:141-164`) scans forward inside that turn for the first message index whose suffix fits.
Everything before becomes the head, which is summarized.

Summarization input is a **flattened text rendering**, not messages: `serialize` (`:55-86`) emits `[User]:`,
`[Assistant]:`, `[Assistant reasoning]:`, `[Assistant tool call]: name(json)`, `[Tool result]: …` with tool output
truncated to `TOOL_OUTPUT_MAX_CHARS = 2000` (`:30,52-53`) and pruned output rendered as
`"[Old tool result content cleared]"`. Prior completed compactions are hidden from the input and their last summary is
fed in as `previousSummary` (`:370-377`). The compaction agent runs with `tools: {}` and `system: []`
(`:425-426`).

**(d) `prune` — a cheap, lossy pass that runs after every loop exit.** `compaction.prune`
(`compaction.ts:279-323`) walks the transcript backwards, skips the two most recent turns, protects the most recent
`PRUNE_PROTECT = 40_000` tokens of tool output, and marks older *completed* tool parts as `compacted` (which erases
their output from all future projections) — but only if the total saving exceeds `PRUNE_MINIMUM = 20_000`
(`:28-29,314`). `skill` outputs are protected by name (`:31`). It is fired forgetfully after the loop
(`prompt.ts:1338`) and gated on `cfg.compaction.prune`.

This is the mechanism I find most instructive: **the cheapest large win in a coding agent's context is deleting old
tool output, not summarizing prose**, and they do it destructively and separately from summarization. Note it is
*irreversible in the projection* — the marker is on the durable part.

**(e) Lazy, deduplicated instruction retrieval.** `Instruction.resolve` (`packages/opencode/src/session/instruction.ts:179-221`)
runs *when the model reads a file*: it walks upward from that file to the workspace root, finds `AGENTS.md`/`CLAUDE.md`
in intermediate directories, skips ones already loaded anywhere in the transcript or already claimed for this message,
and appends the content to the `read` tool's output inside `<system-reminder>` tags
(`packages/opencode/src/tool/read.ts:355-357`). Per-message claims are released at
`Effect.ensuring(instruction.clear(handle.message.id))` (`prompt.ts:1331`). Root/global instruction files are loaded
once into the system prompt instead, first-match-wins so ancestors don't stack (`instruction.ts:110-153`, comment at
`:122`).

**(f) Subagents as context firewalls.** The `task` tool returns **only the last text part** of the child session's
final assistant message (`packages/opencode/src/tool/task.ts:213`), wrapped in
`<task id state><task_result>…</task_result></task>` (`:64-79`). The child's entire transcript — every tool call, every
50 KB file read — stays in its own session and never enters the parent. This is the single highest-leverage context
mechanism in the whole system.

### 3.2 V2: the Context Epoch — the best idea in the repo

V2 replaces "rebuild the system prompt every turn" with a **frozen baseline plus chronological deltas**.

`SessionContextEpochTable` (`packages/core/src/session/sql.ts`, near the end): `{ session_id PK, baseline TEXT,
snapshot JSON, baseline_seq INTEGER }`. `baseline` is the **exact joined system-prompt text**, stored verbatim and
reused byte-for-byte across process restarts.

`SystemContext` (`packages/core/src/system-context/index.ts`) is a small algebra. A `Source<A>`
(`:32-39`) is `{ key, codec, load: Effect<A | Unavailable>, baseline(A) => string, update(prev, cur) => string,
removed?(prev) => string }`. `make` (`:135-173`) hides `A` behind a WeakMap-free packed closure so differently-typed
sources compose; `combine` rejects duplicate keys (`:176-180`). Three interpreters:

- `initialize` (`:198-206`) — render all sources, **block if any is `unavailable`** (`InitializationBlocked`, `:82-89`);
- `reconcile` (`:218-226`) — compare each source against the stored snapshot and return exactly one of
  `Unchanged | Updated{text, snapshot} | ReplacementReady | ReplacementBlocked`;
- `replace` (`:283-291`) — render a fresh generation, blocked while a previously admitted source is unavailable.

`prepareOnce` (`packages/core/src/session/context-epoch.ts:40-78`) wires it: on `Updated` it publishes a
`SessionEvent.ContextUpdated` **durable message** whose `commit` hook advances the snapshot in the same transaction
(`:72-76`). On `ReplacementReady` (only when a compaction is newer than the current baseline, `:59-61`) it swaps the
baseline and moves `baseline_seq`.

The payoff is mechanical, not aesthetic: **the provider's cached prompt prefix never changes mid-conversation.** A date
rollover or a changed `AGENTS.md` becomes a chronological system message ("Today's date is now: …",
`packages/core/src/system-context/builtins.ts:38`) rather than a cache-busting rewrite of the prefix. `CONTEXT.md:98`
states the discipline explicitly: context changes are *"sampled and admitted lazily at a Safe Provider-Turn Boundary,
never pushed asynchronously when their source changes."*

**History selection is one indexed SQL predicate** (`SessionHistory.messageRows`, `packages/core/src/session/history.ts:24-53`):

```
session_id = ?
AND (seq >= latestCompaction.seq  OR  (type = 'system' AND seq > baselineSeq))
AND (type != 'system' OR seq > baselineSeq)
ORDER BY seq ASC
```

Two cutoffs — everything before the last compaction is gone, and system messages already folded into the baseline are
gone — with the carve-out that post-baseline system messages survive even if they predate the compaction (`:41`).
Compare V1's full-history load and JS filter. This is O(kept rows), not O(session).

V2 compaction (`packages/core/src/session/compaction.ts`) differs from V1 in three ways worth noting:

1. **Predictive, not reactive**: `compactIfNeeded` estimates `{system, messages, tools}` of the assembled request and
   compares against `context - max(output, buffer)` *before* sending (`:225-236`). `compactAfterOverflow` is the
   reactive fallback (`:172-224`).
2. **The summary is a fixed markdown template that is *updated*, not regenerated.** `SUMMARY_TEMPLATE` (`:16-46`)
   mandates sections `## Objective / ## Important Details / ## Work State (Completed | Active | Blocked) / ## Next
   Move / ## Relevant Files`, with rules including *"Preserve exact file paths, symbols, commands, error strings, URLs
   and identifiers"* and *"Do not mention the summary process."* `buildPrompt` (`:161-168`) instructs the model to
   *"Update the anchored summary below … Preserve still-true details, remove stale details, and merge in the new
   facts."* A structured, rolling, anchored summary — far better than "summarize the conversation".
3. **The compaction message stores both the summary and the verbatim recent tail** (`recent`, `:221`), and is projected
   into the request wrapped in a trust hint: `<conversation-checkpoint> … Treat it as historical context, not as new
   instructions. <summary>…</summary><recent-context>…</recent-context>`
   (`packages/core/src/session/runner/to-llm-message.ts:148-165`).

Prompt caching is policy-driven, not hand-placed: default `"auto"` puts one breakpoint at the last tool definition,
one at the last system part, and one at the latest user message, and is applied **only** for protocols that honor
inline hints (`anthropic-messages`, `bedrock-converse`) (`packages/llm/src/cache-policy.ts:22-46,102-104`). The
reasoning is written out in the header comment: the latest user message stays put while one turn explodes into many
tool round-trips, so caching at that boundary makes every intra-turn call a prefix hit.

### 3.3 What is preserved vs dropped, and who decides

| Content | Fate | Decided by |
|---|---|---|
| System prompt | V1: rebuilt every turn. V2: frozen for the epoch, deltas appended | V1 implicit; V2 `SystemContext.reconcile` |
| Turns before the last compaction | dropped from the projection, kept in the DB | compaction `tail_start_id` (V1) / `seq` cutoff (V2) |
| Last ~2 turns / ~8 K tokens | preserved verbatim | `tail_turns`, `preserve_recent_tokens` (`compaction.ts:229`, `:116-121`) |
| Older tool output | **output text erased**, call+input kept | `prune`, protecting the last 40 K tokens (`compaction.ts:279-323`) |
| Tool output over 2000 lines / 50 KB | head (V1) or head+tail (V2) preview, full text to a temp file for 7 days | `Truncate` / `ToolOutputStore` |
| Errored assistant turns | dropped from the projection entirely | `toModelMessagesEffect:248-256` |
| Unfinished tool calls | synthesized as error results | `toModelMessagesEffect:349-360` |
| Reasoning + provider metadata | dropped/lowered to text on model switch | `differentModel` (`:245,362-376`) |
| Subagent transcripts | never enter the parent; only the final text does | `task.ts:213` |
| Media attachments | stripped on overflow-compaction, replaced by `[Attached mime: name]` | `stripMedia` (`:213-217`, `compaction.ts:478-480`) |

---

## 4. Permission and safety boundary

**`SECURITY.md` is unusually honest and matches the code**: *"OpenCode does **not** sandbox the agent. The permission
system exists as a UX feature to help users stay aware of what actions the agent is taking … it is not designed to
provide security isolation."* There is no seatbelt, no landlock, no container, no process isolation anywhere in the
repo that I found.

### 4.1 Default posture: allow-by-default

This is the fact to internalize. `packages/opencode/src/agent/agent.ts:119-136`:

```ts
const defaults = Permission.fromConfig({
  "*": "allow",
  doom_loop: "ask",
  external_directory: { "*": "ask", ...whitelistedDirs → "allow" },
  question: "deny", plan_enter: "deny", plan_exit: "deny",
  read: { "*": "allow", "*.env": "ask", "*.env.*": "ask", "*.env.example": "allow" },
})
```

`evaluate` (`packages/opencode/src/permission/index.ts:28-38`) takes the **last matching rule** across rulesets and
falls back to `"ask"` — but that fallback is unreachable in practice because `"*": "allow"` matches everything. So by
default `bash`, `edit`, `write` all execute with no prompt. The real boundary is `external_directory`: writing or
reading **outside the workspace** asks. `rm -rf` inside the workspace is not special-cased anywhere.

### 4.2 How the boundary is computed for shell

The shell tool parses the command with **tree-sitter-bash / tree-sitter-powershell** (WASM, lazily loaded,
`packages/opencode/src/tool/shell.ts:311-336`), walks every command node, and for commands in a known `FILES` set
resolves path arguments to absolute paths; any resolved path outside the workspace adds its directory to
`scan.dirs` (`shell.ts:378-414`). Then `ask` raises `external_directory` with globs for those dirs and a
`<toolID>` permission carrying **the raw command text as the pattern** plus an "always" pattern derived from
`BashArity.prefix(tokens) + " *"` (`shell.ts:263-291`, `:407-410`).

`BashArity.prefix` (`packages/opencode/src/permission/arity.ts:1-9`) resolves how many tokens constitute the
"human-understandable command" (`git checkout` = 2, `npm run dev` = 3, `rm` = 1) from a lookup table — and the table's
provenance is a **prompt, pasted into the source as a comment** (`arity.ts:11-24`: *"Generated with following
prompt: You are generating a dictionary of command-prefix arities…"*). So the granularity of every remembered shell
approval depends on an LLM-generated table. It works, and it is also exactly the kind of thing that will silently
mis-scope one day.

So: tree-sitter is used for **path extraction and command enumeration**, not for danger classification. No structural
`rm -rf /` detection exists.

### 4.3 Approval flow

`Permission.ask` (`packages/opencode/src/permission/index.ts:67-107`): evaluate every pattern; any `deny` →
`DeniedError`; all `allow` → return; otherwise create a `Deferred`, store it in an in-memory pending map, publish
`Permission.Event.Asked`, and **block the tool's fiber on the Deferred**. `reply` (`:109-167`) resolves it.

Three details:
- **"Always" decisions are in-memory only** (`approved: PermissionV1.Rule[]` inside `InstanceState`, `:25,50`). They
  do not survive a restart. (V2 adds a persisted `PermissionTable` keyed by project + action + resource in
  `packages/core/src/permission/saved.ts`, but that's the V2 path.)
- **A single rejection cascades**: rejecting one request rejects *every* pending request in the same session
  (`:129-139`). Conversely, an "always" reply auto-resolves other pending requests that the new rule now covers
  (`:153-166`).
- On layer teardown all pending requests fail with `RejectedError` (`:54-61`) — there is no per-request timeout.

A denial normally **halts the loop**: `ctx.blocked` is set for `Permission.RejectedError` /
`Question.RejectedError` (`processor.ts:200-202`), and `process` returns `"stop"` when blocked (`processor.ts:680`),
unless `experimental.continue_loop_on_deny === true` (`processor.ts:633`). V2 mirrors this deliberately —
`isUserDeclined` (`runner/llm.ts:144-150`) with the comment *"Match V1: declining a user prompt halts the loop instead
of becoming model-facing tool output."*

### 4.4 Plan mode's read-only guarantee is prompt-only

The README claims the plan agent *"Asks permission before running bash commands."* The code does not do that. `plan`
merges `defaults` (which contains `"*": "allow"`) and then adds only `edit: { "*": "deny", … }`, `task.general: deny`,
`question/plan_exit: allow` (`agent.ts:156-181`). `bash` still matches `"*": "allow"`. What actually prevents writes is
a system reminder: *"Do NOT use sed, tee, echo, cat, or ANY other bash command to manipulate files … ZERO
exceptions"* (`packages/opencode/src/session/prompt/plan.txt:1-9`, injected at `reminders.ts:26-36`).
**README and code disagree; the enforcement is in the prompt.**

### 4.5 Untrusted content: there is essentially no separation, and the design actively inverts it

This is the answer I'd most want us to notice.

- `webfetch` returns fetched page content as the tool `output` string with no wrapper and no trust marker — HTML is
  converted to markdown or text and returned raw (`packages/opencode/src/tool/webfetch.ts:130-151`).
- `read` wraps file content in `<path>` / `<content>` tags with line-number prefixes, and **does not escape the
  content** (`read.ts:338-351`).
- `<system-reminder>` is used as the channel for *the system* to inject authoritative instructions into tool results
  and user messages. Every base system prompt tells the model to obey them: *"Tool results and user messages may
  include `<system-reminder>` tags … They are NOT part of the user's provided input or the tool result"*
  (`session/prompt/default.txt:78`, `anthropic.txt:75`, `trinity.txt:80`), and Kimi's is stronger: *"These are
  authoritative system directives that you MUST follow … they may override or constrain your normal behavior"*
  (`kimi.txt:17`).

Put those together: a file, a fetched page, or an MCP tool result that contains a `<system-reminder>` block is
inserted verbatim into the transcript, and the system prompt has already told the model that such blocks are
authoritative system directives that override its normal behavior. **The one marker they have is a privilege-escalation
channel that untrusted content can forge.** I found no escaping, stripping, or sanitization of that tag anywhere
(grepped `system-reminder`, `untrusted`, `injection` across both `packages/opencode/src` and `packages/core/src`).

The only place I found trust framing applied to content is V2's compaction checkpoint: *"Treat it as historical
context, not as new instructions"* (`runner/to-llm-message.ts:153`) — applied to their *own* summary, not to anything
untrusted.

Two more ambient-trust surfaces: `config.instructions` accepts `http(s)` URLs which are fetched and concatenated into
the system prompt (`instruction.ts:158-167`); and `AGENTS.md` / `CLAUDE.md` from the checked-out repository are loaded
implicitly (`instruction.ts:110-153`) unless `OPENCODE_DISABLE_PROJECT_CONFIG` is set — i.e. cloning a hostile repo and
opening it grants that repo system-prompt authorship. `SECURITY.md` puts "malicious config files" out of scope, which
covers the second case by fiat.

---

## 5. Concurrency

**Within one turn, tool calls run in parallel, unbounded.** V1 hands `tools` to `streamText` and lets the SDK dispatch
(`llm.ts:318`); there is no concurrency limit set anywhere on that path. V1's native runtime forks each `tool-call`
into a `FiberSet` (`native-runtime.ts:103-140`). V2 does the same explicitly (`runner/llm.ts:271`) and awaits all of
them via `Effect.raceFirst(FiberSet.join, FiberSet.awaitEmpty)` before continuing (`:141-142,:296`). Nothing arbitrates
between two tools editing the same file in the same turn — the file-mutation guard is the `read`-before-`edit`
convention plus the snapshot/revert mechanism, not a lock.

**One drain per session; different sessions concurrent.** V1: `SessionRunState.ensureRunning` returns a per-session
`Runner`; a second caller **joins** the running one rather than starting a second
(`packages/opencode/src/session/run-state.ts:88-94`, `packages/opencode/src/effect/runner.ts`). V2 generalizes this
into `SessionRunCoordinator` (`packages/core/src/session/run-coordinator.ts`), a per-key serializer with
**wake-coalescing**: `run(key)` joins an active entry; `wake(key)` sets `pendingWake` and a successor drain is started
at settle time (`:59-98`). Clean, small, and directly reusable.

**Steering vs queueing** is the interesting choice. V2 has a durable inbox table `session_input` with
`admitted_seq` / `promoted_seq` (`packages/core/src/session/sql.ts`). A prompt is *admitted* durably, then *promoted*
into visible history at a safe boundary (`SessionInput.admit`, `promoteSteers`, `promoteNextQueued`,
`packages/core/src/session/input.ts:41,245,268`). `steer` prompts promote at the next provider-turn boundary while the
run continues; `queue` prompts promote only when the session would otherwise go idle
(`runner/llm.ts:187-196,:401-404`). Promoting new input **resets the step allowance** (`:195`). This is a better model
than "interrupt and restart", and it exists because the boundary is explicit.

**Subagents.** `task` creates a real child `Session` with `parentID` (`task.ts:156-172`). Sharing rules:
- **Depth limit `subagent_depth ?? 1`** — one level by default (`task.ts:104-117`).
- Child permissions are derived from the parent *session* ruleset intersected with the subagent's own, then forced
  denies for `todowrite`, for `task` itself (so a subagent can't spawn subagents unless explicitly granted), and for
  `experimental.primary_tools` (`task.ts:139-172`).
- Model inherits the parent's unless the agent pins one (`task.ts:181-184`).
- **Only the final text comes back** (`task.ts:213`) — see §3.1(f).
- Cancelling the parent cancels the whole background-job tree transitively (`run-state.ts:111-143`).
- Background subagents (fire-and-forget, result injected later as a synthetic user prompt) are behind
  `OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS` (`task.ts:98-102`, injection at `:216-243`).

**What they deliberately did not parallelize:** two drains for the same session (V1 joins, V2 coalesces); event
publication inside a turn (V2 serializes it behind a `Semaphore(1)` — `runner/llm.ts:228-230` — so persisted event
order is deterministic); and tool settlement atomicity (V2 wraps side effects + durable result in
`Effect.uninterruptibleMask`, `:250-271`). `CONTEXT.md:384` states the boundary: *"Keep local Session drains
process-local until clustering is implemented … post-crash continuation recovery requires a separate explicit design
before it may retry provider work."*

---

## 6. Provider abstraction

**V1 = Vercel `ai` SDK + a 1849-line compatibility file.** `packages/opencode/src/provider/transform.ts` is the honest
answer to "how do you support many models". It contains, among much else:

- `temperature(model)` / `topP` / `topK` chosen by **substring-matching the model id**: `north-mini-code → 1.0`,
  `qwen → 0.55`, `claude → undefined`, `glm-4.6 → 1.0`, `minimax-m2 → 1.0`, `kimi-k2 → 0.6` unless it contains
  `thinking`/`k2.`/`k2p`/`k2-5` in which case `1.0`, plus a regex list of Gemini models with sampling defaults
  (`transform.ts:519-565`).
- per-`npm`-package branches for message normalization, caching markers, and unsupported parts (`:168-517`).
- a per-model JSON-Schema rewriter (`:1506-1645`).

There *is* a capability flag — `model.capabilities.temperature` gates whether temperature is sent at all
(`packages/opencode/src/session/llm/request.ts:124-126`) — but the *value* falls back to id sniffing. Model metadata
comes from `https://models.opencode.ai` (a models.dev mirror), cached to disk, overridable via
`OPENCODE_MODELS_URL` / `OPENCODE_MODELS_PATH` (`packages/core/src/models-dev.ts:160-227`).

Concrete degradations when a provider lacks a feature:
- **No media in tool results** → extracted into a synthetic user message, per a hardcoded `npm`-package table
  (`message-v2.ts:147-159`).
- **No `$ref` support** → all `$defs` inlined for everyone (`json-schema.ts:121-144`).
- **OpenAI structured-output constraints** → `strict: false` forced on every function tool for
  `@ai-sdk/openai`, `@ai-sdk/azure`, `@ai-sdk/amazon-bedrock/mantle` (`request.ts:149-158`).
- **Copilot needs a `tools` field when replaying tool calls** → a phantom `_noop` tool is injected whose description
  is *"Do not call this tool. It exists only for API compatibility"* (`request.ts:159-175`).
- **No native structured output** → structured output is implemented as a *tool*: a synthetic `StructuredOutput` tool
  plus `toolChoice: "required"` plus a system-prompt paragraph (`prompt.ts:74-82,1243-1250,1285`), with a
  `StructuredOutputError` if the model answers in prose instead (`prompt.ts:1309-1316`).
- **Model switch mid-session** → reasoning signatures and provider item ids are withheld and reasoning is lowered to
  text (`message-v2.ts:245,362-376`; V2's rule at `to-llm-message.ts:70-95`; policy stated at `CONTEXT.md:135`).

**V2 = their own protocol layer**, and it is a genuinely better factoring. `Protocol<Body, Frame, Event, State>`
(`packages/llm/src/route/protocol.ts:37-64`) owns *what the API looks like* — request-body builder + body schema +
a streaming state machine (`initial`/`step`/`terminal`/`onHalt`). Deployment concerns (URL, headers, auth, framing) are
separate, composed by `Route.make`. The doc comment states the payoff: *"This separation is what lets DeepSeek,
TogetherAI, Cerebras, etc. all reuse `OpenAIChat.protocol` without forking 300 lines per provider"*
(`protocol.ts:22-24`). Six protocols exist (`openai-chat`, `openai-responses`, `openai-compatible-chat`,
`anthropic-messages`, `gemini`, `bedrock-converse` with binary event-stream framing).

**Retry** (`packages/opencode/src/session/retry.ts`): classification is largely **regex over error messages and
bodies** (`:31-38`) plus `statusCode >= 500`; backoff is `2000 × 2^(attempt-1)` capped at 30 s when no headers, else
honoring `retry-after-ms` / `retry-after` (seconds or HTTP date) with a 32-bit cap (`:26-75`). Context-overflow errors
are explicitly not retried (`:79`). **There is no maximum attempt count** — `policy` (`:175-198`) only stops when the
error stops being classified as retryable, so a persistently rate-limited provider retries forever. V2 lists
*"Bound provider retries and repeated identical tool calls"* as unchecked (`runner/llm.ts:55`).

---

## 7. State and durability

**Storage is SQLite via Drizzle.** V1 tables (`packages/core/src/session/sql.ts`): `session`, `message` (`{id,
session_id, timestamps, data: JSON}`), `part` (`{id, message_id, session_id, timestamps, data: JSON}`), `todo`. Note the
shape: **one JSON blob per message and per part**, with indexes on `(session_id, time_created, id)` and
`(message_id, id)`. Streaming writes go through `session.updatePart` on every text delta.

V2 tables in the same file: `session_message` (`{id, session_id, type, seq, timestamps, data}` with a **unique index
on `(session_id, seq)`**), `session_input` (the durable prompt inbox), `session_context_epoch` (the frozen baseline).

**V2 has a real event log.** `packages/core/src/event/sql.ts`: `event_sequence {aggregate_id PK, seq, owner_id}` and
`event {id PK, aggregate_id, seq, type, data}` with `unique(aggregate_id, seq)`. `EventV2.publish`
(`packages/core/src/event.ts:237-361`) runs, **inside one uninterruptible SQLite transaction**: read the current seq;
encode; run every registered projector for that event type (`:320-322`); run the caller's local `commit(seq)` hook
(`:323`); upsert the sequence; insert the event. So *the projection and the append are atomic*, and a projector cannot
observe an event that failed to persist.

Idempotency and replay are handled: publishing the same event id twice at an existing seq is a no-op if the stored
payload is deep-equal, and a hard `"Replay diverged at aggregate X sequence N"` otherwise (`:262-289`); a
sequence-number gap fails with `"Sequence mismatch"` (`:295-301`); `owner_id` claims guard concurrent replayers
(`:254-260`). `CONTEXT.md:165` describes the public consumer: `sessions.events({ sessionID, after })` replays durable
events after a cursor then continues live.

**Can a session be resumed mid-turn?** Partially, and they say so.
- V1: the transcript is durable, so restarting and prompting again re-enters `runLoop`, which re-derives state from the
  DB. But interrupted tool parts were rewritten to `status: "error", interrupted: true`
  (`processor.ts:577-593`) rather than retried, so the *work* is lost; the model sees
  `"[Tool execution was interrupted]"` and decides what to do. In-memory state (permission "always" grants, pending
  approvals, background jobs) is lost.
- V2: `run` starts by calling `failInterruptedTools` (`runner/llm.ts:119-139,390`) which publishes a durable
  `Tool.Failed` for any pending/running tool from a previous process. That is *reconciliation*, not resumption.
  `CONTEXT.md:104` is explicit: *"A Session Drain has no durable identity or transcript boundary. Durable recovery must
  reason from prompts, projected history, provider attempts, and tool state rather than inventing an enclosing
  execution identity."* And `CONTEXT.md:384`: post-crash continuation recovery *"requires a separate explicit design
  before it may retry provider work."* **So: replayable transcript, no resumable turn.**

**Checkpoint/revert uses a shadow git repo.** `Snapshot` (`packages/core/src/snapshot.ts:91-221`) creates a separate
git directory at `~/.local/share/opencode/snapshot/<projectID>/<hash(worktree)>` (`:98`) and captures the entire
worktree tree — **including untracked files up to 2 MB each** (`:134-138`) — at `step-start` and `step-finish`
(`processor.ts:425,436`). File-level diffs become a `patch` part on the assistant message
(`processor.ts:457-468`). Revert restores from the shadow repo (`packages/opencode/src/session/revert.ts`). Elegant:
checkpointing that neither pollutes the user's git history nor requires the user to have committed.

**IDs are ascending/monotonic** (`MessageID.ascending()`, `PartID.ascending()`) and ordering matters because the loop
tie-breaks by `(time.created, id)` (`message-v2.ts:600-604`) — with an explicit caveat that *imported* messages may not
have monotonic ids (`:578-581`).

---

## 8. What is coding-specific and would NOT transfer

Being blunt, because a naive port here is where the cost lands. Our output is a CRDT document tree rendered on a
canvas, not text files.

**8.1 Nearly the entire tool surface is text-file-shaped, and its context economics don't apply.**
`read`/`edit`/`write`/`grep`/`glob`/`apply_patch` exist because source code is line-addressable text that the model
can partially read and patch. Their whole truncation regime (2000 lines / 50 KB, head slices, `offset=N to continue`,
`read.ts:345`) is *pagination over a linear byte stream*. A node tree has no meaningful "line 400". Our equivalent
questions are different in kind: how do you show a 4000-node document to a model at all? The answer is a **lossy
structural projection with a depth/breadth budget** (a summarized subtree, with ids for drill-down), not head/tail
truncation. Do not port `Truncate`; port the *idea* that the truncation notice teaches the model its recovery path
(`truncate.ts:129-131`).

**8.2 Their state is idempotent-by-content; ours is not.**
`edit` with `oldString`/`newString` either matches or fails, and a re-run is detectable. Our operations mutate a shared
CRDT — `insertNode`, `moveNode`, `wrapInContainer`. A retried tool call after an ambiguous failure **duplicates
geometry**. opencode has no design for this because it doesn't need one: their retry story is "the file is either
patched or not, the model can read it back." We need per-operation idempotency keys or an equivalent of
`applyCandidateOperations`' validate → dry-run on a clone → re-validate → commit-as-one-undo-step, and we should be
suspicious of anything in opencode that leans on re-reading to recover.

**8.3 The git shadow-repo snapshot does not transfer, but its *contract* does.**
`Snapshot` (`snapshot.ts:98`) works because the workspace is a filesystem tree that git can hash. Our document is a
Yjs doc with an undo manager. The contract worth copying is the pairing: **one checkpoint per step, a file-level (for
us, node-level) diff attached to the assistant message, and revert-to-step as a first-class user action**
(`processor.ts:425,436,457-468`). We already have `doc.atomic(label, fn)` and labeled undo stack items; the missing
piece is *binding an undo boundary to an agent step and surfacing the diff in the transcript*.

**8.4 Finish-reason-driven continuation is a workaround we should skip.**
V1 infers "am I done" from the provider's finish reason plus a scan for unanswered tool calls
(`prompt.ts:1111-1116`) and needed an explicit override because providers lie (`:1103-1105`). V2's rule — continue iff
a local tool ran (`runner/llm.ts:243-248`) — is strictly better and cheaper. Start there.

**8.5 The permission model's granularity is command-shaped and its default is wrong for us.**
`"*": "allow"` (`agent.ts:120`) is defensible for a local CLI where the user typed the prompt and owns the machine, and
`SECURITY.md` says as much. It is not defensible for a hosted design product where a generated document is a shared
artifact. Also, their remembered-approval granularity comes from `BashArity` — an LLM-generated table mapping command
prefixes to token counts (`arity.ts:11-24`). Our analogue ("allow this agent to restyle any node under this frame") is
a *scope in the document tree*, which we can compute exactly. We should not inherit a heuristic where we have ground
truth.

**8.6 Do not inherit `<system-reminder>`.**
It is a forgeable privilege channel: the system prompts declare those tags authoritative
(`prompt/default.txt:78`, `kimi.txt:17`), and file/web/MCP content is inserted verbatim with no escaping
(`read.ts:338-357`, `webfetch.ts:130-151`). In a design product the untrusted surface is *worse*: imported Figma
files, layer names, copy text, fetched brand pages, plugin output — all of it is attacker-authorable and all of it will
be in the model's context. If we adopt any marker for privileged instructions, the content channel must be escaped, or
better: put privileged instructions only in the system role and give untrusted content a wrapper we strip-and-escape
on the way in.

**8.7 The `.txt`-per-tool + eight per-model system prompts pattern is a maintenance liability at their scale, not a win.**
Eight forked base prompts selected by model-id substring (`system.ts:27-42`) plus 1849 lines of `transform.ts`
model sniffing is what "support every model" actually costs. If we ship on one or two models, resist this. Their V2
capability-descriptor direction (`packages/llm`) is the shape to grow into if we ever need breadth.

**8.8 Text-flattening for summarization loses what matters for us.**
`serialize` (`compaction.ts:55-86`) renders the transcript to `[Assistant tool call]: name(json)` lines. For code that
is nearly lossless — the tool call *is* the change. For us, `moveNode({id, x, y})` × 200 summarizes to nothing useful;
what should survive compaction is **design intent and the current document state**, not the operation log. V2's anchored
template (`compaction.ts:16-46`) is the right instinct with the wrong sections. Ours would be closer to: brief,
constraints/tokens in play, what the document currently contains, what's unresolved, next move — and critically, the
*current document projection should be regenerated from the doc*, not summarized from history. That is a real advantage
we have over a coding agent: our world state is small, structured, and queryable, so we can re-derive it cheaply
instead of carrying it in the transcript. **Compaction for us should mean "drop the history and re-project the
document", which is much stronger than summarizing.**

**8.9 Their unbounded loops are only survivable because a human is watching.**
`maxSteps = agent.steps ?? Infinity` (`prompt.ts:1178`), retries with no attempt cap (`retry.ts:175-198`), tool
concurrency unbounded. A terminal user notices and hits Escape. A generation running server-side against a paid model
does not have that supervisor. We need hard caps on steps, wall-clock, spend, and operation count, and V2's own TODO
list agrees (`runner/llm.ts:52-55`).

---

## 9. Verdict — what to copy, in priority order

1. **Compaction as a durable, ordered message in the transcript** (`compaction.ts:552-575`, `filterCompacted`
   `message-v2.ts:521-572`; V2's `seq` cutoff `history.ts:24-53`). The boundary is data, so it replays, and history
   selection becomes a query rather than a rebuild.
2. **The Context Epoch** (`context-epoch.ts`, `system-context/index.ts`): freeze the system prompt per epoch, persist
   the exact text, emit ambient changes as chronological system messages, start a new epoch on compaction. This is how
   you get stable prompt-cache prefixes without giving up a live environment.
3. **Prune before summarize** (`compaction.ts:279-323`): destructively erase old tool output while protecting the last
   ~40 K tokens. Cheapest large win, and orthogonal to summarization.
4. **Subagents as context firewalls** (`task.ts:213`): child runs in its own session; only its final text returns.
5. **The per-session drain coordinator with wake-coalescing** (`run-coordinator.ts`) and the **durable steer/queue
   inbox** (`input.ts`, `runner/llm.ts:187-196`). Mid-run user input without interrupt-and-restart.
6. **Event log with in-transaction projections** (`event.ts:237-361`).
7. **Continuation by fact, not by finish reason** (`runner/llm.ts:243-248`).
8. **Output-bounding at exactly one boundary** (`core/src/tool/registry.ts:75`, `AGENTS.md:51`) with head+tail previews
   whose marker cost is budgeted (`tool-output-store.ts:98-104`).
9. **A written domain vocabulary before the code** (`CONTEXT.md`). The quality difference between V1 and V2 is
   substantially the existence of that document.

Do **not** copy: `<system-reminder>` as-is (§8.6), `"*": "allow"` defaults (§8.5), the finish-reason continuation test
(§8.4), model-id substring sniffing (§6), unbounded steps/retries (§8.9), or the line-oriented truncation regime
(§8.1).

---

## 10. Coverage — what I did not read

Read in full or near-full: `packages/opencode/src/session/{prompt.ts (loop + prompt + title regions), processor.ts,
compaction.ts, message-v2.ts, overflow.ts, reminders.ts, instruction.ts, retry.ts, run-state.ts, system.ts,
llm.ts (stream setup), llm/request.ts}`; `packages/opencode/src/{permission/index.ts, permission/arity.ts (head),
agent/agent.ts (defaults region), tool/task.ts, tool/shell.ts (parse/ask/collect), tool/read.ts (output region),
tool/webfetch.ts (grep), effect/runner.ts (head)}`; `packages/core/src/{session/runner/llm.ts,
session/runner/to-llm-message.ts, session/runner/max-steps.ts, session/context-epoch.ts, session/compaction.ts,
session/history.ts, session/input.ts, session/run-coordinator.ts, session/execution/local.ts, session/sql.ts,
system-context/index.ts, system-context/builtins.ts, event/sql.ts, event.ts (publish region),
permission/saved.ts, snapshot.ts (grep)}`; `packages/llm/src/{cache-policy.ts, route/protocol.ts}`;
`CONTEXT.md`, `AGENTS.md`, `SECURITY.md`, `README.md`. Plus a full delegated read of the tool layer
(`tool/tool.ts`, `tool/registry.ts`, `tool/json-schema.ts`, `tool/truncate.ts`, `tool/truncation-dir.ts`,
`tool-output-store.ts`, `llm/tool.ts`, `llm/tool-runtime.ts`, `session/tools.ts`, `session/llm/ai-sdk.ts`,
`session/llm/native-runtime.ts`, `mcp/catalog.ts`, `core/src/tool/*`).

**Not read at all:** the TUI (`packages/tui`, `packages/session-ui`, `packages/ui`), desktop app
(`packages/desktop`), web/console/stats apps, `packages/app`; `packages/server/**` beyond import tracing;
`packages/sdk`, `packages/sdk-next`, `packages/client`, `packages/protocol`, `packages/schema` internals;
`packages/plugin`, `packages/codemode`, `packages/containers`, `packages/enterprise`, `packages/identity`,
`packages/slack`, `packages/acp`; all of `packages/llm/src/{protocols,providers,route/transport,schema}` bodies (I read
the `Protocol` seam and `cache-policy`, not the six protocol implementations); most of
`packages/opencode/src/provider/transform.ts` (1849 lines — I read the sampling, schema, and media regions and
outlined the rest); `packages/opencode/src/mcp/index.ts`; `packages/core/src/{database,project,workspace,skill,
reference,share,github-copilot,oauth,credential,control-plane}`; the entire `specs/` directory (`specs/v2/session.md`
is named as the canonical V1-parity tracker and would be worth a follow-up read); all tests
(`packages/core/test/session-runner*.test.ts` would confirm the V2 loop's intended semantics); `node_modules` was not
installed, so the `ai` SDK's internal dispatch behavior (in particular its tool-call concurrency) is inferred from call
sites rather than verified.

**Explicitly could not determine:** (a) whether the `ai` SDK bounds parallel tool execution on the V1 path — no
concurrency option is set by opencode, but the SDK's own default was not verified; (b) whether the V2 runner is reachable
from any shipped CLI command today, or only from `packages/cli` / `sdk-next` (both exist, both look pre-release);
(c) how V2 intends to handle MCP and plugin tools — `packages/core/src/tool/AGENTS.md:57-58` says the design does not
exist yet; (d) the intended semantics of `owner_id` in `event_sequence` beyond replay claims, since clustering is not
implemented.
