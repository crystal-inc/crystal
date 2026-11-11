# Compatibility record: <change>

Use in the PR description or beside the owning migration. Replace placeholders;
mark unaffected boundaries with a reason. Keep private implementation details in
the private repo. This template is not an executed migration or a release gate.

- Supported released clients/source commits:
- Affected boundaries (API, sync, server DB, workspace, SQLite, IDB/queue, files):
- Old representation and behavior → new representation and behavior:
- Migration/adapter required, or why neither is needed:
- Owning files and registration entry:
- Version transitions, including upgrades that skip releases:
- Read/write authority during coexistence; returning offline writers:
- Data/resource/operation identity and unknown-field preservation:
- Atomic commit, interruption, retry and completion verification:
- Rollout order and missing-capability behavior:
- Previous-backend rollback and local recovery/downgrade behavior:
- Focused tests, frozen fixtures, observed results and remaining gaps:
- Any retirement decision: owner approval, affected releases, recovery route:
