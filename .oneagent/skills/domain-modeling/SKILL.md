---
name: domain-modeling
description: Use when discussing codebase terminology, evaluating durable domain knowledge, or proposing changes to a CONTEXT.md or ADR.
---

# Domain Modeling

Actively build and sharpen the project's domain model as you design. This is the _active_ discipline — challenging terms, inventing edge-case scenarios, and proposing durable glossary entries and decisions when they crystallise. (Merely _reading_ `CONTEXT.md` for vocabulary is not this skill — that's a one-line habit any skill can do. This skill is for when you're changing the model, not just consuming it.)

## Durable-memory gate

Treat `.oneagent/context/` as permanent repository memory, never as task notes.
Reading it and challenging terminology requires no approval. Creating or
changing any `CONTEXT.md` or ADR requires the user's explicit approval of the
exact proposed entry and target path. Approval of the surrounding design or
task is not approval to persist it.

Classify every candidate before proposing a write:

- **CONTEXT.md** — recurring product-domain vocabulary needed to keep distinct
  concepts unambiguous across features and tasks.
- **ADR** — a validated, durable decision that passes all ADR criteria below.
- **Research, spec, ticket, or code** — task findings, implementation behavior,
  measurements, plans, migration history, and reversible choices.

A `CONTEXT.md` candidate qualifies only when all are true. Default to the
task's research or spec when evidence is incomplete:

1. **Recurring** — the distinction already appears across independent product
   areas or has repeatedly caused real ambiguity. Possible future reuse is not
   evidence.
2. **Product-level** — it names a concept used in product rules and language,
   not an internal gesture, session, workflow, or one feature's mechanics.
3. **Stable** — it should remain true if the implementation is rewritten.
4. **Established** — it follows from existing product behavior, an explicit
   long-lived product rule, or validated evidence. A target design agreed in
   the current task is not yet established; quantitative claims require
   measurement.
5. **Timeless** — it describes the model as if it had existed from day zero,
   without old/new, before/after, migration, or task history.
6. **Necessary** — omitting it would predictably recreate ambiguity across
   future work. Durability alone does not justify a glossary entry.

If any gate lacks evidence, route the material elsewhere without drafting a
context entry; "potentially durable" does not qualify. If all gates pass, show
the exact text and path, explain briefly why it belongs in permanent memory,
and ask for approval. Write only after an affirmative answer.

For approved entries, record the shortest durable statement. Prefer one
sentence; add another only when the meaning or essential rationale would
otherwise be ambiguous. Omit examples and context recoverable from the code.

Never name external companies or products in `CONTEXT.md` or ADRs. Describe the
behavior or constraint directly in project language instead of using another
product as the reference point.

## File structure

Most repos have a single context under `.oneagent/context/`:

```
.oneagent/context/
├── CONTEXT.md
└── adr/
    ├── 0001-event-sourced-orders.md
    └── 0002-postgres-for-write-model.md
```

If `.oneagent/context/CONTEXT-MAP.md` exists, the repo has multiple contexts.
The map points to where each one lives:

```
.oneagent/context/
├── CONTEXT-MAP.md
├── adr/                              ← system-wide decisions
├── ordering/
│   ├── CONTEXT.md
│   └── adr/                          ← context-specific decisions
└── billing/
    ├── CONTEXT.md
    └── adr/
```

Create files lazily, after the first qualifying entry has been explicitly
approved. If no relevant `.oneagent/context/**/CONTEXT.md` or `adr/` exists,
create it only as part of that approved write.

## During the session

### Challenge against the glossary

When the user uses a term that conflicts with the existing language in the
relevant `.oneagent/context/**/CONTEXT.md`, call it out immediately. "Your
glossary defines 'cancellation' as X, but you seem to mean Y — which is it?"

### Sharpen fuzzy language

When the user uses vague or overloaded terms, propose a precise canonical term. "You're saying 'account' — do you mean the Customer or the User? Those are different things."

### Discuss concrete scenarios

When domain relationships are being discussed, stress-test them with specific scenarios. Invent scenarios that probe edge cases and force the user to be precise about the boundaries between concepts.

### Cross-reference with code

When the user states how something works, check whether the code agrees. If you find a contradiction, surface it: "Your code cancels entire Orders, but you just said partial cancellation is possible — which is right?"

### Propose durable glossary updates inline

When a term appears resolved, apply the durable-memory gate. Most task-local
terms should remain in the task's research or spec. For a qualifying term,
propose its exact entry immediately and use the format in
[CONTEXT-FORMAT.md](./CONTEXT-FORMAT.md); wait for explicit approval before
writing it.

Each `CONTEXT.md` should be totally devoid of implementation details. Do not
treat it as a spec, a scratch pad, or a repository for implementation
decisions. It is a glossary and nothing else.

### Offer ADRs sparingly

Only offer to create an ADR when all three are true:

1. **Hard to reverse** — the cost of changing your mind later is meaningful
2. **Surprising without context** — a future reader will wonder "why did they do it this way?"
3. **The result of a real trade-off** — there were genuine alternatives and you picked one for specific reasons

If any of the three is missing, skip the ADR. Use the format in [ADR-FORMAT.md](./ADR-FORMAT.md).
When all three pass, propose the exact ADR and target path, then wait for the
user's explicit approval before creating it.
