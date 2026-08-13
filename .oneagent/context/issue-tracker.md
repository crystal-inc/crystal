# Issue Tracker

Crystal uses Linear and GitHub Issues together. The GitHub repository still
uses its historical technical name, `glaze-design/glaze`.

## Linear

Linear is the source of truth for planned product work, prioritization, and
internal status. Use the connected Linear integration and the `crystal-design`
team.

There is no dedicated Linear project for this repository yet. Do not invent one;
use the team backlog unless the user selects or creates a project later.

## GitHub Issues

GitHub Issues in `glaze-design/glaze` are the repository-facing intake for bug
reports, feature requests, and work that should remain visible beside the code.
Use the connected GitHub integration or `gh`.

## When a skill publishes work

- `to-spec`, `to-tickets`, and `wayfinder` publish planned work to Linear.
- Incoming bug reports and feature requests belong in GitHub Issues unless the
  user explicitly asks to keep one private in Linear.
- Implementation and review skills should follow whichever existing issue owns
  the work; they should not move it merely because both trackers are available.
- No triage-label mapping is configured. Do not create or apply triage labels
  unless the user explicitly opts into that workflow later.

## Routing between them

- Do not create independent duplicates in both trackers.
- When a GitHub issue is accepted for planned work, create or link one Linear
  issue and add cross-links in both directions.
- Linear owns planning, priority, assignment, and internal status after that
  handoff.
- GitHub remains the requester-facing record and is closed when the work ships
  or the request is declined.
- When a task starts directly in Linear and needs no repository-facing
  discussion, keep it only in Linear.
- Pull requests are not a separate request surface. Link them to the owning
  Linear issue and GitHub issue when one exists.
