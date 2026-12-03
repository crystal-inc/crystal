---
name: 'Performance and debugging'
description: 'General method for diagnosing unfamiliar bugs and performance problems at their source'
globs: '**/*.{ts,tsx,js,rs}'
applyTo: '**/*.{ts,tsx,js,rs}'
paths:
  - "**/*.{ts,tsx,js,rs}"
---

# Diagnosing new problems

Use this method for unfamiliar incorrect behavior, crashes, hangs, excessive
resource use, and performance regressions. It governs investigation before an
implementation is chosen. Tools supply evidence for a question; their
availability does not determine which question to investigate.

## 1. Define the symptom and scope

Record expected versus observed behavior, the exact action and input, impact,
frequency, affected environments, and the last known good case if one exists.
Separate observation ("drag pauses for half a second") from interpretation
("the renderer is slow"). Preserve the failing state and original realistic
scenario before restarting, clearing caches, or changing conditions.

Find contrasts: failing/working data, first/repeated use, small/large input,
one platform/another, fresh/long session, and before/after a relevant change.
Differences suggest experiments; a recent change alone is not proof of causation.

**Output:** a precise problem statement and a way to recognize the same symptom.
If urgent user impact needs mitigation, label it temporary and continue the
root-cause investigation; mitigation is not the completed repair.

## 2. Build a feedback loop and map the path

Create the cheapest repeatable observation: a real interaction, saved input,
replay, script, test, or focused capture. A deterministic unit test is useful
when available, but is not a prerequisite for examining the system. For an
intermittent failure, record attempts, failure rate, and triggering conditions;
one successful attempt cannot establish that it is gone.

Map the actual path from trigger to symptom: owners, state changes, dependencies,
asynchronous boundaries, and resources. Compare with a working case and locate
the earliest observable divergence. Read code to answer specific questions about
that path, widening the search when evidence requires. The error's location may
be far downstream of the state that caused it.

Reduce input, steps, or concurrency while checking that the original symptom
survives. Keep the full scenario. Minimize only as far as it improves diagnosis:
a smaller case with a different error or without the relevant load is a different
experiment. Record pass, original failure, and inconclusive separately.

**Output:** a repeatable loop or documented intermittent evidence, a boundary
map, and narrowed conditions that still produce the symptom.

## 3. Choose a diagnostic branch

Choose the next discriminating observation from the symptom. Several branches
may contribute; an abnormal metric need not explain the user's problem.

| Pattern                          | Questions to resolve                                                                                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wrong output, stale state, crash | Where does the invariant first fail? Are inputs already wrong, is derivation wrong, or is a stale result applied later?                                                         |
| Slow while executing             | Is work individually expensive, performed too often, duplicated, or applied to too much data? Which callers create it?                                                          |
| Slow while not executing         | Is work blocked on a lock, I/O, IPC or GPU; runnable but unscheduled; or waiting for a dependency or capacity? Follow the dependency to its producer/holder.                    |
| Bursts and growing delay         | Does incoming work outrun completion? Inspect queue age, backlog, retries, fan-out, coalescing and dropped work during the symptom.                                             |
| Slow only at scale               | Vary one dimension: total/visible/changed data, nesting, event rate or concurrency. Compare time and operation counts to separate more work from higher cost per operation.     |
| Degrades over time               | Track retained objects/resources and pending tasks across repeated lifecycles; separate live data, intended caches, capacity, allocation churn and pressure.                    |
| Intermittent or order-sensitive  | Capture event order, ownership, cancellation and lifetime boundaries; vary scheduling under controlled conditions. A delay that hides a race does not repair its ordering rule. |

For resource bottlenecks, inventory relevant CPU, GPU, memory, I/O, locks and
pools, then examine utilization, saturation/waiting, and errors. Inspect the
symptom's time window and per-resource detail: low whole-system averages can
hide a saturated thread or short burst. Missing telemetry remains unknown.
Use state/invariant evidence for correctness failures rather than forcing a
resource-utilization explanation.

## 4. Test competing explanations

Maintain a short ranked list of plausible hypotheses. Each must explain the
observations and predict a result that could disprove it. Record:

`hypothesis → distinguishing prediction → experiment/control → observation → verdict`

Choose the smallest, least disruptive experiment that separates the leading
explanations. Prefer high information gain, low cost, and a trustworthy signal.
Observe existing state when sufficient; otherwise vary one causal factor with
relevant conditions matched. Establish a known-good control and, where practical,
reverse the experimental change to see whether the symptom returns. If factors
interact, test their combinations deliberately.

Choose the method after the prediction: boundary inspection for state, timing
for waiting, lifetime evidence for retention, call counts/stacks for repeated
work, or replay for ordering. Instrument only the missing boundary. Account for
instrumentation effects; validate timing without intrusive diagnostic settings
before making a performance claim.

Use revision bisection when a repeatable predicate and known good/bad revisions
exist. Keep input and environment comparable; skip untestable revisions instead
of marking them good. A first bad revision narrows the mechanism to explain;
it is not the explanation itself.

Reject or revise contradicted hypotheses. Keep observations, interpretations,
and unknowns separate. After several experiments that do not discriminate,
summarize what they ruled out and improve the reproducer, model, or measurement
before making speculative fixes.

**Output:** a supported causal explanation and a prediction for what the repair
will change. Correlation or a single favorable run is insufficient.

## 5. Repair the mechanism at its owner

Follow the root-cause rule in `.oneagent/instructions.md`. Explain the chain:
triggering conditions → violated invariant or unnecessary work → propagation
through the system → observed symptom. Multiple interacting conditions may form
the cause; do not force every issue into one bad line or the deepest layer.

Find the owner of the relevant policy, state, dependency tracking, ordering, or
lifetime. Search callers and duplicated implementations for confirmed instances
of the mechanism. Repair the owner and affected paths together, with a regression
check at that boundary. Preserve unrelated behavior. A conditional is appropriate
when it encodes a real rule at its owner, not when it conceals a violation arriving
from elsewhere.

For performance, determine why work is required and how often it runs. Eliminate
demonstrated unnecessary work or repair its scope before hiding it behind
memoization, delays, larger budgets, or queues. Caching, batching, or concurrency
changes need explicit validity, ordering and resource bounds. Preserve required
work, correct output and visual quality; any tradeoff needs a product decision.

## 6. Verify the explanation and outcome

- Demonstrate that the regression check detects the original mechanism and
  passes after repair. Re-run the reduced case and original realistic scenario;
  check other confirmed manifestations and relevant lifecycle edges.
- For timing claims, match workload, input schedule, build and environment.
  Distinguish cold/warm state, execution/waiting, throughput/response latency,
  and completion/presentation. Define metric endpoints and limitations.
- Compare repeated runs and variation, with a practical target and sampling
  limit. A fixed repeat count is not proof. Preserve unsuccessful and delayed
  work; a completion-paced replay can hide the backlog being investigated.
- Validate the affected platform. Web can help reproduce shared behavior;
  native performance claims require native evidence. Check correctness, memory,
  and responsiveness alongside the primary improvement.
- For canvas work, exercise incremental updates, idle settling, active gestures
  and final output, cancellation, resource lifetimes, and representative scene
  complexity according to the mechanism changed. Inspect upstream causes even
  when the visible symptom is a delayed canvas frame.
- Report cause and owner, decisive evidence, affected paths, before/after
  behavior, regression coverage, and unresolved limits. If a necessary check
  cannot be performed, state the gap and leave that claim open.

Keep a short local investigation record under ignored `docs/superpowers/`:
problem, reproducer, hypothesis/experiment results, cause, verification, and
remaining questions. Preserve the discovered invariant and regression test so
future investigations benefit from this one. Remove temporary diagnostic changes.

## Sources and scope

These are project rules synthesized from primary methodology sources; diagnostic
branches and completion criteria are our application of them.

- [Google SRE: Effective Troubleshooting](https://sre.google/sre-book/effective-troubleshooting/) — systematic examination and controlled hypothesis testing.
- [Brendan Gregg: Performance Analysis Methodology](https://www.brendangregg.com/methodology.html) — characterize the problem and workload before selecting tools.
- [Brendan Gregg: USE Method](https://www.brendangregg.com/usemethod.html) — resource utilization, saturation and errors, including limitations of averages.
- [Andreas Zeller: Introduction to Debugging](https://www.debuggingbook.org/html/Intro_Debugging.html) — predictions and experiments for a causal explanation.
- [Andreas Zeller: Reducing Failure-Inducing Inputs](https://www.debuggingbook.org/html/DeltaDebugger.html) — reduction with a failure-specific outcome.
- [Git bisect](https://git-scm.com/docs/git-bisect) — revision search with testable good/bad states and explicit skips.

Consult platform/tool documentation when an experiment needs a particular
capability. Auditing our profiler is a separate investigation, not the default
starting point for each new application problem.
