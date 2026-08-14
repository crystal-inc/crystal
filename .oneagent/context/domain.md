# Domain Docs

How engineering skills consume this repository's domain documentation.

## Before exploring, read these

- `.oneagent/context/CONTEXT.md` — the shared domain glossary, when present.
- `.oneagent/context/adr/` — ADRs relevant to the area being changed, when
  present.

If either path does not exist, proceed silently. The `domain-modeling` skill
creates it lazily when a term or architectural decision is actually resolved.

## File structure

This repository uses one shared context:

```text
.oneagent/context/
├── CONTEXT.md
├── adr/
│   ├── 0001-example-decision.md
│   └── 0002-another-decision.md
├── domain.md
└── issue-tracker.md
```

`CONTEXT.md` and `adr/` are intentionally absent until there is something real
to record.

## Use the glossary's vocabulary

When output names a domain concept in an issue, proposal, hypothesis, or test,
use the term defined in `.oneagent/context/CONTEXT.md`. Do not drift to synonyms
the glossary explicitly avoids.

If the required concept is missing, reconsider whether it is project language.
If it is a real domain gap, use `domain-modeling` to resolve and record it.

## Flag ADR conflicts

If proposed work contradicts an existing ADR, surface the conflict explicitly
instead of silently overriding the decision.
