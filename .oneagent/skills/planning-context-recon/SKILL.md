---
name: planning-context-recon
description: Use before grilling a feature, writing a spec, or resolving a planning ambiguity when related decisions may exist in Linear or repository research.
---

# Planning Context Recon

Find prior intent before shaping work. Search broadly by content, then read
narrowly; no issue title or identifier is required.

**REQUIRED SUB-SKILL:** Use `linear` for read-only Linear access.

## Scan

1. Derive exactly five materially different, 3–8 term queries from the proposed
   work:
   - user outcome plus affected object;
   - workflow or state transition plus product surface;
   - domain entities plus relationship or invariant;
   - subsystem plus mechanism or integration, when known;
   - failure mode, edge case, or alternate vocabulary.

   Use the user's language in at least two queries and product/code vocabulary
   in at least two. Use workspace synonyms or another language when useful.
   Search concepts, never guessed titles, identifiers, statuses, or labels.

2. Run all five queries in parallel with Linear full-text search across issues,
   projects, initiatives, and documents. Exclude archived entities; request at
   most five results each. If Linear is unavailable, follow the Linear skill's
   connection requirement.

3. Search existing repo-local research and spec locations with the same
   vocabulary in one batched text search. Use only paths that exist.

4. Deduplicate Linear results. A candidate is relevant only when at least two
   signals match, such as the user outcome, affected entity, lifecycle,
   constraint, or recurrence across query results. Shared generic vocabulary is
   not enough.

5. Fetch at most five strongest candidates in one parallel batch. Read at most
   one follow-up source per finalist — comments or a linked/parent document —
   in one final batch, only when its body is empty or points there. Stop there.

Linear budget: three parallel batches, at most 15 read calls.

## Return

Keep the user-approved scope exact. Classify every finalist:

- **Current-scope context** — a decision or constraint that informs the
  requested work without adding deliverables.
- **Dependency or conflict** — something the requested work cannot satisfy
  without a decision; surface it before proceeding.
- **Adjacent opportunity** — related work that touches the same seam but is not
  required for the requested outcome. Keep it outside scope unless the user
  explicitly approves expansion.

Return a compact brief with:

- current-scope references and dependencies/conflicts, each with identifier,
  link, and the exact decision or constraint contributed;
- adjacent opportunities only when doing them together could materially reduce
  duplicated work; include why, overlap, and exactly one recommendation:
  `Propose together`, `Coordinate first`, or `Keep separate`;
- unresolved gaps;
- an explicit `No relevant prior context found` when nothing passes the
  relevance gate.

For every Linear issue, include status and assignee or `Unassigned`. Mark `In
Progress` as a coordination risk and use `Coordinate first` or `Keep separate`,
never `Propose together`.

Treat old, completed, or canceled material as evidence, not current authority.
Feed relevant findings into the design tree or spec and preserve their links.
Do not modify Linear. Reuse the brief later in the same conversation while the
scope remains materially unchanged.
