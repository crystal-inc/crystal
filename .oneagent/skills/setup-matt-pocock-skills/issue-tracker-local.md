# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in `.scratch/`.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01` — never a single combined tickets file
- Each approved set gets an immutable manifest at
  `.scratch/<feature-slug>/ticket-sets/<manifest-id>.md`; later or unrelated
  files in `issues/` are not automatically members
- Execution state is recorded as a `Status:` line near the top of each issue
  file: `ready-for-agent`, `in-progress`, `complete`, or `blocked`. When triage
  labels are configured, raw incoming issues may use those mapped states before
  execution.
- Comments and conversation history append to the bottom of the file under a `## Comments` heading

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.

## Ticket execution operations

- **Ticket-set handle**: the unique
  `.scratch/<feature-slug>/ticket-sets/<manifest-id>.md` path plus the SHA-256
  digest of its canonical content. Never overwrite an existing manifest.
- **Membership**: only the exact ticket paths listed in the manifest file.
- **Drift**: recompute the digest before execution and on resume; stop on a
  mismatch.
- **Blocking**: parse each ticket's `Blocked by` line.
- **Active**: set `Status: in-progress`.
- **Completed**: set `Status: complete` only after independent verification.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` — the Notes / Decisions-so-far / Fog body.
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `.scratch/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then append a context pointer (gist + link) to the map's Decisions-so-far in `map.md`.
