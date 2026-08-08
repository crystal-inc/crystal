# Framework deep-dive: parallelism in LangGraph, CrewAI, MAF/AutoGen/AG2, OpenAI Agents SDK

Research note, 2026-08-08. **This file fills the gap `2026-08-08-parallel-agents.md` §5 declares** ("A dedicated research thread on frameworks did not return"). That thread DID return, but its delivery to the parent failed, so the material was relayed out-of-band and is transcribed here with its citations intact.

Evidence labels as in the companion file: **[M]** measured, **[M-V]** measured by the vendor of the thing measured, **[P]** practitioner, **[V]** vendor claim, **[S]** secondary.

**Low-trust domains excluded from evidence:** agentmarketcap.ai, refactor.website, academy.kspl.tech, iterathon.tech, tacavar.com, paperclipped.de, groundy.com, dev.to/creative_santu, theagenttimes.com, releases.sh, langgraph.ai (not a LangChain domain).

---

## Version ledger (verified against PyPI/GitHub on 2026-08-08)

| Package | Version | Date |
|---|---|---|
| `langgraph` | 1.2.10 | 2026-07-28 |
| `langgraph` 1.0 GA | — | 2025-10-22 |
| `crewai` | 1.15.13 | 2026-08-07 |
| `agent-framework` (MAF) | 1.13.0 | 2026-07-30 |
| `agent-framework` 1.0 GA | — | 2026-04-02 |
| `autogen-agentchat` | 0.7.5 | 2025-09-30 — **no 2026 release, stale ~10 months** |
| `ag2` | 1.0.1 | 2026-07-29 |
| `openai-agents` | 0.19.4 | 2026-08-05 |

**Deprecations.** OpenAI Agent Builder: deprecation announced 2026-06-03, **shutdown 2026-11-30**. Assistants API: **shutdown 2026-08-26**. Magentic-One's research basis (arXiv 2411.04468) is **2024-11-07** — 21 months old and the newest first-party Magentic evidence.

---

## 1. LangGraph

### What it genuinely solves

BSP/Pregel supersteps. **[V]** "A super-step can be considered a single iteration over the graph nodes. Nodes that run in parallel are part of the same super-step, while nodes that run sequentially belong to separate super-steps."

- **A declared merge contract, enforced by exception.** `INVALID_CONCURRENT_GRAPH_UPDATE` fires when "multiple nodes in e.g. a fanout within a single step return values for the same state key". Not last-writer-wins.
- **Dynamic fan-out width** via the `Send` API from conditional edges.
- **Deterministic order inside a superstep.** Source comment (`libs/langgraph/_algo.py:256`): "sort tasks on path, to ensure deterministic order for update application".
- **`defer=True`** holds a node until all pending parallel tasks complete — for map-reduce with unequal branch lengths.
- **Durability decoupled from parallelism**: `"exit"` / `"async"` / `"sync"`, documented least-to-most durable. The docs do **not** state the default; any claim about it is unverified.
- **v1.2.0 (2026-05-12)**: `DeltaChannel` (beta) storing only the incremental delta per step; per-node timeouts raising `NodeTimeoutError`, **async nodes only**; node-level error handlers returning `Command`; `RunControl.request_drain()`, which "halts execution after the current superstep completes" — **the superstep, not the node, is the drain boundary**.
- **Platform** **[V]**: `N_JOBS_PER_WORKER` default 10; "exactly-once semantics enforced through Postgres's MVCC model".

### Walls (all open unless noted)

- **#6446**, 2025-11-14, **open 9 months** — `InvalidUpdateError` with parallel subgraphs sharing state keys. Fires even though the subgraph never writes the key: "At key 'b': Can receive only one value per step." Lineage of closed predecessors: #2581, #1964, #2336, #1909.
- **#8382**, 2026-07-19 — `DeltaChannel` replay order diverges from live execution order. Live path sorts by task path; `get_delta_channel_history()` sorts by `(task_id, idx)`; **task_id is a hash of the path, so the orderings disagree**. `get_state()` disagrees with `invoke()`, and re-invoking "reshuffles previously-committed data". The flagship 1.2.0 efficiency feature corrupting state on its target workload. Beta-labelled, which mitigates.
- **#8115**, 2026-06-17 — race in `PregelLoop.put_writes()`: non-atomic read-filter-assign-extend on a cross-thread list. **[M]** (reporter): "triggers reliably across 30 test iterations with 4 concurrent threads, losing pending writes in most trials." Writes "disappear silently from the checkpoint without error messages".
- **#8277**, 2026-07-03 — the v1.2.0 error handler re-raises anyway when the failing node runs in parallel: `BackgroundExecutor` teardown calls `task.result()` on all tasks without checking `SKIP_RERAISE_SET`. The single-task fast path runs inline and works. **The most dangerous wall here: it passes your single-node unit test and fails in your real parallel graph.**
- **#8517**, 2026-08-03 — `ToolNode` async execution ignores `RunnableConfig.max_concurrency`. **[M]** (reporter): with `max_concurrency: 1`, sync gives `max_active: 1`, async gives `2`.
- **#8240** (2026-06-30) — `FuturesDict.on_done` re-scans all completed futures per callback: O(tasks²), quadratic in fan-out width. **#7580** (2026-04-22) — `BinaryOperatorAggregate` silently drops regular values appearing after an `Overwrite`; that is the parallel-merge primitive. **#8209** — `NamedBarrierValue` (the fan-in barrier) has a type-annotation inconsistency and missing tests.

### The prebuilt multi-agent libraries cannot parallelize agents

- **langgraph-supervisor-py #222**, 2025-07-24, **open, no maintainer response in 12+ months**: handoff *tools* run concurrently but "the agents themselves are still invoked synchronously."
- **#230**, 2025-08-06, open, no response: expected "call each agent once, in parallel"; actual "no parallel call + undefined sequence of calls."
- **The library is being retired.** README: "We now recommend using the supervisor pattern directly via tools rather than this library for most use cases."
- **Double-texting is Platform-only.** `enqueue` (default) / `reject` / `interrupt` / `rollback`, then verbatim: "Double texting is a feature of LangSmith Deployment. It is not available in the LangGraph open source framework."

**Verdict.** The most developed parallelism model of the four AND the largest concentration of open 2026 bugs specifically in the parallel path. The sequential path is well-tested; the newest parallel features are where it breaks. If you fan out on it in 2026: avoid `DeltaChannel`, do not rely on node error handlers, pin versions, write your own tool concurrency limiter.

---

## 2. CrewAI

### What it genuinely solves

**[V]** Crew-level methods:

| Method | Mechanism |
|---|---|
| `kickoff_for_each()` | sequential per input |
| `kickoff_async()` | **wraps sync execution in `asyncio.to_thread`** |
| `kickoff_for_each_async()` | **thread-based** |
| `akickoff()` | **native async**, "true async/await throughout the entire execution chain" |
| `akickoff_for_each()` | native async per input |

**The most important practical fact: the `kickoff_for_each_async` that every 2024–25 tutorial teaches is thread-based. The `a`-prefixed family is the real async path.**

Task level: `async_execution=True` means "the crew will not wait for it to be completed to continue"; fan-in is the `context` attribute. Flows: "All satisfied `@start()` methods will execute (often in parallel)"; `and_()` is a real barrier, `or_()` fires on any.

### Walls

- **#6417**, 2026-07-01, **open** — async tasks receive an **empty context**. In `_execute_tasks`/`_aexecute_tasks` the context is `[last_sync_output] if last_sync_output else []`, but `last_sync_output` is `None` during normal execution. **The load-bearing defect: the advertised design's collection half is broken — parallel tasks run, but blind.**
- **#4783**, 2026-04-16, **closed as not planned** — hierarchical delegation degrades to sequential: "Manager agents only execute tasks using their own tools and never delegate to other agents, effectively making the hierarchical process behave like a sequential process," despite `allow_delegation=True`. Reporter supplied a PR. No maintainer comment explaining closure. Also not-planned: #5708 (`Process.consensual`), #5457 (typed-handoff model). **CrewAI is not investing in richer topologies.**
- **#6611**, 2026-07-22, open — async tools are not awaited natively under native-function-calling models: offloaded to a thread with `asyncio.run()` per call. The ReAct path awaits correctly. **Whether your async tools get concurrency depends on your model provider, and that is documented nowhere.**
- Thread-based collateral, fixed: #4822 (ContextVar state lost), #4137 (outputs lost mixing sync/async), #4072 (errored async task keeps thread alive). Not fixed: **#4168 token-tracking race, closed not-planned** — fan out and your token accounting is permanently racy. **#5802** (2026-05-14, open) — tool re-execution on retry has no idempotency guard: duplicate payments, emails, trades possible.
- **Documentation gap**, verified by reading the full pages: the Flows docs never state whether `@listen()` methods run concurrently, and the Crews-vs-Flows guide does not list parallelism or determinism as differentiators at all.

**Verdict.** Thread-based; documented fan-in currently broken; hierarchical has a credible open→not-planned report of degrading to sequential; async-tool concurrency depends on the provider. `akickoff()` is the real improvement but most published guidance predates it. Treat as best-effort throughput, **not a correctness-bearing primitive.**

---

## 3. Microsoft Agent Framework, AutoGen, AG2

### Lineage

**[V]** "AutoGen is now in maintenance mode. It will not receive new features or enhancements." New users are directed to MAF. AG2 1.0 is explicitly "*not* a drop-in upgrade from Classic"; the old API moved to `ag2-classic`. AG2 1.0 is a Hub/Network model with write-ahead logs, but **the repo does not state whether agents run in parallel** — its examples are `await`-sequential.

### What happened to AutoGen 0.4's actor model and gRPC distributed runtime

The cleanest vendor admission in this research. Migration guide (ms.date 2026-04-01, updated 2026-06-26), Key Differences item 4, verbatim:

> "**Runtime**: AutoGen offers embedded and experimental distributed runtimes. Agent Framework focuses on single-process composition today; distributed execution is planned."

**The actor/event-driven core and the gRPC distributed runtime did not survive.** Microsoft replaced a message-passing actor system with a typed dataflow graph and explicitly downgraded to single-process. The framework that pioneered the event-driven agent runtime is succeeded by one without one.

### What it genuinely solves

Two APIs with explicitly different parallelism models, unusually honest docs **[V]**:

| | Functional (`@workflow`) | Graph (`WorkflowBuilder`) |
|---|---|---|
| Control flow | native Python | edges and conditions |
| Best for | sequential pipelines, ad-hoc parallelism | fixed graphs, fan-out/fan-in |
| Parallelism | `asyncio.gather` | parallel edge groups, supersteps |
| Checkpointing | per-`@step` result caching | **superstep-boundary checkpoints** |

- **`ConcurrentBuilder` in three languages** (Python/C#/Go): "All agents process the input simultaneously and independently"; results "automatically collected", aggregator overridable.
- **A named fan-in barrier as a first-class primitive** — `AddFanInBarrierEdge(...)` in Go. Compare LangGraph, where the equivalent `NamedBarrierValue` is internal and carries an open missing-tests issue.
- **Progressive results out of a fan-out**: `intermediate_output_from` surfaces individual branch outputs as `'intermediate'` events; Go's `OutputEvent` carries the producing `ExecutorID`. **The best-specified answer to "stream each fan-out branch as it lands" of the four.**
- **Superstep checkpointing as an event**: `SuperStepCompletedEvent` with `CompletionInfo?.Checkpoint`; resume by `checkpoint_id`. The migration guide notes AutoGen's `Team` had no built-in checkpointing at all.
- **`as_tool()` no longer needs `parallel_tool_calls=False`** "as agents are stateless by default".
- **Functional escape hatch, documented as first-class**: a heading reading "Parallelism with `asyncio.gather` — no framework primitives needed". **But**: "The functional workflow API is *experimental* and subject to change or removal without notice", and it is Python-only. Replay semantics: on HITL resume "the workflow re-executes from the top", so un-`@step`ped parallel work re-runs on every resume.
- **Magentic is NOT parallel.** One agent per round, ledger-mediated. Rare vendor candor: "it is untested how well the Magentic orchestration will perform outside of the original Magentic-One design."

### Walls

- **#7555**, 2026-08-07, open — ".NET: opt-in asynchronous (dataflow) execution mode — per-edge firing without the superstep barrier": "When a fan-out has siblings of unequal latency, a downstream chain of the fast sibling waits for the slow sibling, even though it has no data dependency on it." Illustrative (not benchmarked): A→{B,C}, B→D; B ~10ms, C ~10,000ms, **D waits ~10,000ms**. The reporter's framing is the correct statement of the tradeoff: eager firing must be opt-in *because* determinism and checkpointing depend on the barrier.
- **#7386**, 2026-07-29, open — no way to serialize same-message function calls. Models "routinely emit **dependent** calls in one message — 'write the file, then hand it to X'". Documented failure: a read raced a still-uploading write, producing "NOT FOUND" despite the file eventually appearing. **Irony: MAF removed the need for `parallel_tool_calls=False` because agents are stateless — users now want it back, because tools are not stateless even when agents are.**
- **#7569**, 2026-08-07, open — AG-UI approval resume executes only the first of several approved calls; the rest are silently dropped. Companion **#7458**.
- **#7559**, 2026-08-07, open — no first-class async conversation runtime for send/stream/queue/interrupt. What LangGraph Platform ships as double-texting is an open feature request four months post-GA.
- **#7403**, 2026-07-29, open — `ClaudeAgent` reuses one SDK client across distinct sessions, leaking conversation state.

**Verdict.** The best-specified parallelism primitives of the four, and its central limitation is filed against it as of yesterday. Cleanest for single-process fan-out; strictly less than AutoGen 0.4 for multi-node, by vendor admission.

---

## 4. OpenAI Agents SDK

### It declines to solve parallelism, deliberately

**[V]** Among code-based strategies: "Running multiple agents in parallel using tools like `asyncio.gather` for tasks without interdependencies." No `Parallel` primitive, no barrier, no reducer, no superstep. Code-based orchestration is recommended when you want outcomes "deterministic and predictable". The canonical example is fan-out, LLM-as-reducer, one trace, ~40 lines, no framework.

**Its one real contribution: unified tracing.** "The current trace is tracked via a Python `contextvar`. This means that it works with concurrency automatically." Correct choice — `asyncio.gather` copies context per task, so branches nest under the right parent with zero plumbing. Caveat: `flush_traces()` blocks until buffered spans export, so call it after `trace()` closes.

### Why handoffs are sequential by nature — the precise mechanism

1. A handoff **is** a tool call.
2. Its effect is to **replace the active agent** for the rest of the turn.
3. "Active agent" is **single-valued**.

So two simultaneous handoffs are not slow — they are **incoherent**; there is no second slot. **This is the most frequently muddled point in the space.** Every handoff-based architecture — OpenAI handoffs, langgraph-swarm, langgraph-supervisor, AG2 Classic GroupChat, MAF handoff orchestration, Magentic — is sequential **by construction, not by implementation quality**. Parallelism lives in agents-as-tools and nowhere else. It is definitional, not a bug anyone can fix, and it explains langgraph-supervisor #222 exactly.

### Walls — all in shared mutable state, all closed fast

- **#3820**, 2026-07-13, **closed** (PR #3821) — `OpenAIConversationsSession` splits history during concurrent lazy init: "both can observe `_session_id is None` and create separate OpenAI conversations." **[M]** repro: 2 conversation creations instead of 1, writes spread across conversations, only the last-assigned ID retained. **Consequence: `asyncio.gather` over N runs sharing one Session silently fragments history.**
- **#3515**, 2026-05-28, closed — `RuntimeError: dictionary changed size during iteration` in `_approvals`: the two fork paths **share the dict by reference**. Archetypal seam — HITL approval designed for one tool at a time, parallel tool calls designed independently, a shared dict in between.
- **#3404** — hook for eager tool dispatch (overlap tool execution with model streaming): requested, **closed** 2026-08-05. Same class of latency win MAF #7555 asks for at graph level.
- **Documentation gap**: the Sessions page lists ten implementations and **says nothing about concurrency safety** — no thread-safety guarantees, no warning about sharing across parallel runs. Given #3820 that omission is material.
- **Agent Builder killed** — announced 2026-06-03, shutdown 2026-11-30. No parallel/fan-out node was ever documented. **OpenAI consolidated on code-first orchestration and withdrew its visual parallel-workflow surface ~8 months after shipping it.**

**Verdict.** Provides no state-merge discipline at all — every hazard is yours. In exchange: nothing to fight, fast fix turnaround, no framework opinion to unlearn. Its defects are exactly where this design predicts.

---

## 5. The two canonical positions — both June 2025, no 2026 replacement

**Pro, and it is measured [M-V].** Anthropic, "How we built our multi-agent research system", 2025-06-13: a lead-plus-subagents system "outperformed single-agent Claude Opus 4 by 90.2%"; "token usage by itself explains 80% of the variance"; "multi-agent systems use about 15× more tokens"; parallelization "cut research time by up to 90% for complex queries". **Their own stated limit:** unsuitable where agents must share context or have many interdependencies, "such as most coding tasks."

**Anti, argued not measured [P].** Walden Yan, Cognition, 2025-06-12: "Actions carry implicit decisions, and conflicting decisions carry bad results." The Flappy Bird failure: two subagents produce a Super Mario background and a mismatched bird, and the joining agent inherits "these two miscommunications."

**They disagree less than is believed.** Anthropic's win is on read-heavy, low-dependency search; Anthropic's own exclusion — shared context plus high inter-agent dependency, "such as most coding tasks" — **is exactly Cognition's domain.** They agree on the boundary and each describes their own side.

**The real disagreement is whether the boundary is discoverable in advance.** Anthropic implies yes (route by query type: 1 / 2-4 / 3-5 agents); Cognition implies no, and that failure is silent. **Neither published a decision procedure, and the 15× token multiplier means guessing wrong is expensive. Nobody has advanced this in 14 months.**

## 6. The only 2026 quantitative paper — do not cite unreplicated

arXiv **2603.22651**, "Benchmarking Multi-Agent LLM Architectures for Financial Document Processing", submitted 2026-03-24. 10,000 SEC filings, 4 architectures. Headline: "The parallel architecture achieves 1.84× latency reduction over sequential (mean across models) with a mean F1 improvement of +0.014." Parallel's token efficiency is worst at 2.43%, "due to overlapping context windows across branches that result in redundant input processing" — **that mechanism is real and matches Anthropic's 15× multiplier: redundant prefix context is the dominant cost of fan-out.**

**Provenance concerns — label UNVERIFIED:** a March 2026 paper benchmarking a **2024-vintage model lineup** (GPT-4o, Claude 3.5 Sonnet, Gemini 1.5 Pro, Llama3 70B, Mixtral 8x22B) with **zero 2025-26 frontier models**; rendering artifacts in the extracted text consistent with machine generation; no stated affiliation; no code or data release; not peer-reviewed.

**As of 2026-08-08 there is no trustworthy public benchmark of parallel versus sequential multi-agent orchestration.**

## 7. Consensus claims with no evidence — flag these

1. "Use Flows for deterministic parallelism in CrewAI." CrewAI's own guide never lists parallelism or determinism as differentiators.
2. "Supervisor architectures cost 3-5× and add 5-15× latency." Traced only to SEO farms.
3. "`kickoff_for_each_async` gives you parallel crews." It is thread-based.
4. "LangGraph's `Send` API solves map-reduce." It solves fan-out *width*; fan-in still needs a correct reducer, and `defer=True` has an open design critique.
5. "Magentic gives you parallel agents." No — one agent per round.
6. "MAF inherited AutoGen's distributed runtime." Explicitly false per Microsoft's own migration guide.
7. "17.2× error amplification from independent multi-agent systems." Orphan statistic, untraceable. Do not repeat.
8. "Handoffs can be parallelized with better implementation." Structurally impossible.

## 8. Three findings that survive scrutiny

**1. BSP/superstep is dominant, and its cost is now contested from inside two independent user bases.** LangGraph #6005 (2025-08) and MAF #7555 (2026-08) are the same architectural complaint 11 months apart. Both frameworks' current answer is "drop to `asyncio.gather` and give up superstep checkpointing" — LangGraph informally, MAF formally via an experimental Python-only API. **Nobody has shipped eager per-edge firing that preserves deterministic replay.**

**2. Single-writer assumptions in state, memory, session and checkpoint layers are the top source of real parallelism bugs, independently in every framework.** LangGraph #8115, #8382, #7580; CrewAI #4168, #6417; OpenAI #3820, #3515; MAF #7569, #7403. **Nine issues, four frameworks, one root cause.** If you fan out, audit every shared mutable structure your branches touch.

**3. Handoff-based multi-agent is sequential by definition; only agents-as-tools parallelizes.** If a diagram shows a supervisor fanning out to workers and it was built on a handoff library, it is running sequentially right now.
