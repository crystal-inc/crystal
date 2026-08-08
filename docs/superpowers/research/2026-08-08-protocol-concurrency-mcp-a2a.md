# Protocol-level concurrency and agent interop: MCP, A2A, AGNTCY — August 2026

Research note, 2026-08-08. Relayed out-of-band after a delivery failure, transcribed here so it is not lost. Companion to `2026-08-08-parallel-agents.md` and `2026-08-08-parallel-agents-frameworks.md`.

Labels: **[M]** measured with method · **[P]** practitioner, repeated, unmeasured · **[V]** vendor/steward self-claim.

---

## 1. MCP

### 1.1 The current revision is 2026-07-28, and it is a rewrite

Revision history: 2024-11-05 (HTTP+SSE, now deprecated) → 2025-03-26 (Streamable HTTP) → 2025-06-18 → 2025-11-25 → **2026-07-28**.

What 2026-07-28 changed, from the changelog (**[V]**, but it is the spec):

1. **Protocol-level sessions and `Mcp-Session-Id` are REMOVED.** Servers needing cross-call state use explicit server-minted handles passed as ordinary tool arguments (SEP-2567).
2. **MCP is stateless**: the `initialize`/`notifications/initialized` handshake is gone; every request carries its protocol version and client capabilities in `_meta` (SEP-2575).
3. `server/discover` added; servers MUST implement it.
4. The HTTP GET endpoint and `resources/subscribe`/`unsubscribe` are replaced by `subscriptions/listen`.
5. `ping`, `logging/setLevel`, `notifications/roots/list_changed` removed.
6. Experimental tasks moved OUT of core into an official extension (`io.modelcontextprotocol/tasks`); `tasks/list` removed (SEP-2663).
7. **Multi Round-Trip Requests (MRTR)** replace server-initiated requests (`roots/list`, `sampling/createMessage`, `elicitation/create`). Servers return `InputRequiredResult` (SEP-2322).
8. All results carry a required `resultType`: `"complete"` or `"input_required"`.
9. **SSE stream resumability and message redelivery are REMOVED** (`Last-Event-ID`, SSE event IDs). "A broken response stream loses the in-flight request; clients **MUST** re-issue it as a new request with a new request ID" (SEP-2575).

Also deprecated: Roots, Sampling, and Logging (SEP-2577) — twelve-month window. OAuth DCR (RFC 7591) deprecated in favour of Client ID Metadata Documents.

**So the answer to "how do sampling and elicitation interact with concurrent tool calls?" is: as of 2026-07-28 they don't, because they are no longer concurrent server-initiated requests.** The spec now states: "Servers **MUST NOT** initiate JSON-RPC requests, and clients do not send JSON-RPC responses."

### 1.2 The spec never says "concurrent" — flag as unevidenced consensus

A code search for "concurrent" across the spec docs returns **zero results**. Concurrency is permitted only by derivation from id correlation, and that rule *changed* in 2026:

- 2025-06-18 and 2025-11-25: "The request ID **MUST NOT** have been previously used by the requestor within the same **session**."
- 2026-07-28: "The request ID **MUST NOT** match the ID of any other request the sender has issued and **not yet received a response for**."

Narrowed from "never reuse" to "never reuse while in flight" — correct, since there are no sessions left to scope to. The only explicit concurrency invariant in the whole spec is that progress tokens "**MUST** be unique across all active requests".

### 1.3 Transports

**stdio**: "All messages share this single channel; **there are no per-request streams**." If the server exits, "any in-flight requests are simply lost and the client can retry them against the fresh process."

**Streamable HTTP**: every client message is a new POST. Servers MUST NOT send independent JSON-RPC requests on the response stream — a change from 2025-03-26 through 2025-11-25. Resumable SSE via `Last-Event-ID` is not supported.

**Cancellation is transport-divergent**: on Streamable HTTP, closing the SSE response stream *is* the cancellation signal and no `notifications/cancelled` is expected; on stdio there is no per-request stream, so the client MUST send the notification. The spec's only race acknowledgement: cancellation may arrive after a response was already sent, and "both parties MUST handle these race conditions gracefully."

### 1.4 Why sessions died (SEP-2567)

**[P]**, footnoted: "The spec does not say when a session begins or ends… **ChatGPT creates a fresh session for every individual tool call, and Claude.ai did the same until recently**; most desktop and IDE clients create one at application launch… Almost no clients resume a prior session after a disconnect. **A subagent might share its parent's session or get its own — there is no convention.**"

The multi-agent motivation, verbatim: "Session state has a cardinality of exactly one per session… Consider an orchestrator that spawns several subagents to independently research products to buy. The subagents should add to the same shopping cart but **each needs its own browser state (they are browsing different sites in parallel).**"

**[M, self-reported]** Automated survey of a 1,000-repo random sample of open-source MCP servers: 90.0% make no application-level reference to a session id at all; only **2.5%** keep session-keyed application state; 0.7% are proxies using it for sticky routing. Caveat: the classifier is an LLM and the author is the interested party.

### 1.5 The duplicate in-flight ID family — every major SDK had it, mostly unfixed

**python-sdk #3060**, 2026-07-03, **open** **[M, full repro]** — "concurrent requests with duplicate JSON-RPC ids cross-wire responses". The routing table is keyed by request id alone, so a second concurrent POST with the same id **silently overwrites** the first's slot. "Result for two overlapping requests A (id=1, slow) then B (id=1): **B receives A's response; B's response is dropped; A hangs indefinitely.**"

The reason it matters in production, verbatim: "a real production client — **claude.ai's custom-connector MCP client sends every request with `id: 1`** — triggers this constantly, and the server neither rejects nor tolerates the violation: it silently mis-routes user data. **We observed one user's tool response delivered to a different conversation's request in production.**"

Independently confirmed in **python-sdk #2655** (2026-05-21, open): "at least one caller received the wrong tool's response payload."

Same bug elsewhere: **typescript-sdk #2433** (open), **java-sdk #875** (open), **rust-sdk #941** (closed), **csharp-sdk #1670** (closed), **swift-sdk #255** (open).

**Disagreement on the fix:** several issues want the server to reject duplicate in-flight ids; **python-sdk #3192** argues the routing table is the wrong shape entirely. Neither landed. **The bug is ~14 months old across 4+ SDKs and unfixed on main in Python and TypeScript as of 2026-08-08.**

### 1.6 stdio serializes badly under concurrency

**java-sdk #875** **[M]** — `StdioClientTransport.sendMessage()` uses `tryEmitNext()` on a unicast Reactor sink; two concurrent threads mean one call fails with `FAIL_NON_SERIALIZED` and the method does not retry. "This is a normal scenario when an MCP server proxies tool calls from parallel requests to a downstream MCP server via stdio." A two-thread test "reproduces the failure in **~90% of runs**." The SDK's own TODO: "we delegate the retry and the backpressure onto the caller. This might be enough for most cases."

**rust-sdk #941** **[M]** — 200 back-to-back `tools/call` requests with 64 KiB responses lose responses entirely; still reproducible with a 60s read deadline.

**python-sdk #3089** **[M]** — GIL-bound server init starves the stdio reader: first tool call 8s standalone, **70s** when offloaded via threadpool, **deadlock** in a background thread, and warming eagerly moves the stall onto the handshake, which is worse because "a client that doesn't get the handshake in time just drops the server with no visible error." Only subprocess isolation keeps both bounded.

**python-sdk #3209** **[M]** — a lock held across an await costs 15.7s per call: `async_auth_flow` takes `context.lock` and holds it for the whole request lifetime, so the wait is "however long the server keeps an idle SSE stream open" — ~15s on Cloud Run, ~60s elsewhere. The same tool answers in ~0.07s over raw HTTP.

### 1.7 Tool-schema context cost caps parallel tool breadth

**MCP spec #2808** **[M]**, closed with zero comments (a signal in itself): "MCP tool definitions consume **5–15× more tokens than the simplest possible schema for the same tool**… In a typical Claude Code session with 20–30 registered MCP tools, the tool schema alone occupies **15–30 KB of context window before a single user message is sent**." Heavy tools measured at ~1,000 tokens each; 20 tools ≈ 10,000 tokens. Cache eviction: any tool added, removed or updated invalidates the entire prefix.

Independent operator-side confirmation, **arXiv 2607.15593** (2026-07-17) **[M]**: a cloud-scale MCP gateway with hybrid retrieval sustains **98% Top-15 recall**, scales tool access to **3,000+**, and "**reduces tool selection time by 8.9× and token usage by 23.8×**". It also confirms the sticky-routing problem from the operator side: "for stateful MCP backends with multiple replicas, preserving session affinity increases client-side complexity."

Related unfixed hazard: no protocol-level namespace for tool names. Collisions produce "**silent shadowing — first registered tool wins, second is invisible with no error**".

### 1.8 The missing primitive: idempotency

**SEP-3182**, opened 2026-08-01, open: "MCP has no way for a server to distinguish 'this request never arrived' from 'this request arrived, executed, and the response was lost' — so a client retrying after a dropped connection has no safe way to do so for a side-effecting tool call."

**This is acute precisely because 2026-07-28 deleted SSE resumability**: a broken stream MUST be re-issued with a new id, and there is no protocol-level way to make that retry safe. A live, unresolved hole in the current spec.

### 1.9 Governance

MCP is now **"Model Context Protocol a Series of LF Projects, LLC"**, under the **Agentic AI Foundation** launched 2025-12-09 (Linux Foundation; anchored by MCP, goose, AGENTS.md; OpenAI a co-founder). Technical governance is a BDFL hierarchy; one of MCP's two inventors is now Lead Maintainer Emeritus. New in 2026-07-28: a feature lifecycle and deprecation policy with a **minimum twelve-month deprecation window**.

---

## 2. A2A

**A2A 1.0 shipped 2026-03-12** (1.0.1 on 2026-05-28). Steering committee spans AWS, Cisco, Google, IBM Research, Microsoft, Salesforce, SAP, ServiceNow.

### 2.1 Unlike MCP, it says the word "concurrent"

Spec §3.5.2: "All implementations MUST deliver events in the order they were generated. **Events MUST NOT be reordered during transmission, regardless of protocol binding.**" And: "An agent MAY serve multiple concurrent streams to one or more clients for the same task… Events MUST be broadcast to all active streams… Closing one stream MUST NOT affect other active streams."

It also has partial idempotency, which MCP is still debating: get operations are naturally idempotent, `messageId` MAY be used to detect duplicate sends, cancel is idempotent, and clients SHOULD process notifications idempotently.

### 2.2 Its own maintainers say the concurrency model is broken

**A2A #1986**, a maintainer epic opened 2026-06-25 — three months *after* 1.0 shipped: "**Clients today cannot reliably recover a streaming task across a disconnect. There is no per-task event ordering, no cursor to resume from, no defined replay behavior on `tasks/resubscribe`, and ambiguous behavior when more than one stream is active for the same task.**"

**Present this disagreement as-is: the spec text says multiple concurrent streams ARE specified; the maintainer epic says the behaviour is AMBIGUOUS and needs specifying. They do not agree.**

The proposed fix, **#1810** (open, v1.1 candidate): a `generation` field giving event ordering and gap detection, long-polling via `current_generation`, and optimistic concurrency via `if_generation_match` returning 412 to prevent lost updates. **As of 2026-08-08, A2A 1.0 has no optimistic concurrency, no event sequence numbers, and no resumption cursor.**

**#1995** (open) adds that A2A is strictly server-to-client: no client streaming, `Message` is not streamable so implementors misuse `Artifact`, and "the boundary between `Message` and `Artifact` is undefined in the spec… **developers diverge on which to use for the same output, breaking interoperability**."

### 2.3 Implementation failures **[M]**

**a2a-python #1136** (open) — the spec's multiple-concurrent-streams feature taking the server down: one subscriber sink stops draining, its bounded queue fills, `asyncio.gather` over all sinks blocks forever, producers wedge, and "**the server stops serving entirely, including the static agent-card route. CPU idle, nothing logged, and it never recovers without a restart.**" One bad sink takes down delivery to all healthy ones.

**a2a-python #951** (closed) — `on_message_send` blocks the HTTP response even with `blocking=False`; "in our production environment with 4 uvicorn workers, we observed consistent **5-7s delays** even for simple task acknowledgments." The maintainer's answer is that the wait is *required* by the Message-vs-Task polymorphism and "can't be enabled by default" — so the ambiguity #1995 catalogues is what bites the async path.

### 2.4 Adoption reality

Spec hit 1.0 on 2026-03-12. The Python SDK reached 1.0 on 2026-04-20; **JavaScript four months later (2026-07-22); .NET has never shipped a 1.0 — latest is `v1.0.0-preview2`**. Microsoft's own ".NET: A2A Hosting GA" issue, opened 2026-02-25, is still open with every box unchecked.

The 169-entry partner list is **[V]**, not adoption evidence. Better proxies: the conformance kit has 45 stars; MCP's python-sdk has ~12× the stars and ~8× the forks of a2a-python.

Community attention is on **identity, not concurrency**: the agent-identity-verification proposal has 654 comments and the message-signing proposal 142, while the optimistic-concurrency proposal has 12 and the stream-resumption epic has 2.

**I could not find skeptical A2A practitioner takes** — possibly a search-coverage artifact, so do not read it as consensus. Note the asymmetry though: MCP's concurrency problems are documented by dozens of reproducible third-party issues; A2A's are documented almost entirely by its own maintainers.

---

## 3. AGNTCY, and the 2026 consolidation

**Cisco's Agent Connect Protocol is dead** — both repos archived, last push 2025-05/06, and ACP has been removed from the AGNTCY docs entirely. **IBM/BeeAI's ACP is also archived** (2025-08-25), and its successor is "consumable through Agent Stack CLI & UI **via A2A**".

**That is the consolidation story of 2025→2026: both non-Google agent-to-agent protocols from 2025 are archived, and both vendors now consume A2A.**

AGNTCY pivoted rather than died: it now supplies transport (SLIM), directory, identity and schema *beneath* A2A and MCP, shipping `slim-a2a-*` and `slim-mcp-*` bindings — and A2A blessed it back by hosting `experimental-cpb-slimrpc` inside the A2A org. 52 repos, 26 pushed in the five days before 2026-08-08.

SLIM is the only one of the three treating multiplexing, backpressure and ordering as first-class named problems — and the only one with **no measured performance data at all**. Its IETF document is an **individual Internet-Draft with no working group after three revisions**; calling it "an IETF standard" would be wrong.

**The Linux Foundation now houses MCP (via AAIF), A2A, and AGNTCY — three protocol families, one foundation, no single technical authority over them.**

Name-collision warning: "ACP" in 2026 most commonly means Zed's **Agent Client Protocol** (editor↔coding-agent), which is a different thing again and whose docs contain **no statements about concurrency at all**.

---

## 4. Capability matrix

| Concern | MCP 2026-07-28 | A2A 1.0/1.0.1 | SLIM draft-02 |
|---|---|---|---|
| Concurrent in-flight requests | legal but **never stated**; implied by id correlation | **explicit**: multiple streams and subscriptions per task | explicit multiplexing over one connection |
| Event ordering guarantee | none stated | **MUST NOT be reordered, any binding** | explicitly NOT guaranteed by the messaging layer |
| Sequence numbers / resume cursor | **no** — resumability deleted | **no** — proposed, unshipped | session-layer recovery, unspecified |
| Optimistic concurrency | **no** | **no** — proposed, unshipped | no |
| Idempotency | **no** — SEP open, one week old | partial (messageId dedup MAY; cancel idempotent) | no |
| Long-running work | tasks **extension**, polling-first, opt-in both sides, days old | core task lifecycle + push + polling + streaming | SRPC streaming |
| Cancellation | transport-divergent; race explicitly tolerated | idempotent, success not guaranteed | stream termination |
| Sessions | **removed** | stateless; state lives in the Task | persistent session layer |
| Server→client requests | **forbidden**; MRTR retry instead | n/a (peer model) | bidirectional |

---

## 5. The five walls, ranked by evidence strength

1. **Duplicate in-flight JSON-RPC ids cross-wire responses. [M]** Independent reproducers in six SDKs, one report of production cross-conversation data leakage, and a named production client that sends `id: 1` for everything. Unfixed on main in Python and TypeScript.
2. **stdio is one shared channel and the SDKs serialize badly on it. [M]** ~90%-reproducible Java sink race; Rust response loss at 200 concurrent 64 KiB responses; 8→70s Python GIL starvation with a documented deadlock.
3. **Tool-schema context cost caps effective parallel tool breadth. [M]** ~1,000 tokens per heavy tool; the spec issue was closed with zero comments; the working answer is an external retrieval gateway. Compounded by unnamespaced tool names silently shadowing.
4. **Neither protocol gives you concurrency control, so parallel agents corrupt shared state. [P + open proposals]** MCP has no idempotency, no ETags, no transactions; A2A's `ifGenerationMatch` is unshipped. Practitioners report read-modify-write races and fork memory servers to add mutexes.
5. **Streaming resumption is regressing, not improving.** MCP deleted `Last-Event-ID` resumability; A2A's maintainers admit resumption is undefined and "fragile in exactly the deployments A2A targets." Both bet on stateless retry — MCP without an idempotency mechanism to make retry safe.

---

## 6. Two claims to flag as unevidenced consensus

**"MCP is for tools, A2A is for agents, they're complementary."** Both projects say this in near-identical words — **[V]** on both sides. The one independent study (**arXiv 2607.23884**, 2026-07-26) partially undercuts it, finding MCP can support inter-agent coordination with lower complexity provided state and lifecycle are handled at the application layer, while A2A's richer native support comes with "substantially greater implementation and coordination complexity". The authors explicitly disclaim generality and give no numbers, so do not over-cite — but the clean layer split is asserted far more than it is demonstrated.

**"MCP tools can be called in parallel."** True at the protocol level and repeated everywhere, but the only person who measured says models don't: "**Technically MCP tools can be called in parallel as well, but it seems the agent is generally less likely to do so.**" No protocol change fixes that, and **no 2026 study quantifies real-world parallel-tool-call rates. That is the biggest genuine gap in the evidence base for this whole topic.**

Related independent measurement (**arXiv 2607.25635v2**, 1,723 MCP applications mined from GitHub) **[M]**: 85.2% configure servers with files, 81.1% use an official SDK, logging is common at 90.8% — but **only 37.2% gate tool execution behind a blocking approval step**, leaving the model able to invoke any enabled tool unconditionally in most applications. And **arXiv 2608.00150**: of 414 internet-facing MCP servers, **91.8% lack OAuth authentication** and 687 tool instances expose shell execution without access controls.

---

## 7. Currency flags

- **MCP core** — 2026-07-28 spec plus Jul/Aug 2026 issues. Current.
- **MCP Tasks extension** — days old. **No adoption data; do not claim it is in use.**
- **A2A** — 1.0 current; v1.1 concurrency work in flight and unshipped.
- **SLIM** — draft-02, individual Internet-Draft, no WG, no performance numbers.
- **Cisco ACP** — archived, newest activity >14 months old.
- **IBM/BeeAI ACP** — archived, ~12 months old.
- **Zed ACP** — current docs, but no concurrency specification exists at all.
