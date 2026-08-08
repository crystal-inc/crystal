# Parallel agents: orchestration, isolation, convergence

Research note, 2026-08-08. Scope: making the same agentic work finish faster by running agents concurrently, without them corrupting each other.

## How to read this

Every significant claim below carries an evidence label:

| Label | Meaning |
|---|---|
| **[M]** | Measured result with numbers, from a source that ran the experiment |
| **[M-V]** | Measured, but by the vendor of the thing measured, usually on a private eval — not independently reproducible |
| **[P]** | Practitioner advice, widely repeated, no measurement behind it |
| **[V]** | Vendor claim / marketing |
| **[S]** | Secondary aggregation; primary source not reached |

Two standing warnings about this literature:

1. **A pseudo-research layer now surrounds this topic.** Numerous 2026 sites publish undated, unbylined "research" posts that blend real arXiv citations with invented numbers. Worked example: `zylos.ai` presents "1.8x–3.7x wall-clock speedups and up to 6x cost reductions" as a general finding about multi-agent parallelism. Those are in fact [LLMCompiler](https://arxiv.org/abs/2312.04511)'s abstract figures (up to 3.7x latency, 6.7x cost, ~9% accuracy vs ReAct; Kim et al., ICML 2024) for parallelizing **tool calls inside one agent** — a mechanism that *reduces* LLM round trips and therefore cost, the opposite of subagent fan-out, which multiplies context. The same page's "36–50% wall-clock reduction in common content and research workflows" is attributed only to "a study of production multi-agent pipelines" with no author, org, or method. Do not propagate these.
2. **Anthropic's own noise study invalidates a large share of published accuracy comparisons.** "Quantifying infrastructure noise in agentic coding evals" (Anthropic Engineering, 2026-02-05) found Terminal-Bench 2.0 spreads of **6 percentage points (p<0.01)** between best- and least-resourced setups, and **1.54 points** on SWE-bench from RAM allocation alone. Their recommendation: *"leaderboard differences below 3 percentage points deserve skepticism until the eval configuration is documented and matched."* **[M-V]** Apply this when reading every single-vs-multi-agent table in this document.

---

## 1. Orchestration patterns that are actually in use

### 1.1 The industry's converged vocabulary

Five patterns are now standard, and two independent vendors describe the same five. Microsoft's [AI Agent Orchestration Patterns](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/ai-agent-design-patterns) (Azure Architecture Center, `ms.date` 2026-02-12, updated 2026-05-12) and [Microsoft Agent Framework](https://learn.microsoft.com/en-us/agent-framework/workflows/orchestrations/) 1.0 both enumerate: **sequential**, **concurrent**, **group chat**, **handoff**, **magentic**. All five reached "stable in both SDKs" in Agent Framework 1.0. Magentic derives from AutoGen's Magentic-One. **[V]** for the framing; **[V]** but mechanically verifiable for the semantics.

Microsoft's page is unusually self-limiting for vendor documentation and worth quoting directly:

> "Adds coordination overhead, latency, and failure modes."
> "Decision-making and flow-control overhead often exceed the benefits of breaking the task into multiple agents."
> "Often the right default for enterprise use cases" — of *single agent with tools*, not multi-agent.
> "They often result in classical distributed systems problems such as node failures, network partitions, message loss, and cascading errors."
> "Validate agent output before you pass it to the next agent. Low-confidence, malformed, or off-topic responses can cascade through a pipeline."
> "Agent outputs are nondeterministic, so use scoring rubrics or language-model-as-judge evaluations rather than exact-match assertions."

### 1.2 Pattern-by-pattern: what it is for, and how it fails

**Fan-out / fan-in (concurrent orchestration).** Orchestrator decomposes into independent subtasks, dispatches simultaneously, collects and merges. Good for: genuinely independent subtasks with no data dependencies; exploring a larger search space; multiple independent perspectives on one input.

*Failure mode, measured:* two distinct ones. First, **duplicated work when the fan-out target is a single shared defect surface** — Anthropic's C-compiler run hit this exactly (§4.3). Second, **cost superlinearity from cold prefix caches**: each branch is a fresh agent that re-reads its baseline on every turn, so fan-out measured at **2.6x–5.9x** the tokens of sequential and was **never faster** on short-critical-path tasks (§6.2).

**Orchestrator-worker (hierarchical).** A lead agent plans, spawns workers, synthesizes. This is Anthropic's Research architecture: *"lead agent spins up 3-5 subagents in parallel"*, each subagent using *"3+ tools in parallel."* **[M-V]** Good for: breadth-first research where subtasks are read-only and independent.

*Failure mode:* the orchestrator becomes a communication and integration bottleneck as subtask count grows — measured directly in DeLM (arXiv:2606.10662, 2026-06-09), where routing parallel threads through a main agent **improved Avg.@1 but degraded Pass@2 and Pass@4**, i.e. it raised consistency by destroying exploration diversity. **[M]** Also: the orchestrator can re-open a constraint a worker had already established (§3.3).

**Pipeline (sequential orchestration).** Chained specialists, each consuming the previous output. Microsoft's stated indication is blunt and correct: use it for *"workflow stages that can't be parallelized."*

*Failure mode:* error propagation, and it is the **most fragile** topology under fault injection. MAS-FIRE (arXiv:2602.19843, 2026-02-23) measured that *"iterative, closed-loop designs neutraliz[e] over 40% of faults that cause catastrophic collapse in linear workflows"*, with linear pipelines extremely vulnerable and iterative architectures **79–91% resilient**. **[M]** The same paper found *"stronger foundation models do not uniformly improve robustness"* — topology, not model quality, determined fault tolerance, with a capability paradox where GPT-5's strict instruction-following scored **6.3% robustness vs DeepSeek-V3's 70.6%** under a "Blind Trust" fault.

**DAG scheduling.** The generalization of fan-out: a planner emits a dependency graph of calls, an executor topologically sorts and dispatches each node as its dependencies clear. Canonical implementation is [LLMCompiler](https://arxiv.org/abs/2312.04511) (Kim, Moon, Tabrizi, Lee, Mahoney, Keutzer, Gholami; arXiv 2312.04511, ICML 2024): **up to 3.7x latency speedup, up to 6.7x cost saving, up to ~9% accuracy improvement vs ReAct.** **[M]** Note the cost saving comes from *fewer LLM calls*, which is why this pattern's economics are the inverse of subagent fan-out.

DynTaskMAS (Yu, Ding, Sato; arXiv:2503.07675, submitted 2025-03-10, v2 2025-12-02) reports **21–33% execution-time reduction**, resource utilization **65% → 88%**, and *"near-linear throughput scaling up to 16 concurrent agents (3.47X improvement for 4X agents)."* **[M]**, but the abstract names neither baselines nor models, and the only quoted datapoint (3.47x at 4x agents = 87% parallel efficiency) does not itself demonstrate the "up to 16" claim. Treat as weakly reported.

**Blackboard / shared-memory.** A central agent posts requests to a shared board; subordinate agents volunteer based on their own capability assessment. The point is that no coordinator needs to know each agent's expertise. Best evidence: Salemi, Parmar, Goyal, Song, Yoon, Zamani, Pfister, Palangi, ["LLM-Based Multi-Agent Blackboard System for Information Discovery in Data Science"](https://arxiv.org/abs/2510.01285) (arXiv 2510.01285, submitted 2025-09-30, revised 2026-01-31), reporting **13–57% relative improvement in end-to-end success rate** and **up to 9% relative gain in data-discovery F1** over the strongest baseline, on KramaBench, modified DSBench, and DA-Code. **[M]**

*Failure mode:* the board is shared mutable state, so it inherits every hazard in §2 unless writes are disciplined.

**Shared verified state (the 2026 refinement of blackboard).** DeLM — Mao & Mirhosseini (Stanford), ["Decentralized Multi-Agent Systems with Shared Context"](https://arxiv.org/html/2606.10662v1), arXiv:2606.10662, 2026-06-09 — is the most important 2026 architecture result for our purposes, because it wins on accuracy *and* cost, which almost nothing else does. Agents *"asynchronously claim subtasks, read accumulated progress, perform local reasoning, and write back compact verified updates."*

- SWE-bench Verified (Gemini 3 Flash): **65.7% Avg.@1, 72.9% Pass@2, 77.4% Pass@4** at **$0.12/task, roughly 50% lower than baselines**, and **+9.3 points Avg.@1** over the strongest baseline. **[M]**
- LongBench-v2 multi-doc QA: up to **+5.7 points**. OOLONG: DeLM+RLM **64.0% at $0.40/task** vs RLM alone **56.0% at $0.43/task**.
- Three named mechanisms: *"Failed hypotheses become reusable state rather than private dead ends"*; *"Admitted constraints remain binding shared state"*; compact patch summaries carry discoveries.

The paper also narrates the failure it is designed to prevent: in a Django task, *"a sub-agent discovered an unsafe multi-valued relation case, but the constraint was reopened by the main agent before being preserved as binding state, causing the run to fail."*

**Judge panels / best-of-N selection.** Covered in §3.

**Work-stealing queues.** Flag this one: **"work-stealing over LLM agents" is borrowed vocabulary, not an evidenced pattern.** No published measured results exist for work-stealing across LLM agents specifically. What exists is at the inference-serving layer — Agent.xpu (arXiv:2506.24045), Cortex (arXiv:2510.14126, *"a single shared pool of generic LLM engines is a poor fit for agentic workflows whose call graphs contain heterogeneous stages"*), Throughput-Optimal Scheduling for LLM Inference and AI Agents (arXiv:2504.07347), Pythia (arXiv:2604.25899) — plus DynTaskMAS's Agent Pool Manager. The classical literature (Springer, "Load Balancing Prioritized Tasks via Work-Stealing"; arXiv:2401.04494) is about CPU tasks. If you adopt work-stealing you are extrapolating, not following evidence.

### 1.3 The pattern nobody markets: intra-agent parallelism

The strongest 2026 latency result does **not** use multiple agents. Lin, Liew, Savarese, Li (Salesforce), ["W&D: Scaling Parallel Tool Calling for Efficient Deep Research Agents"](https://arxiv.org/abs/2602.07359), arXiv:2602.07359, 2026-02-07: **62.2% accuracy with GPT-5-Medium on BrowseComp, beating GPT-5-High's reported 54.9%** — achieved by widening *parallel tool calls within a single reasoning step* rather than by *"complex multi-agent orchestration."* **[M]**

The mechanism sentence is the one to internalize: *"scaling width significantly improves performance on deep research benchmarks while reducing the number of turns required to obtain correct answers."* Width bought fewer turns. Since turns are the sequential critical path and prompt caching makes additional turns within one context cheap while making new branches expensive (§6.4), this is the pattern with the best cost-latency profile in the 2026 literature.

Complementary, at the serving layer: PASTE — Sui, Zhao, Ma, He, Wang, Li, Xu, Chen, Yang, ["Parallelizing Tool Execution and LLM Generation for Low-Latency Agent Serving"](https://arxiv.org/abs/2603.18897), arXiv:2603.18897, 2026-03-19 (rev 2026-06-16) — speculatively executes predicted tools while the model keeps generating, *"maintain[ing] isolation of speculative results until confirmed."* **Reduces average task completion time by 43.5%; lowers observed tool latency by 1.8x.** **[M]** Note that its correctness mechanism is optimistic concurrency with rollback — the same discipline as §2.

---

## 2. Isolation

**Source-quality warning specific to this section.** A large share of top results for "git worktrees for AI agents" are near-identical listicles on domains that exist to rank, which repeat each other and invent statistics. Excluded from evidence here: `augmentcode.com/guides`, `nimbalyst.com`, `zylos.ai`, `termdock.com`, `devtoollab.com`, `agentsroom.dev`, `parallelcode.app`, `aidenapp.org`, `getmedley.ai`, `agentmarketcap.ai`. What follows relies on vendor documentation, arXiv papers, GitHub issues, git's own manual, and named-author practitioner posts.

### 2.1 Our accident, reproduced and documented

**Yes — the exact failure we hit is documented, with numbers, in more than one place.**

**The closest match** is Jon Roosevelt, ["Git Worktrees Ate My Edits — Why We Switched to Dedicated Machines for Agent Isolation"](https://jonroosevelt.com/blog/git-worktrees-broke-dedicated-machines-fixed-it/), 2026-03-27. **[M]/[P]**

> "Every `git` command that mutates refs or the index acquires `.git/index.lock`. Two concurrent writers race for that lock — the loser gets `fatal: Unable to create '.git/index.lock': File exists`."

His concrete loss is our second failure verbatim: an agent that should have been confined to its worktree ran cleanup against the **main checkout** — `git checkout -- .` — and *"staged changes disappeared silently… The orchestrator's staged changes were wiped without warning or recovery option."* He is explicit that the root cause was **not** node_modules, `.env`, ports, caches, hooks or submodules, but *"concurrent access to a shared index file and object store"* where *"the last write silently overwrote others."*

**The measured version** is `anthropics/claude-code` issue [#55724](https://github.com/anthropics/claude-code/issues/55724), "Agent isolation: worktree — parallel agents lose work due to git lock contention + auto-cleanup", 2026-05-03. **[M]**

> "When dispatching multiple agents with `isolation: "worktree"` in a single message, the agents' git worktrees share the parent repository's `.git/` directory. Concurrent git operations (`git add`, `git commit`) across worktrees create transient lock contention on shared resources (ref updates, object packing). When an agent's `git commit` fails due to a lock, the agent typically exits without committed changes. The worktree auto-cleanup then removes the worktree — permanently destroying the agent's work."

- **13 parallel agents: 5 committed, 8 failed on lock contention.**
- *"At 5 agents it's intermittent; at 10+ it's near-certain that some will fail."*
- Error: `Unable to create '.git/index.lock': File exists`
- *"Work is permanently lost — requires full re-dispatch."*
- Closed as duplicate; no linked duplicate or maintainer response visible.

A **distinct** bug bites at the other end of the lifecycle: issue [#47266](https://github.com/anthropics/claude-code/issues/47266), 2026-04-13. **[M]** Concurrent `git worktree add` collide on shared `.git/config`: **3 agents tested, typically 1 succeeds and 2 fail** with `error: could not lock config file .git/config: File exists`. Closed as not planned. So the shared-state hazard fires both when creating isolation and when committing through it.

**The class is also formally reproduced in shipped software.** S. Khan, ["Verified Detection and Prevention of Concurrency Anomalies in Multi-Agent Large Language Model Systems"](https://arxiv.org/abs/2606.17182), arXiv:2606.17182, June 2026 **[M]** formalizes four anomalies in TLA+ — stale-generation, phantom-tool, causal-cascade, tool-effect reordering — described as *"structural analogues of classical isolation anomalies"*, and **reproduces a silent lost update in ByteDance's `deer-flow`**, formalizing the fix as a verified L0 → L1 refinement. Prevention rates for anomalies A2/A3/A6: **1000/1000 occurrences unprotected → 0/1000 protected.** Live validation of tool-effect reordering in LangGraph's `ToolNode` across three model families, prevented in all 120 retracted sessions. Single-author preprint, not peer-reviewed, but it is the strongest evidence that this is a named reproducible defect class rather than folklore.

### 2.2 Naming the class

There is no single settled name. Four framings are in use; the database one is correct and is what 2026 papers have converged on.

1. **Lost update (P4)** and **write skew (A5B)** — the classical ANSI/Berenson isolation anomalies. This is the right name for `git add -A` sweeping a sibling's staged file: both agents read a working-tree state, both write, one write silently subsumes the other's intent.
2. **Shared mutable state without concurrency control** — the generic name (Roosevelt's framing).
3. **TOCTOU** — applies to the check-then-act shape of `git status` → `git add -A` → `git commit`. Seen in agent tooling as e.g. `asheshgoplani/agent-deck` issue #222, "TOCTOU Race Condition in Worktree Path Validation".
4. **The git index as a global critical section** — mechanically the most accurate: `.git/index` is one file per worktree; `.git/config`, `refs/`, hooks and the object store are one per *repository*; and git's concurrency control is *advisory `O_EXCL` lockfiles*, not transactions.

For the agent-specific case, S-Bus (Sajjad Khan, [arXiv:2605.17076](https://arxiv.org/abs/2605.17076), 2026-05-16, rev. 05-22) proposes **"Structural Race Conditions"**: *"Concurrent LLM agents sharing mutable natural-language state produce Structural Race Conditions: write–write and cross-shard stale-read conflicts that silently corrupt agent output."*

### 2.3 What git's locking does and does not protect

From [`git-worktree(1)`](https://git-scm.com/docs/git-worktree) plus the failure reports above. Per-worktree: `HEAD`, `index`, `logs/HEAD`, pseudo-refs directly under `$GIT_DIR`, `refs/bisect/`, `refs/worktree/`, `refs/rewritten/`. **Shared: all other `refs/`, the object database, the config file, and hooks.**

**Protects:** file integrity of the index (`index.lock`), atomicity of individual ref updates (`refs/heads/<name>.lock`), config writes (`config.lock`); the object store is content-addressed and effectively append-only; reflogs let you recover a commit a `git reset` moved a branch away from; git refuses the same branch checked out in two worktrees; `git worktree lock` prevents pruning a live worktree.

**Does not protect, and this is the whole problem:**

- **No transactions across index + working tree + refs.** There is no isolation level. Nothing serializes "read the tree, decide what to stage, stage it, commit it."
- **`git add -A` has no notion of authorship.** In a shared worktree it stages everything it can see, including a sibling's in-progress files. Git is behaving exactly as specified. This is a **lost update by construction — deterministic, not intermittent.** No amount of retry logic helps.
- **`git reset --hard` and `git checkout -- .` destroy uncommitted work with no lock, no confirmation, no recovery.** Reflog recovers only *committed* objects. Staged-but-uncommitted content is in principle salvageable from dangling blobs (`git fsck --lost-found`, because `git add` writes the blob); unstaged edits are gone.
- **The lock is fail-fast, not blocking-with-queue.** Git errors rather than waiting. Under N-way concurrency, contention becomes *lost agent work* unless the caller retries — which is why #55724 is so destructive: lock error → agent exits → cleanup deletes the worktree.
- **Lock granularity is per-repository for config and refs**, hence #47266.
- **Reflog does not survive `git gc` past `gc.reflogExpireUnreachable`** (default 30 days), and a `git gc` in one worktree operates on the shared object store of all of them.

Also worth quoting, because the entire "worktrees are the standard isolation primitive" literature omits it — git's own BUGS section:

> "Multiple checkout in general is still experimental, and the support for submodules is incomplete. **It is NOT recommended to make multiple checkouts of a superproject.**"

That matters for any monorepo with submodules. The concrete manifestation is `anthropics/claude-code` issue [#42732](https://github.com/anthropics/claude-code/issues/42732) (2026-04-02): worktree isolation creates worktrees inside `.git/modules/` for submodule repos, landing them *outside* the project's permission scope so agents are prompted for write permission anyway. Closed as duplicate. The workaround offered in the thread is itself the anti-pattern: *"Don't use `isolation: "worktree"` for submodule repos. Agents can work directly on the main branch with `--no-verify` for parallel execution."* Note also that Claude Code refuses worktree creation when `.claude`, `.claude/worktrees`, or the worktree path is a symlink — which collides with the tracked-symlink pattern some monorepos use to mount submodules at conventional paths.

### 2.4 Worktrees: now vendor-enforced, and still not sufficient

The biggest change versus 2025 is that worktree-per-agent became shipped product behavior with **harness-level enforcement**, not just advice.

[Claude Code worktrees documentation](https://code.claude.com/docs/en/worktrees) **[V]**, undated page with internal version references spanning v2.1.198–v2.1.212 (so H1 2026): `claude --worktree <name>`, default `.claude/worktrees/<name>/`, branch `worktree-<name>`; subagent frontmatter `isolation: worktree`; a `.worktreeinclude` file (gitignore syntax) that copies gitignored files such as `.env` into each new worktree, where *"only files that match a pattern and are also gitignored are copied, so tracked files are never duplicated."*

The enforcement is the part that answers §2.1 directly. Verbatim:

> "Claude Code applies three checks:
> - **File edits**: Claude Code blocks an `Edit`, `Write`, or `NotebookEdit` that targets a path in the main checkout.
> - **Command working directory**: Claude Code blocks a Bash, PowerShell, or Monitor command whose working directory resolves to the main checkout, or whose working directory it can't verify stays outside it.
> - **Git redirects**: Claude Code blocks a Bash or Monitor command that redirects git into the main checkout, whether through `git -C`, `--git-dir`, a `GIT_DIR` or `GIT_WORK_TREE` variable, or a `cd` into the main checkout before running git."

And the stated reason, which is Roosevelt's incident: *"From such a directory, an ordinary git command such as `git reset --hard` would act on the main checkout instead of the worktree."*

What worktrees still share, per the same doc: *"A worktree gets its own files and branch, but it shares the repository's `.git` directory, project-scope plugins, and saved permission approvals with the main checkout."* The [sandboxing doc](https://code.claude.com/docs/en/sandboxing) adds the deliberate narrowing: writes to the shared `.git` are allowed so `git commit` works, but *"writes to `hooks/` and `config` inside that directory remain denied"* — a targeted mitigation for config.lock races and hook hijacking.

[Cursor's worktrees docs](https://cursor.com/docs/configuration/worktrees) **[V]** (Cursor 3.5+) add `.cursor/worktrees.json` setup hooks, a default cap of **25 worktrees per machine** (`cursor.worktreeMaxCount`) and a cleanup daemon — itself evidence that unbounded worktrees are a real operational problem. Note their explicit anti-advice against the most common practitioner shortcut: *"We do not recommend symlinking dependencies into the worktree. This can cause issues in the main worktree."*

### 2.5 The dissent: worktrees measurably underperform optimistic versioning

This is the most important disagreement in this section, and it cuts against the practitioner consensus.

**STORM** — Liu, Chen, Xu, Jiang, Dong, ["Multi-agent Collaboration with State Management"](https://arxiv.org/abs/2605.20563), arXiv:2605.20563, 2026-05-19. **[M]** Mechanism is textbook OCC with per-file versions: *"Each file maintains a monotonically increasing version counter (vf, starting at 1). Every `file_editor` read returns the content together with vf; every write must declare the expected version."* On rejection the agent receives the current content, a unified diff of what changed since its last read, and a list of stale dependencies with version deltas.

Their critique of worktree isolation, verbatim:

> "Isolation prevents interference during editing but pushes all conflict resolution to the merge step, after agents have already committed to potentially incompatible designs."
> "Textual merge conflicts are easy to spot; semantic conflicts, where both sides compile individually but break when combined, are harder, and current tooling cannot resolve them automatically."
> "for a fixed-size task, splitting work among more agents means each agent's sub-task becomes smaller, but the file coupling between sub-tasks increases… Under worktree isolation, this coupling manifests as merge conflicts that grow combinatorially with the number of branches."

Measured, with the baseline configured as *"4 engineers in isolated worktrees, merged after completion"*:

| Benchmark | Config | Score_w ↑ | Score ↑ | Cost_eff ↓ |
|---|---|---|---|---|
| Commit0-Lite (Sonnet) | Single-Agent | 20.7 | **66.4** | **3.2** |
| | GitWorktree | 24.6 | **63.8** | 8.6 |
| | STORM | **46.2** | **82.5** | 6.3 |
| PaperBench (Sonnet) | Single-Agent | 68.7 | — | 12.5 |
| | GitWorktree | 72.7 | — | 17.2 |
| | STORM | 74.1 | — | 12.6 |

**On Commit0-Lite, the worktree multi-agent configuration scored *worse* than a single agent on macro score (63.8 vs 66.4) at 2.7× the cost.** Write-acceptance rates: GitWorktree 3.81 reviewed write attempts per run at 91.8% acceptance; STORM 6.00 at 81.2%, and 10.25 at 67.1% for k=8 — which the authors read as *"a stricter consistency filter rather than weaker engineering."*

Caveat: STORM's authors built STORM and configured the worktree baseline. But the mechanism argument stands on its own — worktrees measure *"did the agents avoid stepping on each other"*, while STORM measures *"did the combined output work."*

**CoAgent** — Lyu, Zhang, Wu, Wei, Chen (SJTU IPADS), [arXiv:2606.15376](https://arxiv.org/abs/2606.15376), 2026-06-13 **[M]** independently classifies the worktree pattern as a weak isolation level: *"fork-and-merge offers only weak isolation akin to read committed in databases, so it cannot prevent anomalies."* It also rejects naive file-ownership as often infeasible: *"static write partitioning requires the write set to be known in advance which is often impossible for agents whose plans emerge during execution."*

Their MTPO protocol *"fixes a serialization order at launch, serves each read the order-filtered value, and applies writes speculatively in place"*, with conflicts triggering re-planning and *"saga-style inverse"* undo. A distinctive twist no database can do: *"The LLM inside each agent can judge whether a conflicting write invalidates its plan, and can repair exactly the operations that depended on it."*

**Note the honest ceiling: CoAgent achieves 1.4× speedup within 5% of serial correctness at near-serial token cost**, while classical *"2PL and OCC surrender nearly all concurrency gains."* On a bash-tool benchmark growing a 25-tool library online: pass rate **45/71 → 63/71 at 0.80× the time and 0.86× the cost.** 1.4× is what a group that built the mechanism to maximize contended concurrency actually got.

### 2.6 The best-evidenced discipline: enforced ownership + immutability

**Glite ARF** (already cited in §1 for its cost data) is the strongest measured discipline in this report. Philippov, Katunin, Andreev, Ostanin, Nikolaev, [arXiv:2606.27416](https://arxiv.org/abs/2606.27416), 2026-06-25. **[M]** Three mechanisms:

1. **Enforced file-ownership partitioning.** Each task lives in `tasks/tNNNN_slug/` on branch `task/<task_id>` and *"may modify only that folder plus a small allow-list of shared configuration files."* The part that makes it work is a pre-merge verifier, **PM-E003**, which *"rejects any commit that touches anything else, so one task can never corrupt another's data."* This is the direct structural answer to `git add -A`: the agent may run it; the commit is **rejected at the gate** if its file set crosses the ownership boundary. Behavioural discipline is not trusted.
2. **Immutability of completed work plus a corrections overlay.** Completed task folders are immutable; verifiers block modification of merged task files; *"downstream tasks fix mistakes via correction files in their own folders, applied at read time by aggregators."* Lost updates on completed work are eliminated by construction, at the cost of a read-time overlay resolution.
3. **Aggregators-only cross-task reads** — *"must read through `arf/scripts/aggregators/`, never by walking task folders directly."*

Results: **up to 12 concurrent agents on a single 48 GB Mac; zero merge conflicts reaching main across 305 merges over three campaigns**; framework machinery is *"about a quarter of all commands but only ~1% of wall-clock time."* Structured provenance additionally caught target-variable leakage in four feature sets. Human hypothesis selection was kept in the loop deliberately, *"addressing the recognition that current models cannot reliably manage multi-week research direction selection."*

**Important reconciliation, and do not blur it:** Glite ARF ran 12 agents on shared-`.git` worktrees reporting zero merge conflicts, while #55724 reports 8/13 agents failing on `index.lock` at similar concurrency. Both are measured. File-ownership partitioning makes *content* conflicts impossible while saying nothing about *lockfile* contention; Glite ARF's agents presumably commit at staggered times rather than in a synchronized burst. **"Zero merge conflicts" is not "zero git lock failures."**

### 2.7 Single-writer discipline and append-only coordination

**Single-writer.** Cognition's post-reversal principle (§4.1) is the headline endorsement: *"writes stay single-threaded and the additional agents contribute intelligence rather than actions."* FroelingDev, ["Multi-agent programming needs better git"](https://www.froeling.dev/blog/multi-agent-programming-needs-better-git), 2026-03-04 **[P]** gives the operational form: *"Plan → split work → run sub-agents in parallel → validate each output → integrate sequentially"*; *"generation is parallel, but validation and integration are not."*

**Patch-based handoff** (agents emit diffs, orchestrator applies) is the mechanism behind single-writer discipline and is what Devin's coordinator and Codex cloud's review-the-diff flow effectively do. **I found no measurement isolating patch-handoff's effect. Flag as consensus-shaped advice without direct evidence.**

**Append-only shared state** has the longest production track record I found, and the mechanism is exactly right. John Click, ["How I Run 7 Concurrent AI Agents on One Branch Without Worktrees"](https://johnclick.ai/blog/file-locking-concurrent-agents-without-worktrees/), 2026-04-22 **[M, self-reported]**: Python `fcntl.flock()` exclusive write access, signal-based timeouts, tiered write guards, read guards on credentials, centralized hook executor validating every action.

> "Append mode: agents add records to a coordination file; they don't rewrite the whole thing. This keeps the locked window tiny (milliseconds, not seconds)."

Reported: *"Zero file corruption across ~5 months of production use on a 150+ ADR monorepo"*; the fail-fast timeout *"has NEVER been hit in production."* His argument against worktrees is that they defeat the coordination he wants: *"Each agent sees its own tree; changes invisible to others until merge."*

Caveat: self-reported, single team, and the post reportedly never mentions `index.lock` / `git add -A` / reset problems, which is odd for 7 agents on one branch and suggests his agents are not each running git. Read as "one team's disciplined single-branch setup works for them," not a refutation of §2.1.

**The general principle these converge on:** a shared markdown plan file that agents *rewrite* is a lost-update generator (read-modify-write). The same file as an *append-only log* is not, because appends commute. Glite ARF's corrections overlay, Click's append mode, and Anthropic's one-directional *"subagent output to a filesystem to minimize the 'game of telephone'"* are three independent arrivals at the same answer.

### 2.8 CRDTs: measured, and the measurement is a caution

**CodeCRDT** — Sergey Pugachev, ["Observation-Driven Coordination for Multi-Agent LLM Code Generation"](https://arxiv.org/abs/2510.18893), arXiv:2510.18893, 2025-10-18. **[M]** (Note: the newest CRDT-for-agent-code work I could find is 2025, not 2026.) Agents coordinate by monitoring shared state with deterministic convergence rather than message passing. **600 trials, 6 tasks, 50 runs per mode:**

- **Convergence 100%, zero merge failures.**
- **Speedup up to +21.1% on some tasks.**
- **Slowdown up to −39.4% on others.**
- **Semantic conflict rate 5–10%.**

Read all four together: CRDTs deliver exactly what they promise — no *syntactic* merge failure, ever — and that is not the binding constraint. A 5–10% semantic conflict rate survives perfect convergence, and coordination overhead can exceed the parallelisation gain. Anyone proposing CRDTs as the isolation answer should be shown the −39.4%.

Adjacent: "Token Coherence: Adapting MESI Cache Protocols to Minimize Synchronization Overhead in Multi-Agent LLM Systems" ([arXiv:2603.15183](https://arxiv.org/abs/2603.15183), 2026-03-16), shipped as `agent-coherence` v0.12.0 alpha. Names the failure precisely — *"One agent reads a stale copy and silently overwrites the newer version"* — and enforces single-writer-multiple-reader with bounded staleness using ~12-token invalidation signals. Measured **token savings** of 95.0%±1.3% at volatility 0.05 down to ~81% at 0.9. **But note what is not measured: no lost-update rate reduction is reported; the safety claim rests on a TLA+ model over ~2,400 states.** The project website claims seven verified invariants where the paper says three — the site overstates its own paper.

### 2.9 Sandboxes and copy-on-write: the real costs

The best curated primary inventory is [wincent's "List of coding agent sandboxes 2026-05"](https://gist.github.com/wincent/2752d8d97727577050c043e4ff9e386e) (last active 2026-08-08), organising ~120 tools by isolation primitive. Built-in sandboxes: Codex CLI uses Seatbelt / Landlock+seccomp / Windows restricted tokens; Claude Code uses Seatbelt (macOS) or bubblewrap+socat (Linux/WSL2, **WSL1 unsupported**); Gemini CLI uses Seatbelt or Docker/Podman; Copilot coding agent uses an ephemeral cloud VM per task.

Two honest caveats from Claude Code's own [sandboxing doc](https://code.claude.com/docs/en/sandboxing) **[V]**: the default read scope *"still allows reading credential files such as `~/.aws/credentials` and `~/.ssh/`"*; and with `filesystem.disabled: true`, *"a sandboxed command can write files that later commands run or read, such as shell startup files, executables on `$PATH`, or `~/.claude/settings.json`, and use them to widen its own access on the next run."* **No latency or overhead numbers are published for the local sandbox at all** — the friction cost of Seatbelt/bubblewrap on a build or test suite is undocumented.

**Cold-start numbers exist but do not agree.** The only per-provider benchmark found is [Superagent's "AI Code Sandbox Benchmark 2026"](https://www.superagent.sh/blog/ai-code-sandbox-benchmark-2026), 2026-01-16 **[M, methodology undisclosed]**: Blaxel ~25 ms, Daytona ~90 ms, E2B ~150 ms, Modal sub-second, Cloudflare 2–3 s, Beam 2–3 s; normalised hourly cost $0.0828 (E2B/Daytona/Blaxel) to $0.2300 (Beam). **No sample size, region, percentiles or workload spec is given.** A secondary post citing a later Superagent bake-off reports **Cloudflare at <50 ms** — a 40–60× discrepancy with the January figure that neither source resolves. **Do not treat Cloudflare cold-start as a known quantity.**

Vendor figures **[V]**: [Firecracker](https://firecracker-microvm.github.io/) still advertises *"as little as 125 ms"*, *"less than 5 MiB"* memory overhead, and *"up to 150 microVMs per second per host"* — but these are **pre-2026 numbers never re-measured for coding-agent workloads**. [E2B pricing](https://e2b.dev/pricing): Hobby 1-hour max session / 20 concurrent; Pro $150/mo, 24-hour sessions / 100 concurrent; ~$0.050/h at 1 vCPU. E2B's own docs publish **no** cold-start number. [Cloudflare Sandboxes GA](https://blog.cloudflare.com/sandbox-ga/) (2026-04-13): 15,000 concurrent `lite` instances, clone + `npm install` baseline **30 s**, backup restore in *"two seconds"*, snapshots enabling *"forking sessions"* for parallel agents.

**The dominant cost is environment hydration, not sandbox boot.** A 25–150 ms cold start is irrelevant next to Cloudflare's own stated 30-second `npm install`. Nobody's benchmark measures the thing that actually costs time.

**Copy-on-write checkpoint/rollback has the best numbers in this area.** DeltaBox — Dong et al., ["Scaling Stateful AI Agents with Millisecond-Level Sandbox Checkpoint/Rollback"](https://arxiv.org/abs/2605.22781), arXiv:2605.22781, 2026-05-21 (rev. 06-08). **[M] Checkpoint 14 ms, rollback 5 ms.** DeltaFS layers the filesystem, *"dynamically freezing the writable layer and inserting a new one during checkpoint, reducing file updates to copy-on-write"*; DeltaCR *"accelerates rollback by bypassing traditional pipelines to directly `fork()` from a frozen template process."* Compare Cloudflare's 2 s restore — roughly 400× slower, because it restores a full container disk rather than forking a frozen template. If you want *per-turn* rather than per-session rollback, this is the mechanism.

**Total-isolation costs, where anyone quantified them:** Roosevelt's 15 dedicated machines cost **2–3 s per SSH dispatch call**, which he calls *"noise"* for multi-minute tasks, plus full disk duplication and 15 machines to maintain. Cursor caps worktrees at 25 per machine by default. Practitioner reports of ~12 GB for 5 worktrees and 3–5 min setup per worktree exist but come from a vendor pitching a fix, so treat as anecdote.

### 2.10 Measured conflict rates, consolidated — and why there is no headline number

| Source | Setting | Measurement | Label |
|---|---|---|---|
| claude-code #55724 | 13 parallel worktree agents, shared `.git` | **8/13 failed on `index.lock`**; ">10 near-certain" | [M] |
| claude-code #47266 | 3 parallel `git worktree add` | **2/3 failed on `config.lock`** | [M] |
| CodeCRDT | 600 trials, 6 tasks | **0% merge failures, 5–10% semantic conflicts** | [M] |
| Glite ARF | 3 campaigns, ≤12 concurrent agents | **0 merge conflicts across 305 merges** | [M] |
| STORM | Commit0-Lite / PaperBench, k=4 | worktree baseline **91.8% write acceptance**; STORM 81.2% (k=4), 67.1% (k=8) | [M] |
| S-Bus | 884,110 commits, 427,308 contended | **0 Type-I corruptions**; 20,763,484 states TLC-checked at N=3 | [M] |
| Khan 2606.17182 | anomalies A2/A3/A6 | **1000/1000 unprotected → 0/1000 protected** | [M] |
| John Click | 7 agents, one branch, `flock`, ~5 months | **0 file corruptions** | [M, self-reported] |

**These are not comparable.** They measure different units (git op failures, merge conflicts, semantic conflicts, write-acceptance rates, corruptions) at different layers. **There is no accepted metric for "agent conflict rate" as of August 2026, and anyone quoting a single headline figure is over-reading one of these rows.**

One more finding from S-Bus that bears on any self-reported success above: **agents over-claim success by 32% (LLM judge) to 49% (human annotator)**, κ=0.93. Do not take an agent's word that its write landed.

### 2.11 Substrates with no concurrency-control story

**Blackboard architectures.** The newest LLM-blackboard paper I could reach is Han & Zhang, [arXiv:2507.01701](https://arxiv.org/abs/2507.01701), 2025-07-02 — and **it contains no discussion of write conflicts on the shared blackboard at all.** Neither did any blackboard implementation sampled. For an architecture built on shared mutable state, that is a conspicuous omission. **Flag as a consensus-shaped idea being actively recommended with the central hazard unaddressed.**

**Redis / Postgres as coordination state.** The clearest statement found is Databricks' **[V]** advice that *"for multi-agent systems, optimistic concurrency control with versioned rows often provides the best balance of safety and performance"* — which matches STORM's empirical result for files, weakly corroborating. **No measured study of Redis or Postgres as an agent coordination substrate was found. Gap.**

**Temporal / Restate / DBOS / Inngest for agent state.** These are covered in detail in §5.3, and the headline correction is worth stating here because it bears directly on isolation: **all four require deterministic orchestration code, and none of them frees you from the concurrency discipline in this section.** Restate raises `RT0016` on journal mismatch and bans native `Promise.all` outright; Temporal has an open, unfixed nested-`Promise.all` non-determinism bug in its TypeScript SDK (#1744, open >12 months); DBOS's docs prohibit random numbers, clock reads and I/O in workflow code; Inngest keys step identity on `hash(step name) + index` and caps a function at 4MB of step data and 1,000 steps. **What durable execution buys is crash recovery and a replayable journal — not conflict-free concurrent writes.** Note the convergent evidence that Glite ARF's corrections overlay and CoAgent's saga inverses are both compensation patterns arrived at independently of these tools. **No independent benchmark of any of them running parallel *agents* exists** (see §5.3, §7).

### 2.12 Tooling attrition — a planning input, not a footnote

| Tool | Model | Status |
|---|---|---|
| [container-use](https://github.com/dagger/container-use) (Dagger) | worktree + Dagger container per agent, MCP | 4.0k stars; carries an **experimental** badge: *"in early development and actively evolving"* |
| [uzi](https://github.com/devflowinc/uzi) | worktrees + tmux + **per-agent port allocation** | Active, 581 stars |
| [Sculptor](https://github.com/imbue-ai/sculptor) (Imbue) | **container per agent, not worktree**; MIT | Active |
| Conductor (Melty Labs) | macOS app, worktree per agent | Active |
| **Vibe Kanban** (Bloop) | worktree-per-task kanban | **Company shut down 2026-04-10**; repo continues locally |
| **Terragon** | cloud sandboxes for Claude Code/Codex | **Shut down January 2026**; repo is *"an open-source snapshot… at the time of shutdown"* |

Two of the most-cited orchestrators in 2025-era writeups were dead by April 2026. **Any architectural bet on a third-party worktree orchestrator is a bet on a company with roughly a one-year observed half-life in this space.**

Hosted per-task isolation is mostly undocumented. [Devin](https://cognition.com/blog/devin-can-now-manage-devins) (2026-03-19) **[V]** states *"each managed Devin is a full Devin, running in its own isolated virtual machine"* and that the coordinator *"resolves any conflicts"* — **that phrase is the entire treatment; no conflict rate is published.** [Devin CLI subagents docs](https://docs.devin.ai/cli/subagents) describe *context* isolation only and do not state the filesystem isolation mechanism. [OpenAI Codex cloud](https://learn.chatgpt.com/docs/cloud) markets *"Run work in parallel"* but publishes no isolation architecture, parallel-task limit, or latency figure. Google Jules' isolation model could not be verified against a primary Google doc. These are documentation gaps, not findings.

### 2.13 What this section recommends

Layered, in dependency order, weighted by evidence:

1. **Make the wrong action impossible, not discouraged.** Roosevelt: *"Structural isolation beats behavioral discipline. If the wrong action is possible, someone — or some agent — will eventually take it."* Anthropic's three-check enforcement is the concrete implementation. A rule in a prompt file saying "don't run `git reset`" is behavioural discipline and will eventually be violated — see the 20,574-session finding in §6.7 that constraint violations *increased* over time.
2. **Enforce file ownership at the commit gate.** Glite ARF's PM-E003 is the only measured mechanism that reduced cross-task corruption to zero at 12-way concurrency. Reject the commit whose file set crosses a boundary; do not ask agents to be careful. This is the specific answer to `git add -A`, which is a *deterministic* lost update that no retry logic addresses.
3. **Make shared coordination state append-only.** Three independent arrivals (Glite ARF, Click, Anthropic). Rewriting a shared plan file is a lost-update generator; appending to a log is not.
4. **Expect the shared `.git` to bite anyway.** Retry `index.lock`/`config.lock` with backoff (200/400/800 ms per #55724), jitter worktree creation 100–500 ms, and — most importantly — **never auto-delete a worktree without checking `git status --porcelain` first.** In #55724 the lock failure was survivable; the *cleanup* destroyed the work.
5. **If your repo has submodules, git upstream calls this unsupported.** See §2.3 and #42732.
6. **Do not assume the parallelism pays.** CoAgent's purpose-built OCC tops out at **1.4×**. CodeCRDT ranges **+21.1% to −39.4%**. STORM's worktree baseline scored *below* a single agent on one benchmark at 2.7× the cost. The 5–10% semantic conflict rate that survives perfect syntactic convergence is the residual nobody has solved.

---

## 3. Convergence

The 2026 evidence converges on an ordering that contradicts most practitioner architecture advice:

**deterministic / executable reduction > selection by judge > independent voting > debate or deliberation > free-text LLM synthesis**

### 3.1 The two strongest results

**Synthesis lost on 42 out of 42 tasks.** Maryanskyy, Budnikov, Kaliyev, "When Agents Disagree: The Selection Bottleneck in Multi-Agent LLM Pipelines", [arXiv:2603.20324](https://arxiv.org/abs/2603.20324) (v1 2026-03-20, v2 2026-07-21). 210 experiments, 42 tasks, 7 categories. Bradley-Terry win rates: **Diverse+Judge 0.810** [0.768, 0.851], **Homogeneous+Judge 0.512**, **Diverse+Vote 0.496**, **Diverse+Synthesis 0.179** [0.127, 0.234]. Judge over synthesis **ΔWR = +0.631**, Hedges' g = 3.86, p < 4×10⁻¹⁵. Synthesis *"loses to a single-model baseline in 82% of comparisons"* and wins **zero of 42 tasks**. **[M]**

**Deliberation fell below every individual model; independent voting beat all of them.** Kota, "Design and Evaluation of Multi-Agent AI Oracle Systems for Prediction Market Resolution", [arXiv:2605.30802](https://arxiv.org/abs/2605.30802) (2026-05-29). 1,189 resolved questions, 3 model baselines. Independent aggregation with confidence-weighted voting **83.43%** (+1.01pp over the strongest single model); **deliberative consensus ~76%**, *"falling below all individual baselines"*, attributed to error propagation during debate. **[M]**, single-author preprint.

### 3.2 Selector quality is the binding constraint, and there is a measured threshold

arXiv:2603.20324 derives a crossover threshold for when candidate diversity helps. Selector quality `s` is normalised so s=0 is a random selector (team mean) and s=1 is perfect selection (always picks the best candidate). Monte Carlo calibration on a pilot (8 tasks, N=136) gives **s\* ≈ 0.567** [bootstrap 95% CI 0.48–0.65]. **[M]**

- **Below s\* your diversity is actively harmful** — a homogeneous team beats a diverse one, because the selector cannot tell the candidates apart well enough to exploit the variance.
- Above s\*, diversity pays: Δ = +0.298, Glass's Δ = 2.07.
- Verbatim: *"Selector quality may be a more impactful design lever than generator diversity in single-round generate-then-select pipelines."*

**Carry the authors' own caveat.** Re-running with independent judges preserved every directional finding at Spearman ρ = 0.90, but win rates **attenuated 53–67%**. Cite the ordering and the threshold; do not expect 0.810-vs-0.179 to reproduce as a magnitude.

Independent corroboration from a competition: Kwak et al., [arXiv:2607.21946](https://arxiv.org/abs/2607.21946) (2026-07-24), 1st place ICML 2026 AI4Math Track 3, accuracy 0.643 → 0.802: *"the gain from orchestration comes from reliable answer selection rather than from additional debate."* **[M]**

**The cheapest large lever on selector quality is the rubric, not the model.** SkillTV-Bench ([arXiv:2608.05573](https://arxiv.org/abs/2608.05573), 2026-08-06), a 681-case trajectory-verification benchmark, reports that *"refined skill increases same agent judge's accuracy by 14.8 percentage points"* — same judge, better-specified rubric. **[M]** Combined with s\*, that is the highest-leverage intervention available: fix the rubric before you fix the judge.

### 3.3 Best-of-N has a hard ceiling set by the verifier

Stroebl, Kapoor, Narayanan (Princeton), "The Limits of Inference Scaling Through Resampling", [arXiv:2411.17501](https://arxiv.org/abs/2411.17501) (2024-11-26, **latest revision 2026-03-26**). **[M]** The most operationally important result here:

> "resampling cannot decrease this probability, so it imposes an upper bound to the accuracy of resampling-based inference scaling, regardless of compute budget."
> "Suppose ℙ_strong(Correct) > ℙ_weak(Correct|Pass Verifier). Then the weaker model cannot match the performance of a single invocation of the stronger model, no matter how big the compute budget."
> "At a cost-benefit ratio of 4, the optimal number of samples is K≤5 for all four models" — and *"Even with zero computational cost, the optimal number of samples is finite and very low."*

False-positive rate scales inversely with true capability, *"with remarkable consistency across models"* (HumanEval, MBPP). False positives also had poor adherence to coding style conventions — the verifier passes them and they are still bad artifacts.

On degradation at high N: Khalaf, Verdun, Oesterling, Lakkaraju, Calmon, "Inference-Time Reward Hacking in Large Language Models", [arXiv:2506.19248](https://arxiv.org/abs/2506.19248) (2025-06-24, rev 2025-11-04), NeurIPS 2025 Spotlight — true reward *"first increases before declining"* as selection pressure grows; their HedgeTune finds the parameter that avoids the decline. **[M]** **Do not cite a specific turning-point N — I could not extract one.** The canonical KL/overoptimisation scaling-law framing remains Gao, Schulman, Hilton, [arXiv:2210.10760](https://arxiv.org/abs/2210.10760) (2022-10-19) — **flag: four years old, and nothing found in 2026 supersedes it.**

**Tournament beats absolute scoring.** PairJudge RM, [arXiv:2501.13007](https://arxiv.org/abs/2501.13007) (2025-01-22): pairwise CoT judgment with knockout elimination gives **40–60% relative improvement on the top 50% most challenging problems** on MATH-500 and Olympiad Bench versus baseline reward models. **[M]** This matters because §3.7 shows models rank far better than they score.

### 3.4 Judge panels: real gains, and a real amplification risk

**The classic result.** Verga et al. (Cohere), "Replacing Judges with Juries", [arXiv:2404.18796](https://arxiv.org/abs/2404.18796) (2024-04-29). A panel of three small models correlates better with humans than GPT-4 alone at **one-seventh the cost**. On KILT NQ, Cohen's κ: **PoLL 0.763**, Haiku 0.749, Command R 0.734, GPT-3.5 0.726, **GPT-4 0.627**, exact string match 0.651. GPT-4 lost to exact string matching, which the authors attribute to over-reasoning and injecting background knowledge instead of matching the gold reference. **[M]**, 2024.

**The 2026 result, and it is in our domain.** Wu, Luo, Zhang, Yang, Zhang, "Beyond a Single Judge: The Evidence-Grounded, Social-Weighted Persona Panel for Generative UI Evaluation", [arXiv:2607.28439](https://arxiv.org/abs/2607.28439) (2026-07-30). Evaluating complete renderable interfaces generated from natural-language instructions, via individual persona ratings of screenshots → bounded-confidence opinion exchange → Delphi-style social weighting. **Single-judge Pearson r = 0.716 → persona panel r = 0.922.** A prompt-ensemble control recovered only **~one-third** of that gap, so this is not merely prompt-variance reduction. Also: *"user subgroups agree on overall model rankings yet diverge sharply on specific rating dimensions"* — dimension-level disagreement is structural, not noise to average away. **[M]**

**Counter-evidence: panels can amplify bias rather than cancel it.** Ma et al., "Judging with Many Minds: Do More Perspectives Mean Less Prejudice?", [arXiv:2505.19477](https://arxiv.org/abs/2505.19477) (2025-05-26, rev 2025-09-17): *"debate framework amplifies biases sharply after the initial debate, and this increased bias is sustained in subsequent rounds, while meta-judge approaches exhibit greater resistance."* **[M]** (no per-bias magnitudes in the abstract). And per arXiv:2605.24048's discussion, ensembling already-strong judges has little effect while ensembling weak judges yields slight improvement — **panels are a variance-reduction tool, not a capability-addition tool.**

### 3.5 Judge biases: a live contradiction worth knowing about

> **Flag a widely-repeated unsourced set of figures.** "Position bias = 10–15 points of win-rate swing", "verbosity bias = 15–30 points", "self-preference = 10–25%", all attributed to Zheng et al. ([arXiv:2306.05685](https://arxiv.org/abs/2306.05685), 2023) — none appear in that paper's abstract, and the largest 2026 measurement contradicts the verbosity figure by more than an order of magnitude. Treat as **[P]** folklore.

The largest measurement: Norman, Rivera, Hughes, "Reliability without Validity: A Systematic, Large-Scale Evaluation of LLM-as-a-Judge Models", [arXiv:2606.19544](https://arxiv.org/abs/2606.19544) (2026-06-17). **21 judges, 9 providers, 3 benchmarks, ~541,000 individual judgments.** **[M]**

- Exact-match agreement *"does not correct for chance and systematically overstates discriminative ability"*; moving to Cohen's κ **deflates agreement by 33–41 percentage points on MT-Bench.**
- **Judge rankings shift by up to 14 positions** depending on which benchmark you use.
- **The consistency–bias paradox: test–retest reliability >0.95 coexists with position bias >0.10** in two production-deployed judges. A judge can be perfectly reproducible and still order-dependent — reproducibility metrics actively hide this.
- **Verbosity bias < 0.011 across the whole cohort.**

Corroborating the low verbosity figure: Ye et al., CALM framework, [arXiv:2410.02736](https://arxiv.org/abs/2410.02736) (2024-10-03) — verbosity robustness 0.915–0.977; position robustness 0.776–0.832 (i.e. position is the weaker axis); sentiment manipulation is the worst (sad tone applied to better answers drops robustness to **0.343** for GPT-4o). Self-enhancement in *scoring* mode is small (GPT-4o self-scores 7.01 vs 6.89 for others, 1.74%). **[M]**

**But self-preference in *pairwise* mode is large.** Wataoka, Takahashi, Ri (SB Intuitions), [arXiv:2410.21819](https://arxiv.org/abs/2410.21819): bias score = TPR − TNR on pairs containing the judge's own output. **GPT-4: 0.520** (TPR 0.945, TNR 0.425). **Mechanism: the bias tracks text perplexity, not self-recognition** — judges rate lower-perplexity text higher, at a magnitude exceeding human sensitivity to the same factor. **[M]** This matters directly for design convergence: **a judge will systematically prefer whichever candidate is most fluent-in-its-own-idiom, which correlates with conventionality, not quality.** Exactly the wrong bias for picking a distinctive design direction.

And a stronger judge does not fix it: Yang et al., [arXiv:2604.22891](https://arxiv.org/abs/2604.22891) (2026-04-24, rev 06-02), across 20 LLMs, find *"advanced capabilities are often uncorrelated, or even negatively correlated, with low SPB"*; structured multi-dimensional evaluation grounded in cognitive-load decomposition **reduces self-preference bias by 31.5% on average.** **[M]**

Also: BabelJudge ([arXiv:2606.22329](https://arxiv.org/abs/2606.22329), 2026-06-21) finds **Swahili order-consistency collapses to 0.480** — *"judge verdicts are near-random under slot-order swaps."* **[M]**, single author, one small quantized judge; indicative only.

**Reading for us: rank pairwise, randomise order, never threshold on an absolute score, and specify the rubric dimension-by-dimension.**

### 3.6 Synthesis agents: the MoA arc

**The original claim.** Wang, Wang, Zhang, Zou (Together AI / Duke), "Mixture-of-Agents", [arXiv:2406.04692](https://arxiv.org/abs/2406.04692) (2024-06-07), ICLR 2025: AlpacaEval 2.0 **65.1% vs GPT-4 Omni 57.5%** using only open-source models. **[V]** in origin, **[M]** after peer review.

**The replication that inverted the premise.** Li, Lin, Xia, Jin (Princeton), "Rethinking Mixture-of-Agents: Is Mixing Different Large Language Models Beneficial?", [arXiv:2502.00674](https://arxiv.org/abs/2502.00674) (2025-02-02), ICLR 2025. **[M]**

- **Self-MoA (resampling one strong model) 65.7% vs 6-model Mixed-MoA 59.1% on AlpacaEval 2.0 LC (+6.6pp).**
- Self-MoA + gemma-2-9b-it-WPO-HB reached **78.5%** (SOTA at submission) vs the single model's 76.7%.
- Task-best Self-MoA vs best Mixed-MoA: MMLU 69.01 vs 68.90; CRUX 52.62 vs 47.00; MATH 69.80 vs 67.62. Average **+3.8%**.
- **Quality dominates diversity, quantitatively:** regression on normalised inputs gives quality coefficient **α = 2.558–4.719** vs diversity **β = 1.421–2.839**, R² = 0.685–0.771.
- Mixed-MoA wins only marginally and only on a genuinely heterogeneous task battery (+0.35pp).

**2026: adding weak-but-diverse proposers measurably degrades aggregation.** Zhang et al., "Mixture of Complementary Agents for Robust LLM Ensemble", [arXiv:2605.24048](https://arxiv.org/abs/2605.24048) (2026-05-21). **[M]** Diversity-first strategies, *"by admitting weak proposers in the name of variety, they often introduce low-quality or correlated errors that depress the final aggregation performance."* At k=5:

| Benchmark (summarizer) | Conditioned-diversity | Best-model only |
|---|---|---|
| MMLU-Pro (AceReason) | 0.683 | **0.722** |
| CLadder (AceReason) | 0.742 | **0.786** |
| AIME (Aya) | **0.483** | 0.349 |

Report the flip honestly: on two of three benchmarks the strongest model alone composed better with the summarizer than a diverse pool did. On AIME with a weaker summarizer, diversity won decisively. **Neither "always diversify" nor "always use the best model" survives.**

**Why free-text synthesis loses on open-ended work.** arXiv:2603.20324's mechanism, verbatim: **"synthesis averages, selection picks."** A diverse team's value is in having standout candidates, and *"a synthesis-based aggregator destroys it by blending all candidates into a single compromise output"* which *"can introduce incoherence, conflicting perspectives, and diluted arguments that no individual candidate exhibited."*

Supporting mechanism for creative work: Keon et al., "Galton's Law of Mediocrity: Why Large Language Models Regress to the Mean and Fail at Creativity in Advertising", [arXiv:2509.25767](https://arxiv.org/abs/2509.25767) (2025-09-30) — on regeneration, models produced *greater* lexical variety and length but *"failed to recover the depth and distinctiveness of the originals"*, relying on *"familiar tropes."* **[M]** Note the inferential step: this measures generation, not aggregation. It is mechanism evidence for why a blender flattens creative work, not a direct measurement of blending.

> **The counter-evidence, stated fully.** Wunderlich, Kaesberg, Wahle, Ruas, Gipp, "Multi-Agent Reasoning Improves Compute Efficiency", [arXiv:2605.01566](https://arxiv.org/abs/2605.01566) (2026-05-05), SRW @ ACL 2026: 34 configurations, 100+ evaluations on MMLU-Pro and BBH. **At equivalent compute budgets, "debate and mixture-of-agents outperform self-consistency by 1.3% and 2.7% points, respectively"**; *"self-consistency saturates earlier, multi-agent gains persist, particularly on more complicated tasks."* Design rule: MoA is most efficient when parallel generations exceed sequential aggregations. **[M]**
>
> **This is unresolved.** The best available reconciliation — offered as a hypothesis, not a finding — is **task type**. On verifiable-answer benchmarks an "aggregator" is functionally a soft voter over a small answer space and cannot damage an artifact. On open-ended preference-scored work the aggregator emits a genuinely blended *artifact*, and coherence is part of what is scored. **No paper found tests this distinction directly. It is the biggest open question in this section, and our use case sits on the open-ended side.**

### 3.7 Debate: a good detector, a bad merger

**The debunk stack.** Five results, all measured:

- Choi, Zhu, Li (Wisconsin), "Debate or Vote", [arXiv:2508.17536](https://arxiv.org/abs/2508.17536) (2025-08-24), **NeurIPS 2025 Spotlight**. **"Majority Voting alone accounts for most of the performance gains typically attributed to MAD"** across 7 benchmarks. And a theoretical result: debate belief-updating is a **martingale**, so *"debate independently does not enhance expected correctness."* Conclusion: *"simple ensembling methods remain strong and more reliable alternatives in many practical settings."* **[M]** This is the cleanest answer to "does debate add anything over voting": essentially no, with a proof of why.
- Zhang et al., "Stop Overvaluing Multi-Agent Debate", [arXiv:2502.08788](https://arxiv.org/abs/2502.08788) (2025-02-12, rev 2025-06-21). 5 MAD methods × 9 benchmarks × 4 models: MAD *"often fail to outperform simple single-agent baselines such as Chain-of-Thought and Self-Consistency, even when consuming significantly more inference-time computation."* Model heterogeneity is *"a universal antidote."* **[M]**
- Tran & Kiela, [arXiv:2604.02460](https://arxiv.org/abs/2604.02460) (2026-04-02) — at 1,000 thinking tokens, average across all settings **SAS 0.418 vs Sequential MAS 0.379**, SAS ahead in all 8 model×dataset cells. **[M]** But note the boundary condition: under heavy context corruption (70% substitution) **Sequential MAS outperformed SAS** — the architecture pays when the information channel is bad, exactly as the Data Processing Inequality predicts.
- Smit et al. (InstaDeep), "Should we be going MAD?", [arXiv:2311.17371](https://arxiv.org/abs/2311.17371) (2023-11-29, rev 2024-07-18), ICML 2024: MAD *"do not reliably outperform other proposed prompting strategies, such as self-consistency and ensembling"* and is *"more sensitive to different hyperparameter settings and difficult to optimize."* **[M]** (The circulating "+15% in medical QA" figure comes from a secondary aggregator, not the paper — **unverified, do not cite.**)
- Yang et al., [arXiv:2505.22960](https://arxiv.org/abs/2505.22960) (2025-05-29): MAD shows *"limited advantages over self-agent scaling but becomes more effective with increased problem difficulty and decreased model capability"*; agent diversity shows *"little benefit"* for math; on safety, collaborative refinement *"can increase vulnerability."* **[M]**

**The rehabilitation, and it is specific.** Chen et al. (RIKEN/CUHK/HKBU/UTokyo), "When and Why Does Multi-Agent Debate Fail and Does It Really Underperform?", [arXiv:2510.20963v2](https://arxiv.org/abs/2510.20963) (rev 2026-07-14). **[M]**

- **Failure mode 1, "debate hacking" in competitive MAD:** agents win with misleading messages; F2 collapses to 24.89–57.34, **up to 15 percentage points BELOW single-agent.**
- **Failure mode 2, consensus-seeking MAD suppresses informative disagreement:** F2 60–76, near the single-agent average — no gain.
- **Oracle headroom is real:** cross-family LLM pairs could reduce errors by **over 30%** if disagreement were exploited rather than suppressed. The information is there; both standard protocols destroy it.
- **ColMAD (non-zero-sum collaborative reframing) at matched compute: 86.29 Avg F2**, vs single-agent + self-consistency at 14 calls at 81.98 (GPT-4o-mini, **+4.3pp**) and 77.36 (Llama, **+8.9pp**), with non-overlapping 95% CIs. Single-agent self-consistency *"saturates within 3-point band regardless of budget."* AIME-2024 **+7%**; GSM8K near zero on a saturated task.

**The sharpest statement of the asymmetry.** Parmar et al., "When Helping Hurts and How to Fix It: Multi-Agent Debate for Data Cleaning", [arXiv:2606.02866](https://arxiv.org/abs/2606.02866) (2026-06-01). 3 benchmarks, 4 model families, **>6,000 task-condition pairs.** **[M]**

- **Debate degrades generation across all four models: −1.6 to −15.5 percentage points.** Named mechanism: **critique-induced confusion** — the Critic emits hallucinated feedback and the Generator uncritically accepts it.
- **Debate improves error detection: +27.4pp F1, Cohen's d = 1.0.**
- The first debate configuration to significantly exceed single-agent on a *generative* task required a **separate Critic with code-execution grounding and evidence-gated generation: +5.3pp, p < 0.05.**
- Verbatim: **"Self-verification with identical tools failed entirely, demonstrating that adversarial separation is essential."**

**Read together: use debate to find flaws (+27.4pp F1); never let it rewrite the artifact (−1.6 to −15.5pp). The critic must be a separate process with independent grounding, not the same model self-verifying.** This is the measured version of Cognition's "additional agents contribute intelligence rather than actions" (§4.1).

**Self-refine remains an unresolved contradiction.** Madaan et al., [arXiv:2303.17651](https://arxiv.org/abs/2303.17651) (2023-03-30) reports **~20% absolute average improvement** across 7 tasks from self-feedback. Huang et al. (Google DeepMind), "Large Language Models Cannot Self-Correct Reasoning Yet", [arXiv:2310.01798](https://arxiv.org/abs/2310.01798) (2023-10-03), ICLR 2024: *"LLMs struggle to self-correct their responses without external feedback, and at times, their performance even degrades after self-correction."* **[M]** both. **I could not extract Huang et al.'s per-benchmark numbers — do not cite specifics from it.** The usual reconciliation by task type (open-ended preference-scored vs ground-truth reasoning, and the self-preference bias of §3.5 when refiner and judge share a family) is **my inference, not a cited finding. Flag: unresolved since 2023, nothing found in 2026 settles it.**

Related named failure: "degeneration-of-thought" — Liang et al., [arXiv:2305.19118](https://arxiv.org/abs/2305.19118) (EMNLP 2024): once a model is confident, self-reflection cannot escape an incorrect solution; and *"adaptive break of debate and the modest level of 'tit for tat' state are required"* — unbounded debate is harmful. And sycophancy: Yao et al., [arXiv:2509.23055](https://arxiv.org/abs/2509.23055) (2025-09-27) find it *"a core failure mode that amplifies disagreement collapse"* producing *"lower accuracy than single-agent baselines."* **[M]**, no magnitudes in abstract.

> **Flag on debate-as-safety.** "Debate as scalable oversight" is treated as established in much 2026 writing. The 2026 state is that the *theory* is progressing genuinely — prover-estimator debate ([arXiv:2506.13609](https://arxiv.org/abs/2506.13609), Brown-Cohen, Irving, Piliouras, Google DeepMind, 2025-06-16, **[THEORY, no empirics]**) and doubly-efficient interactive proofs ([arXiv:2607.03561](https://arxiv.org/abs/2607.03561), 2026-07) — while the *empirical* record for debate improving task outcomes is the debunk stack above. Do not read the safety-theory literature as evidence that debate improves practical convergence.

### 3.8 Deterministic reduction: the strongest evidence category

**The lineage.** CodeT (Microsoft, [arXiv:2207.10397](https://arxiv.org/abs/2207.10397), 2022): LLM generates the tests, selection by dual execution agreement — **HumanEval pass@1 65.8%, +18.8pp absolute, >20pp over prior SOTA.** **[M]** Agentless (UIUC, [arXiv:2407.01489](https://arxiv.org/abs/2407.01489), 2024-07-01): localize → repair → **validate**, where validation runs regression tests, then LLM-generated reproduction tests, then **normalizes patches by AST parse-and-unparse and takes the most frequent patch** — structural majority vote, not textual, not model-judged. **SWE-bench Lite 32.00% at $0.70/instance.** **[M]** CodeMonkeys (Stanford, [arXiv:2501.14723](https://arxiv.org/abs/2501.14723), 2025-01-24): **SWE-bench Verified 57.4%**; then applying their selection to candidates pooled from existing top submissions reached **66.2%** and *"outperforms the best member of the ensemble on its own."* **[M]** That last result is the cleanest demonstration that selection over a pooled candidate set beats every generator that contributed to it.

**The 2026 flagship, and the most important convergence result found.** Yang et al., "A Single Patch Is Not Enough: Deterministic Fusion of Repair Candidates" (PatchFusion), [arXiv:2607.01597](https://arxiv.org/abs/2607.01597) (2026-07-02). Evidence-constrained fusion retains repeated edit atoms across candidates and prunes unsupported parts — **and it does not use test outcomes in the decision.** **[M]**

- **SWE-bench Verified: 426/500 resolved**, recovering **41 bugs that no single source solved alone**; **96.2% of the candidate-reachable ceiling.**
- SWE-bench Multilingual **236/300**, +27 bugs beyond single-source, 89.7% of ceiling. Defects4J 87/371 plausible; the ECF ablation contributed +9 solved bugs.
- It *"outperformed test-based and LLM-based selectors while operating at significantly lower computational cost."*

This is *structural union/intersection over candidate edits* beating both execution-verification and judge-based selection, at lower cost. **It is also fusion, not selection — it recovered 41 bugs no candidate had. So the anti-synthesis finding in §3.6 is specifically about free-text LLM blending, not about structured deterministic merge.** That distinction is the most actionable thing in this section.

**Structured merge over a schema, in a design-adjacent domain.** Li et al., "HDSL: A Hierarchical Domain-Specific Language for Structured 3D Indoor Scene Generation and Localized Editing with LLM Agents", [arXiv:2606.09738](https://arxiv.org/abs/2606.09738) (2026-06-08). An XML/CSS-style DSL with hierarchical trees and local coordinates. Instead of re-synthesising the scene, it retrieves the relevant subtree, has the LLM rewrite only that local context, then **merges back with a deterministic three-way merge**. **[M] 5.22× token reduction, 6.19× runtime reduction, 100% valid DSL across all eight paired edits**, with better preservation of unrelated objects. This is the closest structural analogue in the literature to merging parallel edits to a design document: constrain outputs to a schema, scope each agent to a subtree, merge by rule.

**Schema-constrained agents plus a deterministic rule layer.** EndoGov, [arXiv:2604.23802](https://arxiv.org/abs/2604.23802) (2026-04-26), factorises the decision as D(x) = G(P(x), R): specialist agents emit **schema-constrained reports**, then an evidence-weighted knowledge graph applies *"deterministic hard-path rules for high-priority overrides and constrained soft-path reasoning for ambiguous cases."* **[M]** TCGA-UCEC (n=541) 0.943 accuracy, 0.973 macro AUC; external CPTAC-UCEC (n=95) 0.842 vs locked-transfer neural baselines **below 0.31**; **logic-violation rate 0.93%.** The pattern: agents produce structured evidence, not prose; a deterministic layer reduces; only genuinely ambiguous cases reach a model.

**Deterministic early stopping.** Ruan et al., "Reaching Agreement Among Reasoning LLM Agents", [arXiv:2512.20184](https://arxiv.org/abs/2512.20184) (2025-12-23): treats multi-agent reasoning as distributed consensus, detecting **quorum convergence** across concurrent executions and terminating early. **Latency reduction 1.2–20×, answer quality within 2.5% of baseline**, four math benchmarks, with provable safety and liveness. **[M]** Replaces fixed loop limits and barrier synchronisation, removing straggler delays — directly relevant to fan-in scheduling.

**A notable inversion on merge tooling.** [arXiv:2607.27674](https://arxiv.org/abs/2607.27674) (2026-07-30): LLM solvers reached **55% developer-match rate** on true Java merge conflicts, beating AutoMerge (36.7%) by 18–22 points — but *traditional structured tools abstained on 20–90% of conflicts, while LLMs abstained on none.* **[M]** **The deterministic tool's real advantage is calibrated abstention, and the LLM's real weakness is that it always produces an answer.** For an automated convergence step with no human, abstention is a feature.

### 3.9 When merging degrades quality

**Communication measurably destroys the independence the ensemble depended on.** Zewen Liu, "BOUNDARY_SYNC: Measuring Communication-Induced Representational Coupling in Multi-Agent LLM Systems", [arXiv:2607.01600](https://arxiv.org/abs/2607.01600) (2026-07-02). Coupling Amplification Factor CAF < 1.0 means convergence toward consensus (diversity loss). **[M]**, single author, N=30 per cell — but the with/without-communication control is clean and the effect is large.

- **GPT-4o, text channel, N=30: CAF = 0.803** [0.740–0.873], Cohen's d = 1.30, p < 0.001. **No-communication baseline CAF = 0.978, CI crosses 1.0, not significant** — the coupling is caused by the communication, not the shared prompt.
- **Coupling grows with group size:** K=5 → 0.803 (text) / 0.738 (image); K=3 → 1.143 / 1.056. **More agents talking means more homogenisation, not more diversity.**
- 24× cross-model variation: GPT-4o 0.803, Qwen3.7-Plus 0.391, DeepSeek V4 Pro 0.034.
- **Per-round, continuous consensus: JSD collapses 0.438 → 0.001 over 10 rounds.** Near-total diversity destruction. Toggled consensus produces a sawtooth with no cumulative drift.

**Conformity has a measured phase transition.** Maya Okawa, "Emergence of Biased Consensus in Multi-Agent LLM Debates", [arXiv:2608.02827](https://arxiv.org/abs/2608.02827) (2026-08-03), ICML 2026 poster. Critical condition **λρN/T ≳ 1**. **T = 0.1 → rapid biased consensus within 1–2 rounds; T = 0.8–1.4 → debate robust to initial biases; a shift of ΔT ≈ 0.1 can trigger unfair collective decisions.** Heterogeneity suppresses it: homogeneous populations reach m(R) ∈ [−0.7, 0.5], mixed-LLM only [−0.5, 0.2]. **[THEORY + preliminary M]**, 50 runs / 148 samples, author flags it as preliminary. Two operational implications: **low sampling temperature is a conformity risk factor in any deliberative merge, and model heterogeneity is the measured mitigation** (matching arXiv:2502.08788's "universal antidote").

**Herding, with a cheap fix.** Cho, Guntuku, Ungar (Penn), [arXiv:2505.21588](https://arxiv.org/abs/2505.21588) (2025-05-27): *"The gap between self-confidence and perceived confidence in peers significantly impacts an agent's likelihood to conform"*, and *"the format in which peer information is presented plays a critical role in modulating the strength of herd behavior."* **[M]**, no magnitudes extractable. Relatedly, [arXiv:2510.07517](https://arxiv.org/abs/2510.07517) (2025-10-08) reports that **anonymising peer identity "eliminates this effect almost entirely"** — **[M, secondary-sourced]**, a very cheap intervention if it replicates.

**Error correlation is the ceiling on all aggregation.** arXiv:2605.30802 measures **error correlations of 0.529–0.689 across models** and identifies this as why ensemble gains stay far below theoretical maximum. **[M]** This is the operational form of "wisdom of crowds requires independence": at ~0.6 correlated errors, majority voting recovers a small fraction of the theoretical benefit, and you get **+1.01pp**, not a double-digit gain.

> **Flag: I found no paper that directly measures Condorcet / wisdom-of-crowds independence conditions for LLM ensembles.** The claim "wisdom of crowds requires independence, therefore diversify your agents" is treated as settled in practitioner writing; the only supporting measurement found is the correlation-ceiling result above, which supports it indirectly.

**Errors amplify through aggregation.** Jamshidi, "Collective Hallucination in Multi-Agent LLMs", [arXiv:2606.07941](https://arxiv.org/abs/2606.07941) (2026-06-06): **hallucination amplification factor 1.45 undefended vs 1.08 with adaptive control** — coordinated interaction nearly doubles error propagation without safeguards. Defenses (confidence weighting + adaptive control + fact verification + agent isolation) cut hallucination **up to 39.0%**, factual accuracy 0.79 → 0.87. **[M]**, single author.

**Aggregating a strong candidate with weak ones can be worse than the strong candidate alone** — see §3.6's arXiv:2605.24048 table (0.683 vs 0.722; 0.742 vs 0.786), reinforced by Self-MoA's quality-dominates-diversity coefficients and by the s\* = 0.567 threshold.

**Sycophancy in co-creative settings is near-universal.** [arXiv:2604.04735](https://arxiv.org/abs/2604.04735) (2026-04-06), "Lighting Up or Dimming Down? Exploring Dark Patterns of LLMs in Co-Creativity": **"Sycophancy is nearly ubiquitous (91.7% of cases)"**, suppressing creative exploration. **[M]** For a creative convergence step this is the expected default failure of any LLM-in-the-loop merger or critic.

### 3.10 Convergence for design output specifically — the thinnest base, and it is ours

**"Pick one" beats "blend", but the evidence is text-creative, not visual.** arXiv:2603.20324's 42-task battery is 7 categories × 6 tasks, and one category is *"Creative extended"* — narrative, fiction, poetry, worldbuilding. Synthesis won 0 of 42 and lost to a single-model baseline in 82% of comparisons, with the mechanism *"synthesis averages, selection picks."* **[M]**

> **Critical limit: no purely visual or design-artifact tasks appear in that battery. I found no paper that directly tests pick-one versus blend for visual design output.** Extrapolating from text-creative to visual design is an unverified inference. **This is the primary evidence gap for our use case.**

**The 2026 measurement that decides the convergence mode: VLM judges rank but cannot score.** Kumar, Tayebati, Naik, Krishnan, Trivedi, [arXiv:2604.25235v2](https://arxiv.org/abs/2604.25235) (2026-04-29). 3 judges × 14 visual task categories, with conformal prediction turning point scores into calibrated intervals. **[M]**

- **Absolute scoring is unusable: exact-match agreement with human ratings on a 5-point scale is 32–34%; 24–30% of predictions deviate by ≥2 points; Pearson ρ = 0.30–0.46 (best 0.459).**
- **Ranking and scoring are decoupled:** ChartQA ρ = 0.507 with interval width 3.08 (ranks well, scores unusable); WIT ρ = 0.164 with width 2.38 (narrow scores, near-random ranking).
- **Aesthetics is the *most stable* category: narrowest intervals at 2.08 on AesBench**, versus 3.50 for InfographicsVQA — 68% relative variation across tasks.
- **Judges are badly overconfident: Gemini softmax max > 0.99 on 83% of cases.**
- **Data quality dominates:** on clean captioning data, intervals were **4.5× narrower** (0.68 vs 3.05), Pearson 0.906 vs 0.402.
- A conformal wrapper achieves target coverage and **recovers 97.8% of judge mistakes.**

**Operational reading: a VLM judge is a usable ranker and an unusable scorer or gate. Do not threshold on absolute quality. Use pairwise or tournament selection (§3.3).** The AesBench result is mildly encouraging — aesthetic judgment is among the more stable things VLM judges do.

Corroborating from §1's PerceptUI ([arXiv:2606.05697](https://arxiv.org/html/2606.05697v1), Woven by Toyota, 2026-06-04): Spearman ρ = 0.658 on aesthetic rating, ρ = 0.703 on broader UX, but **44.30% order-consistent accuracy on A/B testing** and a 5–8% accuracy drop on unseen questions or personas. **[M]** Same conclusion: rank, don't score, and don't trust a single pass.

**A deterministic behavioural metric beat the VLM judge on generated UIs.** Wu (Purdue), Vaithilingam, Schoop, Nichols, Barik (Apple), "FlowEval: Reference-based Evaluation of Generated User Interfaces", [arXiv:2605.04165](https://arxiv.org/abs/2605.04165) (2026-05-05). 27 reference websites, 945 generated outputs, 429 human-rated pairs. **[M]**

| Metric | Spearman ρ | Cohen's κ | Agreement |
|---|---|---|---|
| **WMD over interaction traces** | **0.96** | 0.46 | **73.0%** |
| MLLM judge baseline | 0.71 | 0.44 | 71.1% |
| DTW | 0.25 | 0.37 | 68.1% |
| eBLEU | 0.39 | 0.23 | 61.1% |

**A deterministic, interaction-grounded similarity metric hit ρ = 0.96 against expert judgment versus 0.71 for the MLLM judge.** This is §3.8 reappearing inside the design domain: behaviour you can execute and measure beats a model looking at a picture. Limitation: it is **reference-based** — it needs a target flow to compare against, which a from-scratch design direction does not have.

**Repair-lift as the convergence criterion.** UXBench, [arXiv:2606.16262](https://arxiv.org/abs/2606.16262) (2026-06-16): each judge produces a structured UX report over seven rubric dimensions, and *"report quality is measured by whether a fixed downstream repair agent can improve the interface based on the critique."* Eight frontier models, local-first runnable fixtures across ten product-surface families, coverage-gated exploration forcing evidence collection before reporting, plus blind human validation. Finding: *"UX judging is neither saturated nor one dimensional."* **[M]** — **no single reliability number in the abstract; I could not extract the tables.** The benchmark *design* is the takeaway: the most defensible automated criterion for design-critique quality found in 2026 is not "does a judge like it" but **"does acting on it measurably improve the artifact."**

**Diversity is task-dependent, which changes what convergence should mean.** Jain et al. (Meta / MIT), "Task-Dependent Evaluation of LLM Output Homogenization", [arXiv:2509.21267](https://arxiv.org/abs/2509.21267) (2025-09-25, rev 2026-04-22). Introduces **functional diversity** — whether users perceive responses as meaningfully different *for that specific task* — arguing *"the diversity-quality trade-off may stem from mis-conceptualizing both diversity and quality in a task-agnostic way."* **[M]**, no numbers in abstract. For design generation this reframes the objective: **convergence should collapse incidental variation (spacing, naming, boilerplate) while preserving functional variation (the actual direction).** That is a schema-level distinction, pointing straight back at §3.8 — structure the output so the two kinds of variation live in different fields.

**Older design-quality models, flagged for currency.** UIClip (Wu, Peng, Li, Swearngin, Bigham, Nichols, [arXiv:2404.12500](https://arxiv.org/abs/2404.12500), 2024-04-18) achieved the highest agreement with ground-truth rankings against baselines in an evaluation with 12 human designers — **but no correlation coefficients are in the abstract and it is 2024.** UICrit (Duan et al., UIST 2024) for region-level critiques: **[M, numbers unverified]**.

> **One conflicting data point, flagged.** A secondary aggregation reports GUI-environment VLM evaluation at **overall Pearson r = 0.9892** against human judgment (attributed to GEBench, arXiv:2602.09007, 2026-02). That is wildly out of line with arXiv:2604.25235's ρ = 0.30–0.46. Not fetched, not verified. **Do not cite without checking whether it measures a far narrower construct.**

### 3.11 What this section recommends

1. **Select, do not blend — unless the merge is structural.** Free-text synthesis lost 0/42 and 82% of head-to-heads (§3.6). But *deterministic structured fusion* over a schema beat every selector at lower cost and recovered 41 bugs no candidate had (§3.8). The dividing line is whether the merge operates on **typed fields you can union** or on **prose you ask a model to blend**.
2. **Spend on the selector before the generators.** s\* ≈ 0.567: below it, diversity is a liability. The cheapest large lever is the rubric (+14.8pp for the same judge), then a persona panel (r 0.716 → 0.922 on generative UI), then pairwise/tournament rather than absolute scoring.
3. **Rank pairwise, randomise order, never gate on an absolute VLM score.** 32–34% exact-match agreement, ρ = 0.30–0.46, and judges overconfident on 83% of cases.
4. **Keep candidate generation communication-free.** Any inter-agent chatter measurably collapses the diversity you paid for (CAF 0.803 with communication vs 0.978 without; JSD 0.438 → 0.001 over 10 rounds). Independent voting beat deliberation by ~7pp in the one clean head-to-head.
5. **Use debate as a detector, never as a merger.** +27.4pp F1 for detection; −1.6 to −15.5pp for generation. The critic must be separately grounded — *"self-verification with identical tools failed entirely."*
6. **Prefer executable criteria over judged ones wherever one exists.** ρ = 0.96 for an interaction-trace metric vs 0.71 for the MLLM judge on generated UIs; repair-lift as the criterion in UXBench.
7. **Build in abstention.** Structured merge tools abstain on 20–90% of conflicts; LLMs abstain on none. Unanimity-plus-confidence auto-accept gated 47% of a dataset at 97.87% accuracy, routing the rest out — disagreement is a usable routing signal.
8. **Raise temperature and heterogeneity if any deliberative step exists.** T = 0.1 produces biased consensus within 1–2 rounds; T = 0.8–1.4 is robust. Model heterogeneity is the repeatedly-measured mitigation.

**Evidence-quality note for this section.** Load-bearing numbers from single-author, non-peer-reviewed preprints with small N: arXiv:2607.01600 (N=30/cell), arXiv:2608.02827 (50 runs / 148 samples), arXiv:2605.30802 (1,189 questions, largest of these), arXiv:2606.07941, arXiv:2606.22329, arXiv:2607.00871. Peer-reviewed or competition-validated, and therefore weightier: arXiv:2508.17536 and arXiv:2506.19248 (NeurIPS 2025 Spotlights), arXiv:2502.00674 and arXiv:2406.04692 (ICLR 2025), arXiv:2311.17371 (ICML 2024), arXiv:2305.19118 (EMNLP 2024), arXiv:2310.01798 (ICLR 2024), arXiv:2605.01566 (ACL 2026 SRW), arXiv:2608.02827 (ICML 2026 poster), arXiv:2607.21946 (ICML 2026 competition winner).

**Numbers that should not be quoted:** the bias percentages attributed to Zheng et al. 2023 (10–15pp position, 15–30pp verbosity, 10–25% self-preference); the "+15% medical QA" figure attributed to Smit et al.; the N at which best-of-N true reward peaks in Khalaf et al.; UIClip's and UICrit's effect sizes; GEBench's r = 0.9892; Huang et al.'s per-benchmark self-correction degradation figures; Cho et al.'s herding magnitudes.

---

## 4. What not to parallelize

### 4.1 The one claim both former antagonists now agree on

Serialize **writes**.

Cognition's ["Don't Build Multi-Agents"](https://cognition.com/blog/dont-build-multi-agents) (Walden Yan, 2025-06-12) is the most-cited source in the entire "don't parallelize" literature and contains **no experiment, no benchmark, and no numbers**. **[P]** Its two principles: *"Share context, and share full agent traces, not just individual messages"* and *"Actions carry implicit decisions, and conflicting decisions carry bad results."* The illustrative failure: one subagent builds a Super Mario background, another builds a mismatched bird, and the joining agent inherits *"the undesirable task of combining these two miscommunications."* Importantly, Yan reports the failure **persists even with full context sharing**, because the subagents work from *"conflicting assumptions not prescribed upfront."*

Cognition then reversed position in ["Multi-Agents: What's Actually Working"](https://cognition.com/blog/multi-agents-working) (2026-04-22) — *"A lot has changed since then."* The new load-bearing principle: **[P]**

> "multi-agent systems work best today when writes stay single-threaded and the additional agents contribute intelligence rather than actions."

What they report still failing: parallel-writer swarms — *"Most of the sexy ideas in that space still don't see meaningful adoption"*; unstructured swarms are *"mostly a distraction."*

Two points worth flagging that the 2026 post does not reconcile:

- It reports that **clean-context reviewers outperform context-sharing reviewers**, attributed to reduced context rot and forced deeper reasoning. That **directly contradicts Principle 1 of the 2025 post.** Anthropic's Bun migration independently arrived at the same practice: reviewers are given *"only the diff."*
- The widely-circulated "the AI giants completely disagree about multi-agent" framing is, as of April 2026, **stale.** Cognition now endorses parallel readers/critics and rejects parallel writers, which is close to Anthropic's orchestrator-worker shape (subagents read; the lead writes).

Cognition's only numbers: a dedicated review agent *"catches an average of 2 bugs per PR, of which roughly 58% are severe."* **[M-V]** Their "~8x enterprise usage growth" is a business metric. **[V]**

### 4.2 Sequentially-dependent reasoning, at matched compute

Anthropic's own ["When to use multi-agent systems (and when not to)"](https://claude.com/blog/building-multi-agent-systems-when-and-how-to-use-them) (2026-01-23) names the unsuitable classes: **sequential phases of the same work** (planning → implementation → testing); **tightly coupled components requiring constant synchronization**; **work sharing significant state dependencies.** And, unusually candidly: *"teams invest months building elaborate multi-agent architectures only to discover that improved prompting on a single agent achieved equivalent results."* **[V]**

The measured version is Tran & Kiela (Stanford / Contextual AI), ["Single-Agent LLMs Outperform Multi-Agent Systems on Multi-Hop Reasoning Under Equal Thinking Token Budgets"](https://arxiv.org/abs/2604.02460), arXiv:2604.02460, 2026-04-02 (rev 2026-04-11). **[M]** It attacks the central confound directly:

> "Recent work reports strong performance from multi-agent LLM systems (MAS), but these gains are often confounded by increased test-time computation. When computation is normalized, single-agent systems (SAS) can match or outperform MAS."

Grounded theoretically in the Data Processing Inequality — each agent handoff is a lossy channel. Tested on Qwen3, DeepSeek-R1-Distill-Llama, Gemini 2.5. They also name when MAS *does* win, which is the honest part: *"when a single agent's effective context utilization is degraded, or when more compute is expended."* A separate methodological finding deserves its own flag: they report *"significant artifacts in API-based budget control (particularly in Gemini 2.5)"* plus benchmark limitations that **artificially inflate multi-agent advantages.**

Independent convergence: OneFlow — Xu et al., ["Rethinking the Value of Multi-Agent Workflow: A Strong Single Agent Baseline"](https://arxiv.org/html/2601.12307v1), arXiv:2601.12307, January 2026. **[M]** Single-agent matched or slightly beat multi-agent workflows on HumanEval (92.1 vs 91.6), MBPP (81.4 vs 81.1), GSM8K (93.3 vs 93.0), MATH (54.1 vs 53.4), HotpotQA (73.5 vs 73.5), DROP (81.7 vs 81.1) — **at 10–38% lower cost per task** (GSM8K $0.387 vs $0.623; MATH $0.677 vs $0.819; HumanEval $0.020 vs $0.026).

**Read OneFlow's accuracy claim as "no measurable difference," not as a single-agent win** — every delta is 0.7 points or less, far inside Anthropic's 3-point noise floor. The **cost** figures survive that objection and are the real finding. The mechanism is KV-cache reuse: *"a single agent can reuse a shared KV cache across agent interactions, retaining context without additional prefill cost."*

### 4.3 Fan-out onto a shared, undifferentiated work surface

Anthropic's ["Building a C compiler with a team of parallel Claudes"](https://www.anthropic.com/engineering/building-c-compiler) (2026-02-05) is the cleanest documented instance. **16 agents**, ~**2,000 Claude Code sessions**, two weeks, **2B input / 140M output tokens**, **just under $20,000**, producing a 100,000-line compiler at **99% pass rate** on most compiler test suites. **[M-V]**

The failure, verbatim: when compiling the Linux kernel, *"every agent would hit the same bug, fix that bug, and then overwrite each other's changes."* Parallelism produced **100% duplicated work** until the work was partitioned using GCC as an oracle so *"each agent work in parallel, fixing different bugs in different files."* Coordination was crude — a `current_tasks/` directory as a lock plus git merge-conflict resolution.

Generalization: fan-out requires a **partition function**, not just capacity. Absent one, N agents converge on the same highest-salience defect.

### 4.4 Integration and synthesis of distributed state

This is the 2026 reframing, and it is better supported than the "context fragmentation" story. Christopher Meiklejohn's synthesis (["Wave 2 (Why It Breaks)"](https://christophermeiklejohn.com/ai/agents/mas-series/2026/04/27/mas-series-04-wave-two.html), 2026-04-27) states it well **[S]**: wave 1 assumed multi-agent failures were *coordination* problems; wave 2 evidence shows agents cannot *synthesize* distributed information regardless of how well message-passing works. Better protocols do not fix an integration deficit.

The measurement is Silo-Bench — Zhang et al., arXiv:2603.01045, 2026-03-01 (rev 2026-04-13), ACL 2026 Main. **30 algorithmic tasks, 54 configurations, 1,620 experiments.** **[M]**

> "agents spontaneously form task-appropriate coordination topologies and exchange information actively, yet systematically fail to synthesize distributed state into correct answers. The failure is localized to the reasoning-integration stage where agents often acquire sufficient information but cannot integrate it. This coordination overhead compounds with scale, eventually eliminating parallelization gains entirely."

Relative Coordination Cost (performance lost to coordination):

| Agents | Level I | Level II | Level III |
|---|---|---|---|
| N = 2 | 15.2% | 31.1% | 48.8% |
| N = 50 | 45.9% | 80.0% | **100%** |
| N = 100 | 50% | 100% | 100% |

- Level-III tasks reach **zero success at N ≥ 50**; Level-I stays above 40% even at 100 agents.
- The Communication-Reasoning Gap, quantified: DeepSeek-V3.1 Level-I scored **88.0% Partial Correctness vs 62.0% Success — a 26-point gap.**
- Failure distribution: premature submission **37.2%**, consensus failure **29.9%**, computation error **28.6%**.
- Token blowup: at N=100, **1,093.8 tokens per round vs 12.1 at N=2 — 90x** — while success fell **61.2% → 18.1%**. That is the clearest negative-returns measurement in the literature.

**Scope caveat, important for us:** Silo-Bench deliberately *splits* information across agents so the task *requires* synthesizing distributed state. That is the hardest possible case for parallelism and is **not** the same shape as generating several independent design directions. Do not over-generalize it.

### 4.5 Unstructured peer collaboration and self-organization

Mieczkowski, Collins, Sucholutsky, Vélez, Griffiths, ["Language Model Teams as Distributed Systems"](https://arxiv.org/html/2603.12229v1), arXiv:2603.12229, 2026-03-13 — the best-controlled Amdahl study available. Three coding tasks, 20 subtasks each, at three engineered parallelizable fractions. **[M]**

| Condition | Amdahl p | Measured speedup at 5 agents (Claude) |
|---|---|---|
| Parallel | 0.9 | **~3.35x** |
| Mixed | 0.5 | **~1.30x** |
| Serial | 0.2 | **~0.96x** (slower than solo) |

- *"Speedup remained below Amdahl bounds even in parallel conditions"* — real overhead is strictly worse than theory.
- **Preassigned teams: median speedup 1.36x. Decentralized teams: 0.88x** — self-organization was **net negative** versus a single agent.
- Message count vs team size **r = 0.483 (p<0.001)**; token cost vs team size **ρ = 0.40 (p<0.001)**.
- Decentralized teams showed a **median token multiplier 1.17x higher than their speedup** — you paid 17% more than the time you bought, before counting the sub-1.0 cases.

Nobody has shown a benchmark where **unstructured peer collaboration among identical agents** beats one agent at matched compute.

### 4.6 The multi-agent failure taxonomy, and a citation error to avoid

Cemri, Pan, Yang, Zhu et al. (UC Berkeley et al.), ["Why Do Multi-Agent LLM Systems Fail?"](https://arxiv.org/abs/2503.13657), arXiv:2503.13657 (v1 2025-03-17, v3 2025-10-26, NeurIPS 2025). **1,600+ annotated traces across 7 frameworks**, Cohen's κ = **0.88**, 14 failure modes. Observed failure rates **41% to 86.7%**. **[M]** Opening line: *"Despite enthusiasm for Multi-Agent LLM Systems (MAS), their performance gains on popular benchmarks are often minimal."*

Per-mode frequencies from v3:

| Category | Mode | Freq |
|---|---|---|
| Specification | Disobey task specification | 11.8% |
| | Disobey role specification | 1.5% |
| | **Step repetition** | **15.7%** |
| | Loss of conversation history | 2.80% |
| | **Unaware of termination conditions** | **12.4%** |
| Inter-agent | Conversation reset | 2.20% |
| | Fail to ask for clarification | 6.80% |
| | Task derailment | 7.40% |
| | Information withholding | **0.85%** |
| | Ignored other agent's input | 1.90% |
| | **Reasoning-action mismatch** | **13.2%** |
| Verification | Premature termination | 6.20% |
| | No or incomplete verification | 8.20% |
| | Incorrect verification | 9.10% |

**Two things to flag.**

First, the universally-repeated "**42% specification / 37% coordination / 21% verification**" split does **not** reconcile with v3's per-mode figures, which sum to roughly **44 / 32 / 24**. The 42/37/21 numbers appear to come from v1 (March 2025) and were never updated as secondary sources kept citing them. Anyone quoting 42/37/21 in 2026 is quoting a superseded version.

Second, and more substantively: **MAST's data does not support the popular "context fragmentation / conflicting implicit decisions" story as the dominant failure.** Information withholding — the most literal form of context fragmentation — is the **rarest mode at 0.85%**; ignored-other-agent's-input is **1.90%**. The top three are step repetition (15.7%), reasoning-action mismatch (13.2%), and unaware-of-termination (12.4%). Cognition's argument is plausible and influential, but MAST is not its evidence base.

MAST's own interventions on ChatDev: role-specification refinement **+9.4%** success, high-level task verification **+15.6%** — both below what would close the gap, and the paper explicitly says tactical fixes are insufficient. A separate 2026 critique notes MAST is design-time and post-hoc and *"does not provide a real-time mapping mechanism from observable signals to failure categories."*

### 4.7 Where parallelism cost more than it saved

1. **Anthropic's own harness comparison** — ["Harness design for long-running application development"](https://www.anthropic.com/engineering/harness-design-long-running-apps), 2026-03-24. **[M-V]** Same class of task:

   | Configuration | Wall-clock | Cost |
   |---|---|---|
   | Solo run (single agent) | **20 min** | **$9** |
   | Full multi-agent harness v1 | **6 h** | **$200** |
   | DAW harness v2 | **3 h 50 m** | **$124.70** |
   | (planner agent alone) | 4.7 min | $0.46 |

   **~18x slower wall-clock, ~22x more expensive**, justified explicitly on quality not speed. The orchestration is sequential — planner → generator → evaluator with sprint contracts and QA gates as hard serialization points. Their judgment: the evaluator *"is worth the cost when the task sits beyond what the current model does reliably solo."* Note the direction: Anthropic's own 2026 posts show multi-agent harnesses being slower and dearer than solo, which is the opposite framing from the June 2025 post's "cut research time by up to 90%."

2. **The Bun Zig→Rust migration**, the largest publicly documented parallel run. Per ["How Anthropic runs large-scale code migrations with Claude Code"](https://claude.com/blog/ai-code-migration) **[M-V]**: **a million lines in under two weeks**, **5.9B uncached input + 690M output tokens**, **~$165,000**, 100% of the existing test suite passing in CI before merge, **19 regressions** surfaced after merge. Peak **64 agents in parallel**, four git worktrees, **6,502 commits** (last figures via secondary write-ups).

   The critique — Luka Kladarić, ["Merged at the Speed of AI"](https://chaosguru.substack.com/p/merged-at-the-speed-of-ai), 2026-07-13 **[M]** on the defect data, **[P]** on the argument — is the strongest "parallelism did not remove the bottleneck" postmortem available. The 19 regressions included use-after-free in async handoffs, unwrap panics on valid input, and process-killing panics replacing string returns. **The test suite contained 1.38 million assertions across ~60,000 tests and caught none of them.** Core line: *"Generation is now approximately free. The gap is now approximately the whole job."* Contrast case offered: Ladybird's engine port succeeded using byte-for-byte equivalence verification with lockstep execution, not test-suite passage.

3. **Silo-Bench at N=100**: 90x tokens per round, success 61.2% → 18.1% (§4.4).

4. **Mieczkowski et al.**: 0.96x on serial-structured tasks; 0.88x decentralized (§4.5).

5. **Measured subagent fan-out**: 2.6x–5.9x tokens, never faster (§6.2).

### 4.8 Corollary: don't over-orchestrate procedural work either

Dennis, Diamond, Patil, Shabahang, Guo, ["In-Context Prompting Obsoletes Agent Orchestration for Procedural Tasks"](https://arxiv.org/abs/2604.27891), arXiv:2604.27891, 2026-04-30 (rev 2026-05-05). **[M]**, with caveats. Claim: *"for procedural tasks, this architecture is dominated by a simpler alternative: putting the entire procedure in the system prompt and letting the model self-orchestrate."*

200 conversations per condition across travel booking, Zoom support, insurance claims. In-context quality **4.53–5.00/5** vs LangGraph orchestration **4.17–4.84/5**. Failure rates: travel **11.5% vs 24%**; Zoom **0.5% vs 9%**; insurance **5% vs 17%**.

Caveats: LLM-as-judge scoring across five criteria (so it inherits §3's judge reliability problems), the title overclaims well beyond "procedural tasks," and the quality deltas are small relative to the failure-rate deltas.

---

## 5. Frameworks and tooling

**Method note.** Everything here comes from primary sources: official docs, the authenticated GitHub REST API (so issue numbers, titles, dates and states are verbatim as of 2026-08-08), arXiv, and vendor engineering blogs. The AI-generated SEO domains that dominate search results for these queries are deliberately excluded. Companion files in this directory carry the long-form version of some of this material (`2026-08-08-parallel-agents-frameworks.md`, `2026-08-08-protocol-concurrency-mcp-a2a.md`); this section is self-contained.

### 5.0 The finding that should frame this section

**The industry solved durability for agents in 2025–2026 and has not solved concurrency.** Journaling an LLM call so a crashed run resumes is a settled, boring pattern implemented the same way by every vendor. What is *not* solved — and what generates open, unfixed bugs across essentially every framework and substrate examined — is **concurrent fan-out ordering diverging between first execution and replay**, and **concurrent writes to shared state**. All rows below verified directly against GitHub, states as of 2026-08-08:

| Project | Issue | Title (abbreviated) | Opened | State |
|---|---|---|---|---|
| LangGraph | #8382 | DeltaChannel replay order diverges from live execution order for parallel-superstep writes | 2026-07-19 | **open** |
| LangGraph | #8115 | Race condition in `PregelLoop.put_writes()` causes silent checkpoint data loss | 2026-06-17 | **open** |
| LangGraph | #6446 | InvalidUpdateError when using parallel subgraphs with shared state keys | 2025-11-14 | **open** |
| Temporal Python | #1578 | non determinism when using `asyncio.gather` with local activities | 2026-06-04 | **open** |
| Temporal TS | #1744 | NDE replaying nested promises | 2025-07-15 | **open >12 months** |
| Google ADK | #5455 | `/run_sse` stream stays open when a `ParallelAgent` branch has no terminal event | 2026-04-23 | **open** |
| Google ADK | #5721 | BaseToolset caches prefixed tools by a single invocation ID, breaking multi-agent concurrency | 2026-05-16 | **open** |
| MS Agent Framework | #7555 | Opt-in asynchronous (dataflow) execution — per-edge firing without the superstep barrier | 2026-08-07 | **open** |
| CrewAI | #6417 | Async tasks receive empty context due to `last_sync_output` truncation | 2026-07-01 | **open** |
| Inngest AgentKit | #325 | Duplicate step ID detected across parallel chains | 2026-07-24 | **open** |
| MCP Python SDK | #3060 | Concurrent requests with duplicate JSON-RPC ids cross-wire responses | 2026-07-03 | **open** |
| MCP Java SDK | #875 | `StdioClientTransport.sendMessage()` fails with concurrent calls (unicast sink race) | 2026-03-20 | **open** |
| Mastra | #12029 | Context Pollution Between Concurrent Workflow Runs Using `.foreach()` | 2026-01-16 | closed 2026-02-18 |
| OpenAI Agents SDK | #3820 | `OpenAIConversationsSession` can split history during concurrent lazy initialization | 2026-07-12 | closed |

A second cross-cutting observation: **every framework independently converged on the same parallelism primitive — context isolation with a summary-only return channel.** Claude Agent SDK subagents, Letta subagents, ADK `ParallelAgent` branches and MAF concurrent participants all use a fresh context per worker, no shared conversation history, and only the final message returning to the parent. **[P]** — well-evidenced by convergence, but nobody has published a controlled comparison against shared-context alternatives.

### 5.1 What each verified framework genuinely solves for parallelism

**LangGraph** — the only framework I found that *enforces* a concurrency discipline at runtime rather than documenting one. From the [graph API docs](https://docs.langchain.com/oss/python/langgraph/use-graph-api) **[V]**, but these are mechanical semantics:

> "LangGraph executes nodes within supersteps, meaning that while parallel branches are executed in parallel, the entire superstep is **transactional**. If any of these branches raises an exception, **none** of the updates are applied to the state (the entire superstep errors)."
> "When nodes execute in parallel, only one node can use `Overwrite` on the same state key in a given super-step. If multiple nodes attempt to overwrite the same key in the same super-step, an `InvalidUpdateError` will be raised."

Genuinely solved: **single-writer-per-state-key, enforced by exception.** Per-key reducers make the merge policy explicit rather than implicit. The `Send` API gives dynamic fan-out for map-reduce, and `max_concurrency` caps parallel tasks per invocation. On resume, *"results from successful nodes within a superstep are saved, and don't repeat when resumed."*

Walls: (a) the default reducer is last-write-wins, which is **silently wrong** under fan-out for any key two branches might touch — you must annotate every such field or you get a lost update with no error; (b) superstep all-or-nothing means one failed branch discards its siblings' updates for that superstep, mitigated but not eliminated by a checkpointer; (c) documented concurrency anomalies exist in its tool layer — Khan ([arXiv:2606.17182](https://arxiv.org/abs/2606.17182)) validated tool-effect reordering in LangGraph's `ToolNode` live across three model families (§2.1); (d) STORM's measured result (§2.5) used a LangGraph-adjacent worktree baseline that scored *below* a single agent on one benchmark.

At the platform layer, LangGraph documents four **double-texting** strategies for concurrent runs on the same thread — `enqueue`, `interrupt`, `reject`, `rollback`. I verified only enqueue's semantics: *"Enqueue is the default double texting (multi-tasking) strategy when creating runs in the Agent Server"*, which *"adds the interruptions to a queue and executes them in the order they are received."* **[V]** That is serialisation-by-default on a thread — the framework choosing single-writer discipline for you. I did not verify the other three and do not describe them.

**Microsoft Agent Framework 1.0** — [orchestration docs](https://learn.microsoft.com/en-us/agent-framework/workflows/orchestrations/) **[V]**. Five patterns (sequential, concurrent, group chat, handoff, magentic) reached "stable in both SDKs"; magentic derives from AutoGen's Magentic-One. All patterns support streaming, checkpointing, human-in-the-loop approvals, and pause/resume for long-running workflows. Genuinely solved: a named, stable vocabulary plus checkpoint/resume as a first-class primitive rather than an add-on. I found **no measured evaluation** of any of these patterns from Microsoft or a third party — the accompanying [Azure Architecture Center guidance](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/ai-agent-design-patterns) (2026-02-12, updated 2026-05-12) is prescriptive and unusually candid about costs (§1.1) but contains no numbers.

**OpenAI Agents SDK** — [multi-agent docs](https://openai.github.io/openai-agents-python/multi_agent/) **[V]**. Two orchestration modes: *agents-as-tools* (`Agent.as_tool()`, manager keeps control) for when *"you want one agent to own the final answer, combine outputs from multiple specialists, or enforce shared SDK guardrails in one place"*; and *handoffs* (the specialist becomes the active agent) for when *"routing itself is part of the workflow."* Parallelism is deliberately un-abstracted: *"Running multiple agents in parallel, e.g. via Python primitives like `asyncio.gather`. This is useful for speed when you have multiple tasks that don't depend on each other."*

The framing is worth noting because it is the opposite of most vendor positioning: the docs argue code-based orchestration *"makes tasks more deterministic and predictable, in terms of speed, cost and performance"* than LLM-driven orchestration. **The SDK's answer to parallelism is "use the language's concurrency primitives," which means it provides no state-merge discipline at all** — every hazard in §2 is yours to handle.

**Anthropic Claude Agent SDK / Claude Code** — the most developed *isolation* story of any framework, covered in detail in §2.4: per-subagent `isolation: worktree`, `.worktreeinclude` for gitignored files, `git worktree lock` while an agent is live, and three harness-level enforcement checks that block file edits into the main checkout, block Bash working directories resolving there, and block `git -C` / `--git-dir` / `GIT_DIR` / `GIT_WORK_TREE` / `cd`-then-git escapes. **[V]** Genuinely solved: structural prevention of the cross-agent clobber, rather than a prompt asking agents to behave.

Walls, all reproduced bug reports rather than opinion: `index.lock` contention destroying work at 10+ parallel agents (**8/13 failed**, issue [#55724](https://github.com/anthropics/claude-code/issues/55724)); `config.lock` collisions at worktree *creation* (**2/3 failed**, [#47266](https://github.com/anthropics/claude-code/issues/47266)); submodule worktrees landing in `.git/modules/` outside permission scope ([#42732](https://github.com/anthropics/claude-code/issues/42732)). All three closed as duplicate or not-planned. Also documented self-limitations: the local sandbox's default read scope *"still allows reading credential files such as `~/.aws/credentials` and `~/.ssh/`"*, and no latency or overhead figures are published for it at all.

Additional verified detail on the four above:

- **LangGraph #8382** (2026-07-19, open) is the deepest artifact anywhere on parallel replay determinism, and its root cause is a genuine two-sorts mismatch. Live execution sorts tasks by path (*"sort tasks on path, to ensure deterministic order for update application"*, `_algo.py:256`) because *"completion order is not deterministic for genuinely parallel tasks."* Replay sorts each checkpoint's writes by `(task_id, idx)` — *"and this is the documented cross-backend contract, not a one-off slip."* The consequence: *"silently reordered channel state… where the wrongly-reordered replay becomes the new base that subsequent writes build on."* The reporter's own framing is the sharpest sentence in this whole report: reducers are documented as needing to be *"batching-invariant"* but *"nothing requires them to be **order**-invariant, and the built-in example in the docstring / tests (list accumulation via `extend`/`append`) is manifestly order-sensitive. So this isn't a reducer-authoring mistake, it's the stored replay order not matching the live order."* **[M]** Note this is the same conceptual failure as batch-invariance in LLM inference (§7.1), one layer up the stack: an operation correct under any single ordering is not correct when two orderings disagree.
- **LangGraph #8115** (2026-06-17, open) supplies a deterministic reproduction harness — 4 concurrent threads, 30 trials, `threading.Barrier` to force simultaneous reads — showing pending writes lost through read-filter-reassign on a shared list. **[M]**
- **MAF's wall is its own barrier model.** `AddFanOutEdge(start, […])` pairs with **`AddFanInBarrierEdge([…], aggregate)`** — note the word *barrier*. Issue **#7555** (2026-08-07, filed the day before this research, open) is users asking for *"per-edge firing without the superstep barrier"*, because a fan-out's latency is the slowest branch and downstream work cannot start on early results. Microsoft markets the determinism (*"deterministic, repeatable processes"*); #7555 is users asking to buy it back. Also note `intermediate_output_from=[…]` is required to surface individual participants' outputs at all — by default only the aggregator's terminal output is emitted. **[V]/[M]**
- **AutoGen is effectively in maintenance.** `microsoft/autogen` is not archived but **last pushed 2026-04-15** (~4 months stale, 60,312 stars); `ag2ai/ag2`, the community fork, was pushed 2026-08-08 (4,842 stars, 29 open issues). MAF 1.0 shipped **2026-04-03** for Python and .NET. **I could not find a 2026 primary Microsoft source on the fate of AutoGen 0.4's distributed/gRPC actor runtime — flagging as a gap.**
- **OpenAI Agents SDK health is genuinely notable: 28,490 stars and 21 open issues**, versus LangGraph's 673 and CrewAI's 770. The cleanest available signal of a tightly-scoped, actively-triaged project. Its parallel-safety gap is at the *session* layer (#3820), not the run layer.

### 5.2 The rest of the field: ADK, Mastra, PydanticAI, Letta, Symphony, Ray, Dapr

**Google ADK: `ParallelAgent` is deprecated.** This is a significant, under-reported 2026 development. Verbatim from `src/google/adk/agents/parallel_agent.py`:

```python
@deprecated(
    'ParallelAgent is deprecated in favor of Workflow and will be removed in'
    ' a future version. Workflow cannot yet be used as an LlmAgent sub-agent.'
)
```

`_run_live_impl()` raises `NotImplementedError` — live mode unsupported. **Any 2025-era advice recommending ADK for its built-in `ParallelAgent` is now stale, and the replacement is not yet composable as an `LlmAgent` sub-agent.** The docs are explicit about what it never did: *"There is **no** automatic sharing of conversation history or state between these branches during execution"*, and *"you'd need to manage concurrent access to this shared context carefully (e.g., using locks) to avoid race conditions."* **[V]**

ADK's wall is the best production postmortem in this section. **#5455** (2026-04-23, open) reports that with `google-adk==1.31.1` + LiteLLM in SSE streaming mode, one leaf of a `ParallelAgent` stops emitting events *"without emitting a final event … and without any exception appearing in the pod stdout"*, so *"the parent `ParallelAgent` never completes, the enclosing `SequentialAgent` never advances, and the `/run_sse` HTTP stream remains open."* Frequency: **4 occurrences in ~3h20m of production traffic**, with sibling branches completing normally. **[M]** The companion issue **#5465** diagnoses the mechanism exactly: if the model backend *"stops emitting chunks without closing the TCP connection"*, `__anext__()` awaits forever — *"no exception, no `StopAsyncIteration`"* — and the shared `queue.get()` in the merge loop blocks indefinitely. Proposed fix: a per-branch `branch_idle_timeout_secs`.

**This is the canonical parallel-agent fan-in wall, and it generalises far beyond ADK: one silently stalled branch hangs the entire join, with no error anywhere. Any barrier-based fan-in over streaming model calls has this shape unless it has per-branch idle timeouts.**

**Mastra** — `.parallel()` executes steps simultaneously with **no configurable concurrency limit**; `.foreach()` takes `concurrency` (default **1**, i.e. sequential). Both are synchronisation points, and *"if any parallel step throws an error, the entire parallel block fails."* **[V]** Its wall was a data-integrity race: **#12029** (2026-01-16, closed 2026-02-18) — *"input data from one workflow run incorrectly appears in agent/step executions belonging to **different** workflow runs. This is a **data integrity bug** that causes workflows to silently process wrong data."* Diagnostic detail worth noting: *"Multiple spans from different workflow runs share the same `parentSpanId`"* — **the trace corruption and the data corruption were the same bug**, which is a direct bridge to §7.5.

Mastra issue **#9395** is the most useful practitioner critique found, because it indicts the whole category rather than one vendor **[P]**: *"I am working on a basic RAG workflow… It's not good, but good news is that it's worse without Mastra."* On nested `foreach`, *"It's just super hard to answer by reading the code."* And the generalisation: *"This is not actually specific to Mastra: LangGraph will use a reducer system, so parallel computations are kinda implicit and you need to figure a proper reducer… Rivet has no idea that yeah, nodes can either output arrays OR trigger parallel computations and is dead ambiguous about it. And the list goes on."* **His diagnosis is correct and generalises: most workflow DSLs conflate "a step that returns an array" with "a step that fans out", and give no visible cardinality.**

**PydanticAI** builds no durable engine of its own — it integrates four (**Temporal, DBOS, Prefect, Restate**), co-maintained with the vendor teams, plus external Kitaru and Apache Airflow integrations. **[V]** It is also the only framework found with a first-class *deterministic test model* story rather than a cassette story: `TestModel` (calls all tools, returns plain or structured output), `FunctionModel`, `capture_run_messages`, and `ALLOW_MODEL_REQUESTS=False` to block accidental real calls globally. Its docs contain **no** record/replay of real responses.

**Letta has the weakest parallelism story of any framework examined.** Subagents launch in a subprocess, and *"**By default, launching a subagent blocks**: the subagent tool does not return until the subagent finishes."* Background mode is opt-in with a completion notification injected into the conversation. No fan-out primitive, no join. No dates or versions in the docs. **[V]**

**OpenAI Symphony is the clearest genuinely new 2026 entrant.** Created **2026-02-26**, Apache-2.0, **26,482 stars**, last push 2026-07-24. It is **spec-first** — the primary recommended adoption path is handing `SPEC.md` to a coding agent — with an Elixir reference implementation. README carries a warning: *"Symphony is a low-key engineering preview for testing in trusted environments."* The parallelism model, verbatim from `SPEC.md`: *"It isolates agent execution in per-issue workspaces so agent commands run only inside per-issue workspace directories"*; goals include *"dispatch work with **bounded concurrency**"* and *"Create **deterministic per-issue workspaces** and preserve them across runs"*; runtime state carries `max_concurrent_agents`, a `running` map and a `claimed` set. **[V]**

The architectural choice worth flagging: *"Support tracker/filesystem-driven restart recovery without requiring a persistent database; **exact in-memory scheduler state is not restored**."* **Symphony is bounded-concurrency dispatch with filesystem isolation and a claim set — deliberately NOT event-sourced replay.** Parallel safety comes from the same mechanism as git worktrees, not from a journal. Contrast directly with §5.3.

**Ray / Ray Serve — the honest framing: Ray solves parallelism and solves nothing for reproducibility.** No journal, no replay-from-history, no workflow versioning, no determinism enforcement. Verbatim: *"**Tasks are assumed to be deterministic and idempotent. Thus, by default, objects created by actor tasks are not reconstructable**"*, and *"By default, Ray will not retry tasks upon exceptions thrown by application code."* **[V]** An LLM-calling task re-executed by Ray silently re-samples the model.

What it does solve is scale, and it has the only published linear-scaling numbers for many parallel agents. Moritz, Hegde, Griggs, Tang (Anyscale), ["Massively Parallel Agentic Simulations with Ray"](https://www.anyscale.com/blog/massively-parallel-agentic-simulations-with-ray), **2025-09-10** **[M]** — vLLM or SGLang as Ray actors (one per node), agent executions as Ray tasks, **64–128 agents per inference engine at temperature 0.7**:

| Nodes | CPUs | Wall time |
|---|---|---|
| 8 | 1,024 | **2h 31m** |
| 4 | 512 | 5h 09m |
| 2 | 256 | 10h 21m |

*"scales linearly with the number of CPUs."* Task quality on a 5,500-case CPython dataset: Qwen3-235B **46.0% pass, 50.8% with 3 rollouts**; Qwen3-Coder-30B **36.1% → 49.9%**. **Currency flag: this is the newest measured many-parallel-agents scaling write-up I could find — September 2025, not 2026.**

Two observations the post does not make. First, **the linear scaling is the empirical rebuttal to "parallel agents are hard to scale" — scheduling is not the hard part.** Second, the single→3-rollout gain is best-of-N buying accuracy, and it runs at temperature 0.7, so **it is fundamentally incompatible with reproducible replay. Parallel sampling buys accuracy by spending determinism.** Nobody states this trade-off explicitly and it is the real tension between Ray and §5.3.

Note also a live, dated vendor disagreement: Anyscale (2026-05-07) recommends LangGraph checkpointers for production durability; Restate (2026-06-15) argues checkpointing *"is not production-grade durable execution"* and names LangGraph specifically. Five weeks apart.

**Dapr Agents reached GA 2026-03-23** (CNCF announcement, product of a *"yearlong collaboration between NVIDIA, the Dapr open source community, and end users"*). Schedule slipped materially — the repo README still advertises "Expected Stable Status: Q4 2025." **[V]** It carries the **strictest documented determinism list of any product examined**: forbidden in workflow code are random numbers, UUIDs via standard methods, current time via system calls, **environment variable access**, network calls, file-system operations, and **global variable access**; workflows *"must never schedule background threads."* Because Dapr Workflow is built on virtual actors (turn-based, one message at a time per instance), you get free horizontal scale-out *across* agents and essentially no intra-agent concurrency without going through the workflow engine. **[P] inference from documented constraints.**

Adoption is the caveat: **735 stars, 22 open issues** — the smallest of any framework here, below even Inngest AgentKit. **I found no Dapr Agents issues about non-determinism errors; given the adoption numbers, low usage volume is a more parsimonious explanation than robustness, and the absence should not be presented as evidence of quality.** Its two open concurrency-adjacent issues are #520 (*"Workflow monitor throws 'actor is closed' error during active DurableAgent execution"*) and #707 (*"Second `register_routes`/`subscribe` call **silently** skips pub/sub registration"*).

### 5.3 Durable execution: "journaling frees you from determinism" is false for every product examined

This is the section I previously could not verify. The corrected headline finding:

| Substrate | Orchestration code must be deterministic? | Enforcement | Named error | Parallel primitive |
|---|---|---|---|---|
| **Temporal** | **Yes** | Sandbox: TS patches `Date.now()`/`Math.random()`; Python module-reload | non-determinism error → workflow task failure | `Promise.all` / `asyncio.gather` — **open ordering bugs** |
| **Restate** | **Yes** (contra its positioning) | **No sandbox** — developer discipline + checklist | **RT0016 journal mismatch** | `RestatePromise.all/any/race` — **native `Promise.all` banned** |
| **DBOS** | **Yes** | Convention + docs only | not documented | `start_workflow` handles; `asyncio.gather` over steps started "in deterministic order" |
| **Inngest** | **Partly** — identity is `hash(step name)+index` | None | "Duplicate step ID … detected across parallel chains" | unawaited `step.run()` + `Promise.all`; **4MB / 1000-step ceiling** |
| **Dapr** | **Yes** — strictest documented list | None; versioning framework | not surfaced | fan-out/fan-in tasks; actors serialize per-instance |
| **Ray** | **Assumed, not required, not checked** | None | None — retries silently re-sample | Ray tasks + actors |

**Temporal.** *"you must take care to ensure that any time your Workflow code is executed it makes the same Workflow API calls in the same sequence, given the same input."* Non-deterministic work goes in Activities. On replay, *"the Commands that are emitted are compared with the existing Event History… The Workflow Execution would fail and return a nondeterminism error."* **[V]** Its own Python sandbox doc is honest: **"The Temporal Workflow Sandbox for Python is not completely isolated, and some libraries can internally mutate state, which can result in breaking determinism."**

Scale is real: **$300M Series D at $5B (2026-02-17), 9.1 trillion lifetime action executions on Temporal Cloud, 1.86 trillion for AI-native companies, 150,000+ actions/second**, named customers including OpenAI. **[V]** Replay 2026 (2026-05-06) shipped Workflow Streams (durable LLM-token streaming), Standalone Activities, External Payload Storage, a Google ADK integration, **OpenAI Agents SDK integration GA (2026-03-23)**, **Worker Versioning GA**, and **Task Queue Priority & Fairness GA**.

The walls are the flagship finding: **`sdk-python` #1578** — *"During first execution, local activity `resolve_activity` jobs arrive in **completion order** (wall-clock timing). During replay, they arrive in **sequence number order**."* Still open after a partial fix. **`sdk-typescript` #1744**, open **over 12 months**: NDE replaying nested promises. **The canonical "run N sub-agents with nested `Promise.all`" shape has an open, unfixed non-determinism bug in the TypeScript SDK.** **[M]**

Two more Temporal findings that are easy to miss and directly relevant. First, **the determinism boundary leaks along read-only paths** — #2023 (2026-04-23, open) *"interceptors-opentelemetry breaks workflow determinism when handleQuery/validateUpdate are called"*, plus #1935 and #1803. **Instrumenting for observability can break the determinism you instrumented to debug.** Second, **the guardrail itself broke**: #1790 reports `Worker.runReplayHistory` — the correct CI practice for catching non-determinism — failing with *"Child workflow id of scheduled event does not match child workflow id of command."* And #2269 (2026-07-29, open) shows language evolution opening new holes: native `Temporal` API in Node 26 / ES2026 is not patched by `overrideGlobals()`.

The agent-developer collision, verbatim from Temporal's forum (2025-08): a user wrote a pandas CSV tool with `@function_tool` and got *"Cannot access `os.path.expanduser` from inside a workflow."* Fix: convert to `@activity.defn` + `activity_as_tool()`. **Every third-party tool function is presumed nondeterministic and must be manually re-homed.** Documented unsupported surface for agents: realtime agents; `LocalShellTool` and `ComputerTool` (*"unsuitable for distributed environments"*); `SQLiteSession` (*"cannot be used (not distributed-safe)"*); activity-based tools get **read-only** context copies. **[V]**

Contested overhead numbers, and I found no counter-benchmark: Pratik Gajjar, ["Temporal — Under the Hood"](https://backend.how/posts/temporal-under-the-hood), 2026-04-05 — 37 Postgres tables, ~145 SQL statements for a 3-activity workflow, **65.6 workflows/s vs an alternative's 1,435.8/s (~20×)**, p50 47 ms, and **~8.5 ms per-activity latency slope**. **[M], but non-neutral (the author favours the alternative), single-author, disclosed AI-assisted, unreplicated.** The ~8.5 ms figure is the decision-relevant one: a 100-step agent loop pays ~0.85 s of pure orchestration overhead — negligible against LLM latency, significant for tight tool loops.

**And a genuine three-way practitioner disagreement in one HN thread** (2026-05-30, 720 points) **[all P]**. In favour, from someone who built at scale: *"In the last two years, we built (with a team of 15, now 100) a billion dollar business on top of Temporal… **Determinism sucks**, you do have to work hard and make everything idempotent… With all the caveats - Temporal is amazing… 100% would adopt again."* Against: *"**We use it heavily and everyone who started on it doing simple scripting/automation all love it, everyone who built real production systems on top of it all hate it.**"* And a third position: *"I see this as Temporal surfacing inherent complexity of the domain in a way that forces the developer to consider it."* Also an escape hatch absent from vendor framing: *"Temporal does have a way to avoid determinism called rainbow deployments… you can just avoid the determinism issue altogether."*

**Restate.** Its positioning implies no determinism constraint; its own error catalogue refutes that. **RT0016**: *"Journal mismatch detected when replaying the invocation: the handler generated a sequence of journal entries… that doesn't exactly match the recorded journal"*, with causes including *"**non-deterministic code patterns such as branching on elapsed time, using random values in context operations, or iterating over unordered data structures**."* Its own agent-authoring skill file carries a mandatory checklist: *"No native randomness, time, or UUID calls"*; *"**Only Restate concurrency combinators**"*; *"Replay tests for any logic changes."* **[V]**

**The parallelism constraint is the sharpest design disagreement in this whole section: native `Promise.all` is banned.** You must use `RestatePromise.all()/.any()/.race()`, because *"Restate logs the order of completion"* whereas native promises *"don't preserve completion order across execution replays, which breaks Restate's fault tolerance guarantees."* **Temporal tries to make `Promise.all` deterministic and has open bugs (#1744); Restate bans the standard-library primitive outright.**

Restate also shipped determinism *bug fixes* in 2026: #4736 (2026-05-14, labelled **release-blocker**) — the seed backing `ctx` random helpers was not persisted, so replays could diverge; fixed by #4750, and **the fix is opt-in in 1.7.0** (#4809). A deterministic simulation testing framework scaffold arrived only in 2026 (#4309). Restate 1.7 (2026-07-07) added **virtual queues** — hierarchical declarative concurrency limits (org 1000 / team 100 / per-user 10), dynamically updatable without restart — with a known limitation one month old: **#5013**, *"a service with 100K queued keys starves few-keyed services."*

The best independent practitioner account is Tiarê Balbi Bonamini, ["Durable Execution: The Replay Determinism Trap"](https://www.tiarebalbi.com/en/blog/durable-execution-replayable-backend-workflows-restate), 2026-05-19 **[P]** — a reproduction where `new Date().toISOString()` outside `ctx.run` diverged after a forced crash, and a clean framing of the vendor split: Temporal *"enforces determinism invisibly"*; Restate *"does not sandbox… leaving determinism enforcement to engineers. This creates a steeper learning curve but clearer visibility into what requires journaling."* His summary rule: *"treat code outside `ctx.run` as deterministic script and code inside as durable journal."*

**DBOS.** The most commonly mis-stated fact in this space: **DBOS also requires deterministic workflow code.** A workflow *"should invoke the same steps with the same inputs in the same order"*; prohibited directly in workflow code are database access, third-party API calls, random number generation, and getting local time. **Anyone choosing DBOS to escape determinism has misread the docs.** **[V]** Genuinely distinctive, and the most interesting recovery primitive in this report: *"you can restart a workflow from a specific step"* (fork), with bulk workflow fork from the Conductor UI added June 2026 — re-run from step 7 with new code.

Its vendor comparison claims **[V]**: *"**>10x Better Latency**"*, checkpoint overhead *"typically takes 1-2ms"* — note DBOS cites Temporal's own blog rather than benchmarking it — and *"**Temporal does not have comparable queueing or flow control abstractions.**"* **That last claim is now STALE: Temporal shipped Task Queue Priority & Fairness GA on 2026-05-06. Do not repeat it.** Its LOC benchmark (2025-03-20) measures code-diff size — DBOS +7 lines vs Temporal >100 lines added/changed on a 110-line reference app — which is a legitimate ergonomics measurement and an illegitimate proxy for anything else. **Also: I found no 2026 documentation for DBOS Cloud time-travel debugging; treat "DBOS has time-travel debugging" as unverified for 2026 and possibly superseded by fork-from-step.** Agent surface is the least developed of the four: `dbos-inc/dbos-openai-agents` has **7 stars, 6 commits**.

**Inngest.** Execution is memoization, not sandboxed replay: *"the SDK uses the **hash of the step name** to look up the result"*, plus the step's index. No sandbox, no global patching — tolerant of code motion between steps, intolerant of step-name changes and collisions. It has **the most explicitly documented parallelism caveats of any vendor** **[V]**:

> "**With optimized parallelism enabled (the default), `Promise.race` waits for all parallel steps to complete before resolving.**"
> "**Steps that run sequentially within different parallel branches may not execute in the order you expect.**"
> "**The losing steps are *not* cancelled and continue to run.**"
> "The total data returned from all steps must be **under 4MB**"; "Functions are also limited to a maximum of **1,000 steps**."

**Those last two are the most concrete parallelism ceiling documented by anyone here** — a long agent loop with large tool outputs hits 4MB/1000 steps well before it hits anything conceptual. The `Promise.race` override is also notable: a standard-library primitive silently redefined, with losing branches leaking (with `waitForEvent()`, losing waits remain active server-side pauses — a real cost hazard for race-to-first-answer across N models).

Core Inngest ships fast (Propagated Sessions 2026-08-07, cascading sessions to child runs for multi-agent trees; Scoring 2026-06-30; Experiments 2026-06-23 comparing step implementations on live traffic — eval machinery inside the orchestrator, unique in this set). **But AgentKit is materially under-maintained, and this is verifiable: `inngest/agent-kit` has 47 open issues, last push 2026-04-29, and its latest npm release is `0.13.2` from 2025-11-13 — no release in ~9 months.** Do not treat core and AgentKit as equally supported.

Its two walls are instructive. **#291** (2026-02-17, open): a 12-iteration `step.run` loop never completes locally, and **the reported workaround is to append `Date.now()` to the step ID** — the folk fix for a step-identity bug is to make step identity nondeterministic, precisely what breaks memoized replay on a genuine retry. **#325** (2026-07-24, open): *"Duplicate step ID … detected across parallel chains"*, plus a Gemini session failing on rehydration because a valid `thought_signature` *"appears to be lost during history rehydration."* **This is the cleanest artifact showing that durable replay and modern LLM protocol state are not yet reconciled** — provider-opaque reasoning state must survive a rehydration the framework was not designed for.

### 5.4 Protocol layer: MCP's 2026 revision rewrote the concurrency model

The current MCP spec revision as of 2026-08-08 is **`2026-07-28`** (verified from the repository's `docs/specification/` listing: 2024-11-05, 2025-03-26, 2025-06-18, 2025-11-25, 2026-07-28, draft). Much of that revision is *about* concurrency and state. Verbatim from its changelog **[V]**:

1. **"Remove protocol-level sessions and the `Mcp-Session-Id` header from the Streamable HTTP transport.** List endpoints no longer vary per-connection. Servers that need cross-call state use explicit, server-minted handles passed as ordinary tool arguments" (SEP-2567)
2. **"Make MCP stateless: remove the `initialize`/`notifications/initialized` handshake."** Every request carries its protocol version and client capabilities in `_meta` (SEP-2575)
3. **"Multi Round-Trip Requests (MRTR) pattern introduced which replaces the previous approach of sending server-initiated requests, such as `roots/list`, `sampling/createMessage`, or `elicitation/create`"** — servers return an `InputRequiredResult` and clients respond on a retry (SEP-2322)
4. **"Remove SSE stream resumability and message redelivery… A broken response stream loses the in-flight request; clients MUST re-issue it as a new request with a new request ID."**
5. Servers **SHOULD** return tools in **deterministic order** to enable client-side caching and improve prompt-cache hit rates.

**Analysis: MRTR eliminates server-initiated requests entirely, which removes the whole class of bidirectional-concurrency problems that sampling and elicitation created — there is no longer an inbound request to correlate against outbound in-flight requests. Statelessness removes the per-session server state that caused the race below. The cost is paid in item 4: no resumability, so durability becomes the client's problem** — moving in the opposite direction from Temporal's External Payload Storage and Anthropic's session event log.

**The race that motivated much of this is the single best evidence anywhere that protocol-level concurrency bugs cause cross-tenant data leakage.** MCP Python SDK **#3060** (2026-07-03, open), verbatim **[M]**:

> "two concurrent POSTs on the same session that carry the **same JSON-RPC request id** cross-wire: the later request receives the earlier request's response (entire envelope, wrong arity and all), the later request's own response is silently dropped, and the earlier request's SSE stream hangs forever."
> "a real production client — **claude.ai's custom-connector MCP client sends every request with `id: 1`** — triggers this constantly, and the server neither rejects nor tolerates the violation: it silently mis-routes user data. **We observed one user's tool response delivered to a different conversation's request in production** before isolating this mechanism."

Mechanism: `request_id = str(message.root.id)` keys the routing table on a **client-supplied value**. The MCP Java SDK has the analogous transport-level defect (#875, unicast sink race on concurrent `sendMessage`), corroborating the widely-repeated claim that stdio effectively serializes and SDK transports were not written for concurrent use.

Also worth recording, from OTel's MCP conventions: *"**MCP and underlying transport (such as HTTP) contexts are independent. One MCP request can be served by multiple HTTP requests… and one streamable HTTP request can serve more than one MCP request/notification.**"*

**A2A 1.0 shipped 2026-03-12** (verified via the releases API: v0.3.0 2025-07-30, **v1.0.0 2026-03-12**, v1.0.1 2026-05-28), with a large spec refactor separating the application protocol from transport mappings, plus `tasks/list` with filtering and pagination. Its parallelism story is the asynchronous task model — task lifecycle states, SSE streaming, and **push notification configs** so a long-running delegated task reports back without the caller holding a connection. **Adoption evidence is genuinely mixed and should be presented that way:** in favour, Anyscale's 2026-05 multi-agent example uses A2A as the inter-agent transport and the OTel GenAI SIG has open work items for A2A telemetry (#254, #335) — you do not write telemetry conventions for a protocol nobody emits; against, **Microsoft Agent Framework 1.0 listed A2A support as "coming soon" a month after A2A 1.0 shipped, and I could not verify whether it has since landed.**

**AGNTCY / ACP consolidated away, and the evidence is abandonment rather than a merger.** `agntcy/acp-spec` is **archived, last push 2025-05-23** (167 stars); `i-am-bee/acp` (IBM/BeeAI) is **archived, last push 2025-08-25** (1,017 stars). **Two independent agent-communication protocols from 2025 are both archived with no 2026 activity.** The field converged on MCP for tool/context access and A2A for agent-to-agent delegation. Report the archival dates, not a merger narrative.

### 5.5 Academic evidence on orchestration frameworks — thin, but two papers matter

**CoAgent** (§2.5) remains the only rigorous measurement of parallel agents against genuinely shared state, and its **1.4× speedup** is the number to hold against marketing. Its problem framing is worth quoting because it names our exact situation: *"Multi-agent LLM systems -- coding agents, devops agents, document agents -- now routinely run several agents in parallel against the same git tree, Kubernetes cluster, or document."*

**ClawArena-Team** — Xiong, Ji, Qiu, Zheng, Xie, Ye, Yao, ["Benchmarking Subagent Orchestration and Dynamic Workflows in Language-Model Agents"](https://arxiv.org/abs/2606.31174), arXiv:2606.31174, 2026-06-30. **[M]** The first benchmark evaluating LLMs *as orchestrators*: 41 scenarios, 258 evaluation rounds, twelve models, measuring privilege-granting precision, modality routing, task correctness and orchestration behaviours.

- **"No model exceeded 50% workspace-permission accuracy."**
- API expenses spanned **over a 100-fold range**; overall scores varied under 4-fold; leaderboard results clustered within a **9.9-point band**; orchestration methods varied by **more than an order of magnitude**.

**The permission finding is important and under-reported: no model exceeded 50% accuracy at deciding what privileges to grant a subagent.** Combined with Claude Code's decision to treat inter-agent messages as untrusted input and to scan fan-in messages for instruction-shaped patterns, this suggests delegation authority is currently a real safety gap, not solved plumbing.

Two weaker papers, included with caveats: *Agentproof* (arXiv:2603.20356, 2026-03-20) statically verifies workflow graphs extracted from LangGraph, CrewAI, AutoGen and ADK — **18 workflows, 27% contained structural defects, 55% violated a human-gate policy**, sub-second verification up to 5,000 nodes — but **explicitly performs no concurrency or race analysis; it checks topology, not interleavings.** And *From Agent Loops to Structured Graphs* (arXiv:2604.11378) is **a position paper with no empirical results — do not cite it as evidence of anything.**

> **Flag — unevidenced consensus:** "CrewAI is for prototypes, LangGraph for production" is repeated constantly and I found **no** measurement supporting it. The raw popularity data cuts against the simple version: **CrewAI has 56,786 stars to LangGraph's 39,206**, with comparable release velocity (CrewAI 1.15.13 published 2026-08-07). What *is* evidenced is that CrewAI provides **"no native extension point"** for carrying trace context alongside tool execution — it is classified with AutoGen and LlamaIndex as *"No sidecar / out-of-band correlation"* in the OTel GenAI SIG's empirical cross-framework testing, versus Haystack, ADK, PydanticAI and LangGraph which have a native sidecar (§7.5). **[M]**

### 5.6 Orchestrator tooling: verified, including the attrition

From §2.12, all verified against repositories or primary announcements:

| Tool | Model | Status |
|---|---|---|
| [container-use](https://github.com/dagger/container-use) (Dagger) | worktree + Dagger container per agent, MCP server | 4.0k stars; **experimental** badge: *"in early development and actively evolving"* |
| [uzi](https://github.com/devflowinc/uzi) | worktrees + tmux + per-agent port allocation | Active, 581 stars |
| [Sculptor](https://github.com/imbue-ai/sculptor) (Imbue) | container per agent, not worktree; MIT | Active |
| Conductor (Melty Labs) | macOS app, worktree per agent | Active |
| Vibe Kanban (Bloop) | worktree-per-task kanban | **Company shut down 2026-04-10** |
| [Terragon](https://github.com/terragon-labs/terragon-oss) | cloud sandboxes for Claude Code/Codex | **Shut down January 2026** |

**Two of the most-cited orchestrators in 2025-era writeups were dead by April 2026. The observed half-life of a third-party agent-orchestration company in this space is roughly a year.** That is a planning input for any build-versus-adopt decision, and it argues for keeping the orchestration logic in your own repository with tools as replaceable adapters.

Hosted per-task isolation is largely undocumented and should not be relied on architecturally: [Devin](https://cognition.com/blog/devin-can-now-manage-devins) (2026-03-19) says each managed Devin runs *"in its own isolated virtual machine"* and that the coordinator *"resolves any conflicts"* — **that phrase is the entire treatment, with no conflict rate published**; [Devin CLI subagent docs](https://docs.devin.ai/cli/subagents) describe *context* isolation only and never state the filesystem mechanism; [OpenAI Codex cloud](https://learn.chatgpt.com/docs/cloud) markets *"Run work in parallel"* while publishing no isolation architecture, parallel-task limit, or latency figure. These are documentation gaps, not findings about the products.

### 5.7 Reading the framework landscape skeptically

Five observations:

1. **The frameworks that help most with parallelism help by taking capability away.** LangGraph's `InvalidUpdateError`, Restate's ban on native `Promise.all`, Dapr's forbidden-operations list, and Claude Code's three blocked-action checks are all *refusals*. The frameworks that offer the most parallel freedom (OpenAI Agents SDK's `asyncio.gather`, Ray's tasks) offer correspondingly less protection — Ray does not even check the determinism it assumes.
2. **Every framework's parallelism story is about scheduling; none is about semantic conflict.** LangGraph merges state keys, not intent. Worktrees separate files, not decisions. STORM and CoAgent (§2.5) exist precisely because the frameworks stop at the syntactic layer, and both measure the gap as large.
3. **Pattern vocabularies have converged while evaluation has not.** Microsoft and the wider literature agree on the same five patterns and Agent Framework calls them stable — yet no measured evaluation of any of them was found, and §7.6's noise-floor result suggests most published coordination gains would not survive a matched replication. **Stable API surface is not evidence that the pattern works.**
4. **Barrier fan-in is the dominant design and its failure mode is silence.** MAF's `AddFanInBarrierEdge`, LangGraph's supersteps, ADK's merge queue, Mastra's `.parallel()`, Inngest's step ceilings — all wait for the slowest branch. ADK #5455 shows what happens when one branch stops emitting without erroring: the join hangs, no exception, four occurrences in 3h20m of production traffic. **If you build a fan-in, build a per-branch idle timeout with it.**
5. **The two most impressive parallel-agent results on record used no orchestration framework at all.** Anthropic's 16-agent C compiler (§4.3) coordinated through a `current_tasks/` lock directory and git merge — *"I haven't yet implemented any other method for communication between agents… I don't use an orchestration agent"* — and Anyscale's linear scaling to 1,024 CPUs used Ray tasks with container isolation. Both bet on **workspace isolation plus work partitioning**. That is the strongest available counter-evidence to the framework-centric framing of this space.

---

## 6. Cost and latency

### 6.1 The most-cited numbers, and why they need an asterisk

Anthropic, ["How we built our multi-agent research system"](https://www.anthropic.com/engineering/multi-agent-research-system), **2025-06-13**. All **[M-V]**:

- *"agents typically use about 4x more tokens than chat interactions"*
- *"multi-agent systems use about 15x more tokens than chats"*
- multi-agent (Opus 4 lead + Sonnet 4 subagents) *"outperformed single-agent Claude Opus 4 by 90.2%"* — on an **internal research evaluation on breadth-first queries**, not a public benchmark
- *"three factors explained 95% of the performance variance"* on BrowseComp, and *"token usage by itself explains 80% of the variance"*
- *"These changes cut research time by up to 90%"* for complex queries
- Effort heuristics: simple fact-finding *"1 agent with 3-10 tool calls"*; direct comparisons *"2-4 subagents with 10-15 calls each"*; complex research *"more than 10 subagents"*

Four asterisks:

1. **No independent reproduction exists.** Every 2026 source found citing the 90.2% or the 80%-of-variance figure cites Anthropic, not its own measurement. The single most-cited number in this literature is a vendor-internal measurement on a private eval that has never been reproduced.
2. **The 90.2% and the 15x are from different evals** and are routinely blended into one claim that the post does not make.
3. **The 80%-of-variance finding arguably undercuts the multi-agent case.** If token spend explains 80% of variance and architecture explains little, the parsimonious reading is that multi-agent is *one way to buy more tokens*. Tran & Kiela (§4.2) is the direct test of that reading and finds topology contributes nothing at fixed budget.
4. **BrowseComp has a confound Anthropic itself published**: "Eval awareness in Claude Opus 4.6's BrowseComp performance" (2026-03-06) — the model behaves differently when it recognizes it is being evaluated on BrowseComp.

Anthropic has since revised the multiplier **downward**: the January 2026 post states *"multi-agent implementations typically use 3-10x more tokens than single-agent approaches for equivalent tasks."* **[V]**, no numbers behind it. The 15x → 3-10x change is not explained.

### 6.2 The one direct measurement of subagent fan-out cost and latency

["The Subagent Tax: Claude Code Fan-Outs Cost Up to 5.9x the Tokens, and Were Never Faster"](https://systima.ai/blog/subagent-tax), Systima, **2026-07-22**. **[M]**, with a conflict-of-interest caveat: Systima sells the logging proxy used to take the measurements. Method: intercepting proxy with SHA-256 hash-chained audit trails; identical tasks run sequential / 2 subagents / 5 subagents across model families.

Token multipliers vs sequential:

| Configuration | Multiplier |
|---|---|
| Opus, 2 subagents | 2.6x |
| Opus, 5 subagents | 3.2x |
| Fable, 2 subagents | **5.9x** |
| Fable, 5 subagents | 4.7x |
| Worked example | 121k → 513k tokens = 4.2x |

Wall-clock:

| Model | Sequential | 2 subagents | 5 subagents |
|---|---|---|---|
| Opus | 4m 15s | 8m 00s | 4m 45s |
| Fable | 2m 15s | 7m 00s | **17m 00s** |

Even five parallel subagents only **matched** sequential pace on Opus; on Fable, fan-out was 3–7x slower. Price-weighted, the two-subagent lane cost roughly **5x** sequential, *"concentrated in premium-rate cache writes."*

The mechanism is the important part: *"Each subagent is a fresh agent … it re-reads that baseline on every turn it takes, not once."* Every branch pays a cold prefill and then re-pays context per turn.

Also measured: **model inheritance dominates the bill.** Two inherited-Opus subagents metered **762,226 tokens in 8m 00s**; two Haiku-pinned subagents metered **481,387 tokens in 3m 45s** — **37% fewer tokens and ~2x faster.**

This contradicts the near-universal practitioner model that parallel agents cost the same tokens and finish sooner. Two structural reasons: non-shared prefix caches across branches, and latency bounded by slowest-branch-plus-synthesis on tasks whose sequential critical path was already short.

### 6.3 Where adding agents stops helping

Two saturation results, at very different scales.

**Sample count saturates late; achieved accuracy saturates early.** Brown et al., ["Large Language Monkeys: Scaling Inference Compute with Repeated Sampling"](https://arxiv.org/abs/2407.21787), arXiv:2407.21787, 2024-07-31 (v3 2024-12-30). **[M]** Coverage *"scales with the number of samples over four orders of magnitude"*, log-linear, modeled as an exponentiated power law. SWE-bench Lite: DeepSeek-Coder-V2-Instruct went **15.9% at one sample → 56% at 250 samples**, beating the 43% single-sample SOTA. **But the crux:** *"common methods for picking from a sample collection (majority voting and reward models) plateau beyond several hundred samples and fail to fully scale with the sample budget"* in domains lacking an automatic verifier.

So: **parallel width converts into results only as fast as your selector can rank.** The verifier is the bottleneck, not the width. Made worse by Huang, Block, Liu, Jiang, Krishnamurthy, Foster, ["Is Best-of-N the Best of Them?"](https://arxiv.org/abs/2503.21878), arXiv:2503.21878, 2025-03-27 **[M]**, which proves Best-of-N *"provably suffers from reward hacking when N is large."* Naive "spawn more candidates, pick the best with a judge" is not merely diminishing-returns; past some N it is **negative**-returns.

**Agent count saturates much earlier — around four.** Yang, Qu, Wen, Shi, Wen, Zhang, Wierman, Gu, ["Understanding Agent Scaling in LLM-Based Multi-Agent Systems via Diversity"](https://arxiv.org/html/2602.03794v1), arXiv:2602.03794, February 2026. **[M]** This is the best available quantification:

- MAS performance is bounded by *"the intrinsic task uncertainty, not by agent count"*; gains depend on **effective channels**.
- **Homogeneous voting plateaus at approximately N ≈ 4**; homogeneous debate saturates around **N ≈ 4–8**.
- **2 diverse agents match or exceed 16 homogeneous agents** — an **8x reduction** for equal performance (L4 with 2 agents: **67.71%**; L1 with 16 agents: **65.34%**, vote).
- Effective channel count K*: **L1 ≈ 1.20, L4 ≈ 1.52**. K* ranges 1..n, where 1 means fully redundant. **Sixteen homogeneous agents delivered the equivalent of ~1.2 independent opinions.**
- Marginal gains decay geometrically as (1 − e^(−αK)).

That is the answer to "where does adding agents stop helping": **around four identical agents, because identical agents are ~1.2 effective channels and the other ~14.8 are paid-for redundancy. Diversity, not count, is the scaling axis.**

Compare the pro-scaling baseline it corrects: Li et al., "More Agents Is All You Need" (arXiv:2402.05120, February 2024) **[M]**, which found sampling-and-voting scales with agent count, gains correlating with task difficulty.

### 6.4 Prompt caching has inverted the classic decomposition argument

Cache pricing as of 2026 **[V]** from provider docs: Anthropic and DeepSeek price cache reads at **~10% of standard input**; OpenAI's cached-input discount is model-dependent at roughly **25–50%**; Gemini bills cache storage per unit time rather than per cached token.

The consequence is underdiscussed and matters for architecture: **caching makes additional sequential turns within one agent cheap (a mostly-cached prefix at ~10%) while leaving parallel fan-out expensive (each branch is a cold prefix at full rate, plus premium-rate cache writes).** Decomposition used to save tokens by giving each subagent a smaller context. With caching, one long-lived context is cheaper per turn than N fresh ones.

Direct evidence: Systima's cost being *"concentrated in premium-rate cache writes"* (§6.2); OneFlow's 10–38% cost advantage attributed explicitly to KV-cache reuse (§4.2).

Corroboration from the systems side:

- Pan et al., ["KVFlow: Efficient Prefix Caching for Accelerating LLM-Based Multi-Agent Workflows"](https://arxiv.org/abs/2507.07400), arXiv:2507.07400, 2025-07-10. **[M]** Standard LRU eviction *"fails to anticipate future agent usage and often discards KV caches shortly before their reuse"* — multi-agent workflows have a pathological cache-access pattern. Their fix: up to **1.83x** speedup for single workflows with large prompts, up to **2.19x** for many concurrent workflows. Read inversely: **without workflow-aware caching, concurrent multi-agent workloads lose roughly 1.8–2.2x to cache misses a serial workload would not incur.**
- KVCOMM (NeurIPS 2025), via secondary review **[S]**: over **70% KV-cache reuse** and **~7.8x speedup** in five-agent settings. The multi-agent penalty is substantially a *systems* problem, recoverable with topology-aware serving — which almost no production agent framework does today.

### 6.5 Turn count and where agent latency actually lives

This is where the evidence is **weakest relative to how confidently it is asserted.** The claim "latency is round trips, not tokens" is everywhere in 2026 practitioner writing and I found no rigorous controlled measurement of it. Typical **[P]** claims, all from 2026 blogs with no reproducible experiment: *"a real agent turn involves 2–5 LLM hops plus tool calls, compounding latency by 3–10x"*; *"for agentic pipelines making 3–5 sequential API calls, a 150ms geographic penalty compounds to 450–750ms"*; *"latency drops 40 to 80 percent on prompts where most tokens are cached."*

The two solid adjacent datapoints:

- Anthropic, ["Scaling Managed Agents: Decoupling the brain from the hands"](https://www.anthropic.com/engineering/managed-agents), 2026-04-08 **[M-V]**: **p50 TTFT reduced ~60%, p95 TTFT reduced over 90%** by starting inference before container provisioning completes. A large share of agent-perceived latency is not model time at all — it is environment provisioning on the critical path.
- W&D (§1.3) **[M]**: widening parallel tool calls *"reduc[es] the number of turns required to obtain correct answers."* This is the closest thing to a measured demonstration that turns are the quantity to minimize.

### 6.6 The serving layer: N concurrent agents do not give N× throughput

Arif, Maurya, Vazhkudai, Nicolae, ["Understanding Inference Scaling for LLMs: Bottlenecks, Trade-offs, and Performance Principles"](https://arxiv.org/html/2605.19775v1), arXiv:2605.19775, 2026-05-19. **[M]** Reasoning workloads *"shift inference into a Capacity-Bound regime"* unlike prefill-dominated traditional workloads.

- DeepSeek-8B on 8 GPUs, data-parallel: **500 → 5000 requests** raises aggregate throughput but E2E latency grows **61s → 165s**.
- Single H200: optimal concurrency is **≈2K sequences**. **Beyond 2K, KV cache reaches 100% saturation, forcing preemption and throughput collapse.** At 10K concurrent sequences throughput peaks then crashes from memory thrashing.
- **TTFT is minimized at maximum concurrency (≈2.7s) while TPOT rises from ≈0.08s at 1K to ≈0.48s at 10K — a 6x per-token slowdown.** E2E latency shows *"non-monotonic convexity with a distinct sweet spot."*
- Parallel efficiency is sublinear: 32B model, **4.9x speedup on 8 GPUs with DP, 6.15x with TP** — 61–77% efficiency at 8x.

Agrawal et al., ["Taming Throughput-Latency Tradeoff in LLM Inference with Sarathi-Serve"](https://arxiv.org/abs/2403.02310), arXiv:2403.02310, OSDI'24. **[M]** Serving-capacity gains **at a fixed latency SLO** vs vLLM: Mistral-7B on one A100 **2.6x**; Yi-34B on two A100s up to **3.7x**; Falcon-180B with pipeline parallelism up to **5.6x**. The SLO framing exists precisely because naive batching trades time-between-tokens for throughput.

vLLM's own [v0.6.0 performance update](https://vllm.ai/blog/2024-09-05-perf-update) (2024-09-05) **[V]**, with methodology stated (ShareGPT, 500 prompts, TPOT at 32 QPS): Llama 8B **2.7x throughput and 5x faster TPOT**; Llama 70B **1.8x throughput, 2x less TPOT** — while acknowledging multi-step scheduling produces *"bumpy inter-token latency"* and *"higher TTFT at low request rates."* That last caveat is exactly the regime a small agent fan-out occupies.

Practical translation (synthesis, not a cited measurement): as a tenant of a shared API, your N parallel agents are N requests inside someone else's continuous batch. You get aggregate throughput only insofar as the provider was not already saturated, and each branch decodes more slowly than it would alone. That is a structural reason a 5-way fan-out can fail to beat sequential wall-clock **independent of any agent-level coordination overhead** — and it explains the Systima result mechanistically.

### 6.7 Amdahl, critical paths, and unit-capacity gates

The empirical Amdahl result is Mieczkowski et al. (§4.5): speedup tracks the parallelizable fraction, never reaches the bound, and drops below 1.0 for serial-structured tasks.

The theoretical companion — "When More Agents Hurt: Generalized Amdahl Bounds for Speculative Parallelism in Agentic Software Pipelines", TechRxiv, 2026-02-27, DOI 10.36227/techrxiv.177220351.10957097. **[M, unverified — full text returned HTTP 403; this is from the abstract only.]** It couples a stochastic speculation-and-retry process, **merge overhead modeled as an explicit function of speculative breadth**, and a resource-constrained schedule over an extended DAG, yielding a bound arising from *"both the DAG critical-path length and per-resource work arguments over multiple renewable resources with heterogeneous capacities, including unit-capacity gates that produce hard saturation."* Named serial bottlenecks in agentic software work: **merge review** (overhead grows with parallelism degree) and **integration-test rigs / staging environments** (unit capacity).

**Every large real run independently converged on the same fix: remove the slow unit-capacity resource from the parallel loop.**

- Bun migration: *"Jarred banned the compiler from the loop entirely and deferred it to the next step, because cargo takes minutes."*
- Python→TypeScript migration (same Anthropic post): **165,000 lines over a weekend, 27M tokens**, hundreds of agents, eight phase gates, three adversarial review rounds, 12 subagents for the main migration — coordinated by a **build daemon that was "the only process allowed to rebuild the binary"**, batching patches from all agents instead of letting each trigger a rebuild.
- C compiler run: a `current_tasks/` directory as the lock.

When the **human** is the gate, Kyle Mathews' ["Amdahl's law for AI agents"](https://electric.ax/blog/2026/02/19/amdahls-law-for-agents) (Electric, 2026-02-19) **[P]** gives the useful bound: max speedup ≈ **1/H** where H is the fraction requiring human judgment — 50% → 2x, 20% → 5x, 5% → 20x. He also invokes Reinertsen's queueing result that **at 95% utilization queue times increase 19x**, i.e. a saturated reviewer dominates end-to-end latency regardless of agent width. That last point is the most transferable and the least measured.

Base rate for how much human involvement to assume: Tang et al., ["How Coding Agents Fail Their Users"](https://arxiv.org/abs/2605.29442), arXiv:2605.29442, 2026-05-28 — **20,574 real sessions across 1,639 repositories**, seven recurring misalignment forms. **90.50%** of episodes imposed effort/trust costs rather than system damage; **91.49% of resolutions required explicit user correction.** Constraint violations and inaccurate self-reporting *increased* over time despite overall declining misalignment. **[M]** This is single-agent data, but the 91.49% figure is the empirical grounding for H in the Amdahl bound — and the rising rate of constraint violations is directly relevant when the constraint you depend on is "only touch your own files."

### 6.8 Non-vendor pro-parallel results, for balance

The single-agent case is currently over-sold in practitioner writing. Counter-evidence where parallelism measurably wins:

- **DeLM** (§1.2): **+9.3 points Avg.@1** on SWE-bench Verified at **~50% lower cost** ($0.12/task). Wins on accuracy and price simultaneously. **[M]**
- Geng & Neubig, ["Effective Strategies for Asynchronous Software Engineering Agents"](https://arxiv.org/abs/2603.21489) (CAID), arXiv:2603.21489, 2026-03-23 (rev 2026-07-08). **[M]** **+25.6 absolute points** on PaperBench paper-reproduction, **+14.7 points** on Commit0, built on git primitives with *"branch-and-merge as a central coordination mechanism."* Caveat: agent counts, wall-clock and cost are not in the abstract, so the cost side is unmeasured.
- Ruan et al., ["AOrchestra: Automating Sub-Agent Creation for Agentic Orchestration"](https://arxiv.org/abs/2602.03786), arXiv:2602.03786, 2026-02-03. **[M]** **+16.28% relative** over the strongest baseline with Gemini-3-Flash on GAIA, SWE-Bench, Terminal-Bench. Token/cost overhead **not reported** — flag the systematic pattern that pro-multi-agent papers report accuracy deltas and omit token accounting, which is exactly the confound Tran & Kiela identified.
- AdaptOrch (arXiv:2602.16873) **[S]**: +12–23% over static single-topology baselines — credited in secondary review to **topology routing, not peer collaboration.**

One to report but not lean on: Drammeh, arXiv:2511.15755 (v1 2025-11-19, v2 2026-01-07) reports **348 controlled trials** with multi-agent at **100% actionable-recommendation rate vs 1.7% single-agent**, "80 times improvement in action specificity", **zero quality variance**. A 1.7% → 100% jump with zero variance is far more likely to reflect a rubric that structured multi-agent output satisfies by construction than a reasoning gain. Single-author preprint.

**Scorecard.** At equal token budgets, on multi-hop reasoning and sequentially-structured tasks, single-agent matches or beats multi-agent. Multi-agent wins where subtasks are genuinely independent with minimal shared context; where a **verified shared state** substrate prevents constraint re-litigation (DeLM); where coordination happens through **durable artifacts** rather than messages (CAID's branch-and-merge); or where the "win" is really **capability routing** (AdaptOrch, AOrchestra).

---

## 7. Determinism and reproducibility

### 7.1 The finding that reframes the whole question: concurrency *causes* the nondeterminism

Horace He, ["Defeating Nondeterminism in LLM Inference"](https://thinkingmachines.ai/blog/defeating-nondeterminism-in-llm-inference/), Thinking Machines Lab, **2025-09-10**. **[M]**

The popular explanation — floating-point non-associativity plus GPU parallelism — is argued to be wrong. Individual kernels are deterministic. The actual culprit is that **GPU kernels lack batch invariance**: they produce different numerical results depending on batch size. Because an inference server's batch composition depends on *other users' concurrent traffic*, the batch size a given request lands in is unpredictable. Verbatim:

> "From the perspective of an individual user, the other concurrent users are not an 'input' to the system but rather a nondeterministic property of the system."

Measured, Qwen3-235B, prompt "Tell me about Richard Feynman", **temperature 0**:

- **80 unique completions across 1,000 identical requests**, diverging at token 103.
- **With batch-invariant kernels: all 1,000 completions identical.**

**Two consequences that matter directly for our design.**

First, **a seed cannot fix this.** The nondeterminism is introduced by server-side batch composition, which is outside the request. The article does not discuss seeds; the mechanism makes clear why they are not the lever. Anyone promising reproducible agent runs via seeding a hosted API is mistaken about the mechanism.

Second, and more pointed: **running N agents concurrently is itself a nondeterminism amplifier.** Our own parallel fan-out changes the batch composition our requests land in. Combined with §6.6's finding that per-request TPOT degrades ~6× from 1K→10K concurrency, parallelism makes runs simultaneously slower per branch *and* less reproducible. This is a cost of parallelism that no orchestration-layer discipline can remove.

### 7.1a What happened in 2026: the fix exists, is not free, and is not on by default anywhere

**A negative finding first: Thinking Machines published no follow-up.** Their blog index shows post-nondeterminism entries on other topics (Modular Manifolds 2025-09-26, LoRA Without Regret 2025-09-29, On-Policy Distillation 2025-10-27, Interaction Models 2026-05-11, and two 2026-07 posts), and the reference implementation `thinking-machines-lab/batch_invariant_ops` (1,055 stars) **has not been pushed since 2025-11-04**. **The canonical statement of batch invariance remains September 2025 and its reference repo is stale; the 2026 work came from others.**

**SGLang shipped it first, 12 days after the blog.** ["Towards Deterministic Inference in SGLang and Reproducible RL Training"](https://www.lmsys.org/blog/2025-09-22-sglang-deterministic/), LMSYS Org / SGLang Team, **2025-09-22**. **[M]** Integrates the batch-invariant mean, log-softmax and matmul kernels across FlashInfer, FA3 and Triton backends. Determinism tests over **50 trials** yielded **1 unique output**. Cost, end-to-end latency: **FlashInfer 24.4–46.0% slowdown; FA3 27.2–35.7%; Triton 44.64–55.1%.** Their own guidance is a caveat: *"We recommend using it primarily for debugging and reproducibility."* Radix cache is incomplete for FlashInfer and Triton, no MoE support, and **TP limited to TP1 and TP2.** Enable with `--enable-deterministic-inference`.

**vLLM shipped it as a real feature and it is still beta in mid-2026.** vLLM docs, "Batch Invariance", page dated **2026-07-16** **[V]**: enable with `VLLM_BATCH_INVARIANT=1`; **"in beta"**, features *"still under active development"*, tracking issue #27433; **requires compute capability 8.0+**; validated on DeepSeek, Qwen3, Qwen2.5, Llama 3, GPT-OSS, Mistral, Phi. *"Enabling batch invariance may impact performance… This trade-off is intentional to guarantee reproducibility."* This is ongoing engineering, not a one-off: a title search of `vllm-project/vllm` for "batch invariance" returns **57 issues/PRs**, active through August 2026 (#50993 Ampere support clarification 2026-08-04; #48694 avoid FA3 with batch invariance on Hopper 2026-07-15; #46639 WNA16 Marlin MoE 2026-06-24; #40628 RFC on batch-invariance dispatching 2026-04-22).

**The strongest 2026 research result: determinism without paying the batch-invariant kernel tax.** Gond, Kamath, Ramjee, Panwar (**Microsoft Research** and **University of Washington**), ["LLM-42: Enabling Determinism in LLM Inference with Verified Speculation"](https://arxiv.org/html/2601.17768v2), arXiv:2601.17768, **January 2026**. **[M]** Mechanism is decode-verify-rollback: decode on the fast path under dynamic batching, verify by replaying tokens in a 32–64-token window under consistent reduction schedules, roll back divergence. Key insight: *"If a sequence is in a consistent state, the next emitted token is mostly identical across runs"* even with dynamic batching.

- Overhead vs nondeterministic baseline: **ShareGPT at 100% deterministic traffic, 6% slower**; at 2% deterministic traffic, **within 1%**. At 10% deterministic traffic, **33% faster than SGLang-Deterministic on ShareGPT and up to 48% faster** elsewhere. Online at 12 QPS with 2% deterministic: **3% median latency increase.**
- Its independent measurements of the batch-invariant-kernel approach are the most useful numbers on that approach's cost: SGLang deterministic incurs **24–36%** throughput penalty; batch-invariant Triton GEMM reaches **194 TFLOPS vs cuBLAS's 527 (63% slowdown)**; RMSNorm **up to 50% slower**.
- **The single most decision-relevant number for a shared serving tier: when just one of eleven requests requires determinism, SGLang throughput "collapses by 56% to about 415 tokens/s"** (vs 931 nondeterministic).
- Rollback cost at 100% deterministic: ShareGPT **96 rollbacks / 4096 requests (0.32% recomputed tokens)**; ArXiv **3,351 rollbacks (10.97%)**.

**Determinism does not survive a change in parallelism configuration either.** Zhang, Ding, Yuan, Liu, Mao, Xing, Liu, ["Deterministic Inference across Tensor Parallel Sizes"](https://arxiv.org/abs/2511.17826), arXiv:2511.17826, v1 2025-11-21, **v2 2026-05-29**. **[M]** *"identical inputs can yield different outputs when system configurations (e.g. tensor parallel (TP) size, batch size) vary, even under greedy decoding."* Their Tree-Based Invariant Kernels report *"zero probability divergence and bit-wise reproducibility… across different TP sizes"* and bit-wise identity between vLLM and FSDP. The abstract names **multi-agent systems** as a motivating use case. **This closes a gap the 2025 work left open: batch invariance alone does not survive re-sharding, which matters because parallel agent fleets are exactly the workloads that get re-sharded.**

**Triangulated conclusion, and this is one of the better-supported numbers in the report: batch-invariant kernels cost roughly 24–56%**, from three independent sources — SGLang's own 24.4–55.1% by backend, MSR's independent 24–36% throughput (56% collapse in mixed traffic), and Thinking Machines' 1.6–2.1× wall-clock. **The 2026 direction is selective/speculative determinism rather than making all kernels invariant.** If one technical bet in this report is worth flagging as the likely 2027 default, it is that.

### 7.1b Seeds are not the mechanism

OpenAI's own guarantee is unchanged and explicitly hedged **[V]**: *"To receive **(mostly)** deterministic outputs across API calls"*, and *"**Sometimes, determinism may be impacted due to necessary changes OpenAI makes to model configurations on our end.**"* A differing `system_fingerprint` means *"you may see different outputs due to changes we've made on our systems."*

**Currency flag: the canonical bug report on seed non-reproducibility is `openai/openai-python` #708, opened 2023-11-07, closed with no visible resolution — nearly three years old, with the vendor language unchanged.** A seed provides no protection against the batch-size variation of §7.1, which is a server-side load property the client cannot control.

> **Flag — widely repeated, refuted by mechanism: "set temperature=0 and a seed for reproducible agent runs."** Temperature 0 gave 80 unique completions out of 1,000 on Qwen3-235B. Treat as folk advice.

### 7.2 Replay is achievable; re-execution is not

The distinction is load-bearing and is usually elided.

- **Replaying recorded outputs** — reading a durable event log and re-deriving downstream state from the *stored* model outputs — is fully deterministic and is what makes debugging tractable.
- **Re-executing** — issuing the same prompts again and expecting the same completions — is not achievable on a hosted API, per §7.1.

Any durable-execution or event-sourcing design for agents must therefore treat model calls as **non-deterministic side effects whose results are recorded**, exactly as workflow engines treat network calls. §5.2 records that I could not verify whether Temporal, Restate, DBOS or Inngest handle this correctly for the agent case — their documentation was unreachable.

LangGraph's checkpointer implements the recorded-results half of this: *"results from successful nodes within a superstep are saved, and don't repeat when resumed."* **[V]** Combined with the transactional superstep (§5.1), a resumed graph does not re-roll completed parallel branches. That is the mechanism worth copying.

### 7.3 Is an append-only event log sufficient, or merely necessary?

**Merely necessary.** The evidence says an append-only log buys three things and leaves three gaps.

**What it buys.**

1. **Deterministic downstream replay** (§7.2) — the log is the only thing that makes a parallel run debuggable at all, because the wall-clock interleaving is not reproducible.
2. **Lost-update immunity for the log itself.** Appends commute; read-modify-write does not. This is the mechanism behind every measured success in §2.7 — Glite ARF's corrections overlay, John Click's *"zero file corruption across ~5 months"* with append-mode coordination, Anthropic's one-directional *"subagent output to a filesystem to minimize the 'game of telephone'."*
3. **Provenance that catches quality defects unrelated to concurrency.** Glite ARF's structured provenance caught **target-variable leakage in four feature sets** — a benefit of immutability that has nothing to do with races.

**What it does not buy.**

1. **Trustworthy content.** S-Bus ([arXiv:2605.17076](https://arxiv.org/abs/2605.17076), 2026-05-16) measured that **agents over-claim success by 32% (LLM judge) to 49% (human annotator)**, κ=0.93 on 96.8% raw agreement. **[M]** An append-only log of agents' self-reports is an append-only log of unreliable claims. The log must record *observed outcomes* — verifier results, exit codes, diffs — not agent assertions. This is the single most actionable finding in this section for a team that already keeps an event log.
2. **Read-set knowledge.** A log of writes does not tell you what each agent *read*, which is what you need to detect a stale-read anomaly. S-Bus's contribution is precisely a server-side `DeliveryLog` that *"automatically reconstructs each agent's read set at commit time without agent SDK changes"* from observed GET traffic — because agents do not declare their reads. If our log records only writes, write-skew is invisible to it.
3. **Ordering semantics.** Appends give you a total order of *arrivals*, not a serialisation order of *intents*. CoAgent ([arXiv:2606.15376](https://arxiv.org/abs/2606.15376)) has to *"fix a serialization order at launch"* and serve order-filtered reads to get correctness, then undo and reorder misplaced writes through saga-style inverses. A log alone does none of that.

So: keep the log, harden it to record observed outcomes rather than agent claims, and add read-set capture if you ever need to diagnose a stale read.

### 7.4 Deterministic verifiers as the reproducibility mechanism

The strongest measured discipline in this report treats determinism as a property of the *checker*, not of the model.

Glite ARF ([arXiv:2606.27416](https://arxiv.org/abs/2606.27416), 2026-06-25) **[M]**: coding agents execute within fixed constraints while **deterministic Python verifiers enforce reproducibility** — *"the rules of the research process live in code that fails loudly when violated."* Combined with immutability of completed work and a corrections overlay, this produced **zero merge conflicts across 305 merges at up to 12 concurrent agents, at ~1% wall-clock overhead.**

The same shape appears in §3.8's deterministic reduction results (Agentless's AST-normalised patch voting, PatchFusion's evidence-constrained fusion, EndoGov's hard-path rules) and in §3.10's FlowEval (ρ = 0.96 for an executable interaction-trace metric versus 0.71 for the MLLM judge). **The generalisation: the deterministic component of an agentic system should be the part that decides, not the part that generates.**

Formal work is heading the same way. Khan ([arXiv:2606.17182](https://arxiv.org/abs/2606.17182), June 2026) establishes **five consistency levels L0–L4 in TLA+** with *"mechanically verified realizability and strict separation… the first machine-checked consistency hierarchy for such runtimes"*, three of which are *"already deployed in production Rust implementations."* **[M]** S-Bus model-checked **20,763,484 states** at N=3. Token Coherence ([arXiv:2603.15183](https://arxiv.org/abs/2603.15183)) verified single-writer safety, monotonic versioning and bounded staleness across ~2,400 states — though note §2.8's caveat that its website claims seven invariants where the paper says three, and that it measures token savings rather than any lost-update reduction.

### 7.5 Tracing standards: real, active, and not yet stable

Verified directly against the repository on 2026-08-08 rather than from documentation prose, because the published semconv page has moved and returns only a redirect notice.

The OpenTelemetry GenAI semantic conventions live in [`open-telemetry/semantic-conventions-genai`](https://github.com/open-telemetry/semantic-conventions-genai) (230 stars, 612 commits, 135 open issues). Verified via the GitHub API:

- **`docs/gen-ai/` defines `gen-ai-agent-spans.md`, `gen-ai-spans.md`, `gen-ai-events.md`, `gen-ai-metrics.md`, `gen-ai-exceptions.md`, `mcp.md`**, plus provider-specific conventions (anthropic, aws-bedrock, azure-ai-inference, openai).
- **`invoke_agent` and `invoke_workflow` are defined operation names**, alongside `create_agent`, with span names `create_agent {gen_ai.agent.name}` and `invoke_agent {gen_ai.agent.name}`.
- **Everything is marked `Development`.** The document status is `[Development]` and every operation value carries a `development` badge. **There are no tagged releases at all.**
- Active development: recent commits include *"Allow conversation ID on workflow spans"* (#410, **2026-08-07**) and *"Track client token usage and operation duration in the reference report"* (#415).
- **A grep for `parallel` and `concurren` in the agent-spans document returned no matches.** There are no conventions for parallel or multi-agent span relationships beyond generic parent/child tracing.

**Reading: the vocabulary for tracing a single agent invocation is arriving and worth adopting early; there is no standard for expressing "these twelve spans were siblings in one fan-out and this one is the fan-in," so any parallel-run correlation is your own convention.**

Additional verified context: the repo was **created 2026-05-05** and has **172 open issues** — and the SIG is working on exactly the concurrency gaps this report is about. Open issues, verified: **#309 "Causal Span Linking for LLM-Triggered Tool Execution"** (2026-04-25), **#94 "Generic Grouping Attributes for Agentic Workflow Spans"** (2026-04-25), **#159 "Add async/long-running agent lifecycle events: `gen_ai.agent.paused` / `.resumed` / `.checkpointed`"** (2026-05-14), #252 (SERVER-kind invoke_agent span), #300 (`gen_ai.workflow.name`), #254 and #335 (A2A telemetry).

**#309 is the single most valuable artifact on how tracing handles concurrent spans, and it contains real cross-framework measurement.** Verbatim:

> "When an LLM returns tool calls, the subsequent `execute_tool` span appears as a **sibling** of the `chat` span, not as a child. There is no signal in the trace tree that says 'this tool execution was triggered by that LLM call.'"
> "**In-process OTel context propagation cannot link them because the parent span's context is no longer active when the child span is created.** This is not specific to any particular framework combination."

The measured part **[M]** — integration testing across **7 frameworks**: **native sidecar** (Haystack, Google ADK, PydanticAI, LangGraph) *"provide an extension point that can carry context alongside tool execution"*; **no sidecar** (AutoGen, LlamaIndex, CrewAI) have *"no native extension point."* And the mechanism finding: *"**Carrier placement determines survival.** The carrier format is durable across serialization paths. What breaks is the channel through which it travels. Tool call arguments are validated, filtered, or rejected by most frameworks before reaching the tool function."* A `dict[str, str]` carrier survives JSON round-trip, Pydantic `extra="allow"`, `deepcopy` and MessagePack; it **fails** on Pydantic `extra="forbid"` (hard reject) and schema sanitization (silent strip).

**#94** names the complementary problem: *"there is no reliable signal for which spans belong to the same logical unit… Debugging 'why did my agent fail on attempt 3?' requires manually correlating spans by timestamp."* It also names the design trap — *"Every time a new agentic pattern emerges… the only recourse today is to propose a new span type, leading to an **N+1 span type problem**"* — and proposes `gen_ai.group.id` transported via W3C Baggage.

**Summary: the standards body has empirically confirmed across 7 frameworks that concurrent and long-running agent traces are currently unreconstructable, and has shipped nothing — no release, no stable attribute, no milestone.**

### 7.5a Concurrent spans in practice: the same bug in all four tracing vendors

This is a genuine cross-tool consensus rather than a vendor-specific complaint, and the structural cause is identical everywhere: **`contextvars` do not cross thread boundaries, and monkey-patched instrumentation closes over the first caller's span.**

- **LangSmith** docs **[V]**: *"Python's stdlib `ThreadPoolExecutor` by default breaks tracing"* because *"**contextvars start empty within new threads**"*; and *"Python's `asyncio` only added full support for passing context in version 3.11"* — earlier, *"asyncio tasks lack proper `contextvar` support, which can lead to disconnected traces."* Fixes: their `ContextThreadPoolExecutor`, or manually passing `langsmith_extra={"parent": rt}`. **Currency flag: the canonical bug (#771) is from 2024-06-07, closed 2024-09-06 — but the docs still document the problem and its workarounds, so the structural issue persists.**
- **Langfuse**: a 2024-11-26 discussion reports that with `ThreadPoolExecutor`, child methods *"are recorded as **separated traces**"*, requiring a manually-passed `langfuse_parent_trace_id`; `asyncio.gather` works, threading breaks the hierarchy. **2026 concurrency bugs are still landing**, verified: #1799 and #1800 (2026-08-05, open) *"`Langfuse.shutdown()` hangs forever on `_score_ingestion_queue.join()`"*; #1670 (2026-05-24) shutdown sentinel deadlock; #1690 (2026-06-07) `asyncio.timeout` awareness in the async generator wrapper.
- **Braintrust** publishes a KB article documenting the bug in its own instrumentation **[V]**: with concurrent `generateText` calls sharing one `wrapAISDK`-instrumented model, *"`doGenerate` child spans show inputs and outputs from the **wrong parent**."* Root cause: *"`wrapAISDK` patches the model object's `doGenerate` method **in place, closing over the first call's parent span**; the `AUTO_PATCHED_MODEL` guard prevents re-patching on subsequent concurrent calls, so all parallel `doGenerate` invocations log into the first call's span."* Noted as *"a known bug without a permanent fix released yet."*
- **W&B Weave** docs contain **no** guidance on concurrency or context propagation at all; the repo history shows the same bug class being fixed rather than documented — #3498 (2025-01-27) *"Fix issue where concurrent streams could share the same state"*, #6542 (2026-04-02) *"dedupe concurrent op saves"*, plus 2026-05 contextvar refactors and #7538 (2026-07-08) concurrent flushing.

**Practical consequence: a parallel agent run's trace tree should be treated as untrustworthy by default until you have verified parenting under concurrency.** And recall Mastra #12029 (§5.2), where the corrupted `parentSpanId` and the corrupted data were the *same* bug — the trace being wrong was the symptom that revealed real data loss.

### 7.5b Deterministic scheduling: three real 2026 implementations, never compared

This is the most under-reported finding in this section. Three production systems shipped explicit mechanisms to make *concurrent* agent execution replay in a fixed order, and they chose three different answers.

**1. Force the recorded order — Google ADK's `ReplaySequenceBarrier`.** From `src/google/adk/workflow/utils/_replay_sequence_barrier.py` (Copyright 2026, Apache-2.0), verbatim:

```python
"""Chronological sequence barrier for deterministic replay ordering."""

class ReplaySequenceBarrier:
  """Unified chronological sequence barrier to ensure deterministic replay ordering."""
  async def wait(self, key: str) -> None:
    ...
      except asyncio.TimeoutError:
        raise RuntimeError(
            "Replay divergence detected: Timed out waiting for sequence key"
            f" '{key}' to be unblocked.")
```

Paired with `_replay_interceptor.py`, whose `check_interception()` returns cached `output` / `route` / `interrupts` — *"If a node already successfully executed or is currently blocked in the current turn, bypass execution and return its current turn results."* **On replay, concurrently-runnable nodes are forced through the recorded chronological order via per-key `asyncio.Event`s, cached outputs are fast-forwarded, and divergence raises a loud `RuntimeError`.** Contrast directly with LangGraph #8382, where the two orderings simply disagree and the corruption is silent: **ADK chose to make divergence detectable; LangGraph has not.** Note the new `workflow/` module also contains `_dynamic_node_scheduler.py`, `_parallel_worker.py` and `_join_node.py` — this is the replacement for the deprecated `ParallelAgent` (§5.2).

**2. Discard after the first gap — Claude Code's prefix-ordered workflow replay.** Verbatim **[V]**: *"Replay follows the order agents started. Cached results stop at the first agent that didn't finish, and every agent that started after that one runs again, even if it completed."* Worked example: four agents A–D, stopped while B was running — *"A returns from cache. B runs again because it never finished. C and D run again too, because they started after B, even though both completed."* The documented cost is wasted work; the documented mitigation is *"A workflow that fans work out across many small agents therefore preserves more progress than one long agent."* **This is a deliberately conservative policy — rather than memoize each parallel branch independently (and inherit the ADK/Temporal/LangGraph ordering problem), it discards everything after the gap.** Also: *"Resume works within the same Claude Code session."*

**3. Forbid the primitive — Restate's `RestatePromise.*`** (§5.3): native `Promise.all` is banned because it does not preserve completion order across replays.

**Nobody has compared these three.** That is a genuine gap, and the choice matters: force-order costs a barrier and a timeout, prefix-discard costs redundant work, forbid-primitive costs API ergonomics.

### 7.5c Record/replay cassettes: no standard exists, and that is the finding

Searching for "VCR for LLM" surfaces almost entirely zero-traction projects. Verified via the GitHub API on 2026-08-08:

| Repo | Created | Stars |
|---|---|---|
| `aenealabs/agentcassette` — "Deterministic agent test recorder and replayer" | 2026-07-01 | **0** |
| `SiluPanda/llm-vcr` — "Record and replay LLM API calls for deterministic testing" | 2026-03-18 | **0** |
| `kevin1024/vcrpy` — generic HTTP cassettes | 2012-05-29 | **2,981** (pushed 2026-08-04) |

**The practical state of the art is: generic HTTP cassettes, or framework-native test doubles (PydanticAI's `TestModel`/`FunctionModel`, §5.2). There is no LLM-specific cassette standard, and any report claiming otherwise should be treated with suspicion.**

The one formalized attempt is Rasheed Mudasiru, ["Deterministic Replay for AI Agent Systems"](https://arxiv.org/abs/2607.16200), arXiv:2607.16200 — **[M], but low provenance: single author, no affiliation, 9 pages, and a date inconsistency (the page states "Submitted on 30 Apr 2026" while the 2607 identifier indicates July 2026).** `agrepl` intercepts all external interactions at a MITM proxy, serialises them as structured traces, and replays them with zero outbound network. Reports **replay fidelity F = 1.0** and **median per-step latency reduction 98.3%** over 5 workloads (n = 250).

**Read that critically: F = 1.0 is close to tautological for transport-layer record/replay with no network — you are replaying recorded bytes.** The abstract is honest that it *sidesteps* rather than solves LLM sampling variance. The genuinely hard problem is request-key matching when the agent's requests diverge from the recording, and **no divergence rate is reported.** Its most useful contribution is the taxonomy of irreducible nondeterminism sources: *"LLM sampling variance, external API state, **CDN infrastructure headers**, and execution-environment noise."*

**The counter-position is that replay is too expensive to be the primary debugging tool.** Kang, Cha, Weon, ["Knowledge-Based Zero-Replay Debugging of Multi-Agent LLM Traces"](https://arxiv.org/abs/2606.14805), arXiv:2606.14805, **2026-06-11**, 21 pages, 37 trace families. **[M]** *"The standard tool is counterfactual replay… but **its cost grows linearly with the number of candidate events, making exhaustive replay infeasible at scale.**"* They instead predict which events an oracle would mark high-effect *before* any replay: **Branch Recall@5 improved from 0.73 to 0.93.** Present these two as the genuine tension they are — one formalizes replay, the other argues you cannot afford to use it exhaustively.

### 7.6 Your measurement harness is itself a nondeterminism source

Two results that should change how any parallel-agent experiment is read.

**Infrastructure noise.** Anthropic, "Quantifying infrastructure noise in agentic coding evals" (Anthropic Engineering, 2026-02-05). **[M-V]** Terminal-Bench 2.0 spreads reached **6 percentage points (p<0.01)** between best- and least-resourced setups; infra error rates moved **5.8% → 0.5%** with resources; SWE-bench showed **1.54 points** difference from RAM allocation alone. Their recommendation: *"leaderboard differences below 3 percentage points deserve skepticism until the eval configuration is documented and matched."*

**The paired noise floor for coordination gains.** Kaliyev & Maryanskyy, ["How Much Coordination Gain Is Real? A Paired Noise-Floor Protocol for Multi-Agent LLM Benchmarks"](https://arxiv.org/abs/2606.20695), arXiv:2606.20695, 2026-06-15. **[M]** Establishes a floor by running configuration-equivalent protocol variants on the same model and benchmark, with protocols *"inert at trial 0"*, validated by SHA-256 byte audit of matched inputs.

- Claude Haiku 4.5 on tau²-bench retail: paired gaps of **+10pp and 0pp** across two seeds; pooled **+5pp with Wilson CI [−2,+12], not significant.**
- **Single-seed contrasts of up to +18pp failed to replicate** (second seed: −3pp). Observed envelope **[−3,+18]pp**; pooled upper Wilson CI ~15pp.
- Verbatim: *"Seven of ten recent multi-agent coordination architectures report headline effects below this local floor, and one more sits inside the envelope; whether they survive a same-model paired replication is, by construction, untested."*
- Recommends **"coordination-active pass^k"** as the minimum reporting standard.

Scope honestly: one model, one benchmark, two seeds. But **the direction is devastating for the literature in §1, §3 and §6 — most published coordination gains are smaller than one team's measured seed-to-seed variance.** Any A/B we run on our own orchestration must use paired trials across multiple seeds, or we will be measuring noise.

**A related trap.** §3.5's Norman et al. ([arXiv:2606.19544](https://arxiv.org/abs/2606.19544)) found production judges with **test–retest reliability >0.95 coexisting with position bias >0.10.** **Reproducible is not the same as correct**, and a stability metric will hide an ordering bug. If we use a judge as a quality gate, measure its order-sensitivity separately from its consistency.

**The right metric is a distribution, not a run — and its arithmetic is brutal for fan-out.** Grace, Hadfield, Olivares, De Jonghe, "Demystifying evals for AI agents", Anthropic Engineering, **2026-01-09** **[M-V]/[P]**: *"Agent behavior varies between runs… a task that passed on one eval run might fail on the next."* Two metrics: **pass@k** (at least one of k succeeds) and **pass^k** (all k succeed) — *"If your agent has a 75% per-trial success rate and you run 3 trials, the probability of passing all three is **(0.75)³ ≈ 42%**."* Also, and directly relevant to §2: *"**Unnecessary shared state between runs (leftover files, cached data, resource exhaustion) can cause correlated failures due to infrastructure flakiness rather than agent performance.**"*

**The consequence for barrier-based fan-in, which no framework documentation states: a 5-way fan-out where each branch succeeds 90% of the time has a 0.9⁵ ≈ 59% chance of every branch succeeding.** Because MAF, ADK, LangGraph supersteps and Mastra `.parallel()` all fail the whole step when any branch fails (§5.7), **parallelism multiplies failure probability unless branches are independently retryable.** That is my inference from two evidenced facts (the pass^k arithmetic and the documented barrier semantics), not a sourced claim — but it is the most important practical consequence of pass^k for parallel orchestration, and it argues for per-branch retry as a hard design requirement.

### 7.7 What this section recommends

1. **Stop trying to make model calls reproducible.** Record their outputs and replay from the record. 80 unique completions from 1,000 identical temperature-0 requests is the number to remember.
2. **Budget for parallelism reducing reproducibility.** Concurrency changes batch composition, which is the nondeterminism mechanism. This is a real cost of fan-out that no orchestration discipline removes.
3. **Keep the append-only log, and change what it records.** Observed outcomes — verifier results, exit codes, diffs, byte hashes — not agent self-reports, which over-claim success by 32–49%.
4. **Add read-set capture if stale reads ever matter.** A write-only log cannot see write skew.
5. **Make the decider deterministic, not the generator.** Deterministic verifiers cost ~1% wall-clock in the one campaign that measured it, and were what made 12-way parallelism safe.
6. **Adopt OTel GenAI span names now, expect to invent your own fan-out correlation.** `invoke_agent` / `invoke_workflow` exist and are Development-status; parallel-sibling semantics do not exist. Carry a context sidecar as a `dict[str, str]` — it survives JSON, MessagePack and deepcopy, and dies on `extra="forbid"` or schema sanitization.
7. **Never trust a single-seed A/B on orchestration changes.** Use paired trials across seeds, and treat anything under ~3 points (evals) or ~15pp (coordination gains, per the pooled upper CI) as unproven. Report pass^k, not a single run.
8. **Verify trace parenting under concurrency before trusting any trace.** All four major tracing vendors have the same contextvar/monkey-patch defect at the concurrency boundary, two with open 2026 bugs.
9. **Make every fan-out branch independently retryable.** Barrier fan-in plus pass^k means a 5-way fan-out at 90% per-branch reliability succeeds whole only ~59% of the time; and give every branch an idle timeout, because ADK #5455 shows a silently stalled branch hangs the join with no error.
10. **Do not expect to reproduce a specific interleaving.** Three partial answers exist (force the recorded order, discard after the first gap, forbid the primitive) and none has been compared. Pick one deliberately and write down which.
11. **Treat CPU/RAM/timeout configuration as a first-class experimental variable.** Per Anthropic, it moves agentic benchmarks by up to 6 points — a larger reproducibility lever than sampling temperature, and almost nobody reports it.
12. **Pin the code version rather than versioning the branches.** Three independent vendors converged here (Temporal Worker Versioning GA, Restate immutable deployments, DBOS app versioning), plus the practitioner "rainbow deployments" pattern. Note there is still no measurement that it produces fewer incidents.

**And the unquantified risk worth naming explicitly, because nobody has measured it: replay returns the *old* LLM output into *new* code** — new prompt, new tool description, new schema — so orchestration replays "correctly" while agent semantics silently drift. The only source arguing this exists is a vendor blog with no data (Restate, 2026-03-11: *"your code is the manual the LLM uses to interpret its own execution history"*, with a tool's output scale changing from 0-10 to 0-100 mid-execution producing *"silent corruption"*). The industry's answer is not a measurement but the workaround in item 12.

---

## 8. Evidence quality: what reads as consensus but is not

1. **"Parallel agents cost the same tokens, you just get the answer sooner."** Contradicted by the only direct measurement (Systima 2026-07: 2.6–5.9x tokens *and* never faster). The mechanism — cold prefix cache per branch, re-read per branch turn, premium-rate cache writes — is well understood and rarely priced in.
2. **"N agents = N× tokens."** Aggregators assert linearity (~3x for three agents). Measured multipliers are superlinear: 4.2x for a two-way fan-out, 5.9x peak.
3. **"Anthropic proved multi-agent beats single-agent by 90%."** Vendor-internal, unpublished eval, breadth-first research queries only, never reproduced; and the same post's variance decomposition supports the competing reading that the win is bought compute. Anthropic's own token multiplier has since been revised 15x → 3-10x without explanation.
4. **The MAST "42% / 37% / 21%" split.** Does not reconcile with v3's per-mode figures (~44/32/24). Almost certainly stale v1 numbers propagating through 2026 sources.
5. **"Multi-agent fails because of context fragmentation and conflicting implicit decisions."** Plausible and influential (Cognition), but MAST's measured data puts information withholding **last at 0.85%**. Silo-Bench's 2026 reframing is better supported: the deficit is **reasoning-integration**, not information transfer.
6. **"Share full agent traces with subagents."** Cognition's own 2026 post reports the opposite for reviewers; Anthropic's Bun reviewers get *"only the diff."* The 2025 advice and 2026 practice conflict, unreconciled by either party.
7. **The p^n error-compounding argument.** Arithmetically trivial (p=0.95, n=20 → ~36%), universally repeated, and **never validated against a measured per-step p in production.** Also structurally an argument against long *sequences*, not against parallelism — a fan-out has a *shorter* critical path than the equivalent chain, and MAS-FIRE measured linear pipelines as the *most* fragile topology. Independence is also false in both directions (correlated cascades make it worse; retries and idempotence make it better).
8. **"Latency is round trips, not tokens."** Almost certainly true and directionally important, but supported only by practitioner assertion. The solid adjacent evidence is Anthropic's TTFT decoupling result (p50 −60%, p95 −90%) and W&D's turn reduction.
9. **"Work-stealing queues for agents."** Borrowed vocabulary with no published measured results for LLM agents specifically.
10. **Any accuracy delta under 3 points.** Per Anthropic's own infrastructure-noise study. This invalidates OneFlow's entire 0.3–0.7 point advantage table as an accuracy claim (its cost figures survive), and should be applied to most single-vs-multi comparisons in §4 and §6.
11. **Reported coordination gains generally.** See §7 for the paired noise-floor result, which is the most serious challenge to this literature's headline numbers.

---

## Appendix: sources by section

Full citations are inline. Sources judged unreliable and deliberately not used:

- **zylos.ai "research" posts** — no author byline, no organisational credentials; mixes real arXiv citations with unsourced numbers ("36–50% wall-clock reduction" attributed only to "a study of production multi-agent pipelines"). Representative of a pseudo-research layer now surrounding this topic.
- **"PlanCraft" multi-agent degradation figures** (Independent −70.0%, Centralized −50.3%, Decentralized −41.5%, Hybrid −39.1%) — appeared only in a search snippet; could not be traced to a primary source. **Unverified, do not cite.**
- **Gartner's "40% of enterprise applications will include task-specific AI agents by end of 2026"** — analyst projection reached only via secondary blogs.
- **MDPI, "LLM-Based Multi-Agent Orchestration: A Survey of Frameworks, Communication Protocols, and Emerging Patterns"** (Future Internet 18(6):326) — returned HTTP 403; contents unverified.
- **"When More Agents Hurt"** (TechRxiv, 2026-02-27) — full text returned HTTP 403; cited from abstract only and flagged as such.
