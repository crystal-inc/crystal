---
name: to-spec
description: Turn the current conversation into a spec and publish it to the project issue tracker — no interview, just synthesis of what you've already discussed.
disable-model-invocation: true
---

This skill takes the current conversation context and codebase understanding and produces a spec. Do NOT interview the user — just synthesize what you already know.

The issue tracker workflow should be provided in
`.oneagent/context/issue-tracker.md` — run `/setup-matt-pocock-skills` if it is
missing. Use triage labels only when a mapping is explicitly configured.

## Process

1. **REQUIRED SUB-SKILL:** Use `planning-context-recon` for the proposed scope,
   or reuse its brief from the current conversation when the scope is unchanged.
   Preserve relevant source links in the spec. If prior context contradicts the
   conversation in a way that changes scope, surface the conflict before
   publishing. Keep adjacent opportunities outside the spec's implementation
   scope until the user explicitly approves expansion.

2. Explore the repo to understand the current state of the codebase, if you haven't already. Use the project's domain glossary vocabulary throughout the spec, and respect any ADRs in the area you're touching.

3. Sketch out the seams at which you're going to test the feature. Existing seams should be preferred to new ones. Use the highest seam possible. If new seams are needed, propose them at the highest point you can. The fewer seams across the codebase, the better - the ideal number is one.

Check with the user that these seams match their expectations.

4. Write the spec using the template below, then publish it according to
   `.oneagent/context/issue-tracker.md`, including its publication metadata
   contract. Apply the `ready-for-agent` triage label only when a triage-label
   mapping is configured. Preserve the published spec's stable identifier:
   `/to-tickets` uses it as the parent, then publishes an exact ticket manifest
   whose identifier completes the ticket-set handle.

<spec-template>

## Problem Statement

The problem that the user is facing, from the user's perspective.

## Prior Context

The relevant existing Linear issues, specs, and repository research, with a
link and the exact decision or constraint each contributed. Do not list noisy
or rejected search results. If none qualified, write
`No relevant prior context found`.

## Solution

The solution to the problem, from the user's perspective.

## User Stories

A LONG, numbered list of user stories. Each user story should be in the format of:

1. As an <actor>, I want a <feature>, so that <benefit>

<user-story-example>
1. As a mobile bank customer, I want to see balance on my accounts, so that I can make better informed decisions about my spending
</user-story-example>

This list of user stories should be extremely extensive and cover all aspects of the feature.

## Implementation Decisions

A list of implementation decisions that were made. This can include:

- The modules that will be built/modified
- The interfaces of those modules that will be modified
- Technical clarifications from the developer
- Architectural decisions
- Schema changes
- API contracts
- Specific interactions

Do NOT include specific file paths or code snippets. They may end up being outdated very quickly.

Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it within the relevant decision and note briefly that it came from a prototype. Trim to the decision-rich parts — not a working demo, just the important bits.

## Testing Decisions

A list of testing decisions that were made. Include:

- A description of what makes a good test (only test external behavior, not implementation details)
- Which modules will be tested
- Prior art for the tests (i.e. similar types of tests in the codebase)

## Out of Scope

A description of the things that are out of scope for this spec.

## Adjacent Work

Related Linear work that could economically share the same implementation seam
but is not included in this spec. For each item, include its link, current
status, assignee or `Unassigned`, overlap, and the recon brief's recommendation.
Write `None identified` when there is no qualified adjacent opportunity.

## Further Notes

Any further notes about the feature.

</spec-template>
