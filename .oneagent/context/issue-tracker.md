# Issue Tracker

Crystal uses Linear and GitHub Issues together. The GitHub repository still
uses its historical technical name, `glaze-design/glaze`.

## Linear

Linear is the source of truth for planned product work, prioritization, and
internal status. Use the connected Linear integration and the `crystal-design`
team.

## Publication metadata

Every planned issue created by `to-spec`, `to-tickets`, or `wayfinder` carries
the `ai-generated` label. This is provenance metadata, independent of triage
labels and workflow-specific labels. Apply it only during issue creation. An
existing parent is treated as manually created and is never labelled
retroactively; newly created children still receive the label.

Before publishing an issue family, fetch the team's current non-archived
projects and route the family by its primary delivery surface:

- `front` — product UI, editor, canvas, and client behaviour.
- `backend` — server, API, persistence, infrastructure, and operations.
- `ai` — model, prompt, agent, and AI-system behaviour.

Choose by the dominant user outcome, not by changed-file count. If two projects
fit equally or none fits, ask one concise question before publishing. Resolve
the project from the live tracker each time; never cache project IDs or create a
new project implicitly.

Select the project once for the family root: a spec or wayfinder map. Every
child ticket inherits that exact project. When tickets attach to a pre-existing
parent, inherit its project; if it has none, route the ticket family once from
the parent scope without modifying the parent. After creation, verify both the
label and project on every new issue.

## GitHub Issues

GitHub Issues in `glaze-design/glaze` are the repository-facing intake for bug
reports, feature requests, and work that should remain visible beside the code.
Use the connected GitHub integration or `gh`.

## When a skill publishes work

- `to-spec`, `to-tickets`, and `wayfinder` publish planned work to Linear.
- `to-spec` creates the parent spec issue. `to-tickets` creates every approved
  implementation ticket as its child and uses native Linear blocking relations.
  It then adds a manifest comment to the parent containing the exact approved
  child issue identifiers. The parent spec identifier plus that comment's
  identifier and a SHA-256 digest of its canonical content is the stable
  ticket-set handle.
- Incoming bug reports and feature requests belong in GitHub Issues unless the
  user explicitly asks to keep one private in Linear.
- Implementation and review skills should follow whichever existing issue owns
  the work; they should not move it merely because both trackers are available.
- No triage-label mapping is configured. `ai-generated` is still required
  because it records provenance rather than triage state.

## Ticket execution operations

- Resolve a ticket set from the exact child identifiers in the manifest comment
  referenced by the handle. Never include every child merely because it shares
  the same parent.
- Recompute the manifest digest before execution and on resume. Stop if it no
  longer matches the handle.
- Fetch each issue with blocking relations included before computing the
  frontier.
- Resolve the `crystal-design` team's current active and completed status names
  before changing state; do not guess status labels.
- The execution orchestrator sets a ticket active before implementation and
  completed only after independent verification.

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
