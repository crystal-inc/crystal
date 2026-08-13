---
name: to-tickets
description: Break a plan, spec, or the current conversation into approved tracer-bullet tickets with blocking edges, publish a stable ticket set, then let the user choose more-control or less-control execution.
disable-model-invocation: true
---

# To Tickets

Break a plan, spec, or conversation into a set of **tickets** — tracer-bullet vertical slices, each declaring the tickets that **block** it.

The issue tracker workflow should be provided in
`.oneagent/context/issue-tracker.md` — run `/setup-matt-pocock-skills` if it is
missing. Use triage labels only when a mapping is explicitly configured.

## Process

### 1. Gather context

Work from whatever is already in the conversation context. If the user passes a reference (a spec path, an issue number or URL) as an argument, fetch it and read its full body and comments.

### 2. Explore the codebase (optional)

If you have not already explored the codebase, do so to understand the current state of the code. Ticket titles and descriptions should use the project's domain glossary vocabulary, and respect ADRs in the area you're touching.

Look for opportunities to prefactor the code to make the implementation easier. "Make the change easy, then make the easy change."

### 3. Draft vertical slices

Break the work into **tracer bullet** tickets.

<vertical-slice-rules>

- Each slice cuts a narrow but COMPLETE path through every layer (schema, API, UI, tests) — vertical, NOT a horizontal slice of one layer
- A completed slice is demoable or verifiable on its own
- Each slice is sized to fit in a single fresh context window
- Any prefactoring should be done first

</vertical-slice-rules>

Give each ticket its **blocking edges** — the other tickets that must complete before it can start. A ticket with no blockers can start immediately.

**Wide refactors are the exception to vertical slicing.** A **wide refactor** is one mechanical change — rename a column, retype a shared symbol — whose **blast radius** fans across the whole codebase, so a single edit breaks thousands of call sites at once and no vertical slice can land green. Don't force it into a tracer bullet; sequence it as **expand–contract**. First expand: add the new form beside the old so nothing breaks. Then migrate the call sites over in batches sized by blast radius (per package, per directory), each batch its own ticket blocked by the expand, keeping CI green batch to batch because the old form still exists. Finally contract: delete the old form once no caller remains, in a ticket blocked by every migrate batch. When even the batches can't stay green alone, keep the sequence but let them share an integration branch that all block a final integrate-and-verify ticket — green is promised only there.

### 4. Quiz the user

Present the proposed breakdown as a numbered list. For each ticket, show:

- **Title**: short descriptive name
- **Blocked by**: which other tickets (if any) must complete first
- **What it delivers**: the end-to-end behaviour this ticket makes work

Ask the user:

- Does the granularity feel right? (too coarse / too fine)
- Are the blocking edges correct — does each ticket only depend on tickets that genuinely gate it?
- Should any tickets be merged or split further?

Iterate until the user approves the breakdown.

### 5. Publish the tickets to the configured tracker

Publish the approved tickets. **How** depends on the tracker `/setup-matt-pocock-skills` configured — the tickets are the same either way, only the shape of the blocking edges changes:

- **Local files** → write one file per ticket under `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01` in dependency order (blockers first). Each file's "Blocked by" lists the numbers/titles it depends on. Use the per-ticket file template below — one ticket per file, never a single combined file.
- **A real issue tracker (GitHub, Linear, …)** → publish one issue per ticket in dependency order (blockers first) so each ticket's blocking edges can reference real identifiers. Attach every ticket to the parent spec using native child/sub-issue relationships when available. Use the platform's native blocking relationship where it has one; otherwise set each ticket's "Blocked by" to the blocking issues. Apply the `ready-for-agent` triage label only when a triage-label mapping is configured — the tickets are agent-grabbable by construction regardless.

Work the **frontier**: any ticket whose blockers are all done. For a purely linear chain that means top to bottom.

Do NOT close a parent issue or modify its body or status. Adding the ticket-set
manifest comment or note described below is required.

Following `.oneagent/context/issue-tracker.md`, publish a persistent manifest
containing the parent spec and exact approved ticket identifiers. Return its
stable **ticket-set handle**, including a SHA-256 content digest so later edits
cannot silently change the approved set.

Apply the tracker's publication metadata contract to every created ticket.
Treat the approved set as one issue family: inherit the parent project's exact
project, or select one project once from the parent scope when it has none.
Treat a pre-existing parent as manual: preserve its labels and metadata.

Never resolve membership by taking every child of a parent or every file in a
directory; unrelated or later tickets must not silently enter the approved set.

### 6. Ask how much control the user wants

After publication, present these exact English labels. Never translate the
labels; any supporting explanation may match the conversation language.
Use a numbered list with the literal markers `1.` and `2.`, then ask the user
to reply with `1` or `2`. Describe the human experience, not the internal skill
names:

1. **Step by step — more control** — execute one frontier ticket, show its
   implementation, checks, and review, then wait for the user's decision before
   selecting the next ticket.
2. **Autonomously to completion — less control** — execute the whole approved
   ticket graph with the same per-ticket quality gates, stopping only for a real
   blocker or a decision that changes the approved work, then return with the
   final report and branch-integration options.

Both modes use the same ticket graph, a fresh implementer per ticket,
`implement`, Standards + Spec review, and
`verification-before-completion`. The only difference is the frequency of human
checkpoints.

**REQUIRED SUB-SKILL:** For either choice, invoke `ticket-driven-development`
with the stable ticket-set handle and the selected control mode. In step-by-step
mode it waits after each verified ticket. In autonomous mode the user's choice
authorizes continuous execution, so it does not ask again between tickets.

<local-ticket-template>

# <NN> — <Ticket title>

**What to build:** the end-to-end behaviour this ticket makes work, from the user's perspective — not a layer-by-layer implementation list.

**Blocked by:** the numbers/titles of the tickets that gate this one, or "None — can start immediately".

**Status:** ready-for-agent

- [ ] Acceptance criterion 1
- [ ] Acceptance criterion 2

</local-ticket-template>

<issue-template>

## Parent

A reference to the parent issue on the tracker (if the source was an existing issue, otherwise omit this section).

## What to build

The end-to-end behaviour this ticket makes work, from the user's perspective — not layer-by-layer implementation.

## Acceptance criteria

- [ ] Criterion 1
- [ ] Criterion 2

## Blocked by

- A reference to each blocking ticket, or "None — can start immediately".

</issue-template>

In either form, avoid specific file paths or code snippets — they go stale fast. Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it and note briefly that it came from a prototype. Trim to the decision-rich parts — not a working demo, just the important bits.
