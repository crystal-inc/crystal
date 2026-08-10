# Presentation and Edit Capture — Design

**Date:** 2026-08-08
**Status:** approved for planning under the handoff's standing full-decision authority
**Product authority:** `2026-08-08-product-generation-path-design.md` D6 and D7
**Supersedes for the product path:** the quality-ranked recommendation path in architecture §§19.2,
19.4, 21.4, and 24. The frozen research path remains readable and unmodified unless a shared schema
must gain a new product member.

---

## 1. Outcome

The completed generation pipeline produces up to three acceptance-ready candidate previews in a
deterministic **diversity order**. The order carries no quality meaning: there is no score, rank,
winner, recommendation, badge, or aesthetic judge. The human chooses what to insert.

After an accepted candidate is committed as native nodes, the workspace may, with explicit telemetry
consent, capture bounded summaries of the user's subsequent local edits. Those summaries describe
what kind and amount of change occurred without carrying prompt text, edited content, raw node
values, screenshots, presentation position, or a pick label.

This closes the last two corrections in the product-generation spec:

- diverse candidates remain useful because a human, not an automated selector, chooses;
- the learning signal is the user's actual editing work, not which preview they clicked.

## 2. Non-goals

- Building the final React preview rail or generation composer UI. This slice establishes the
  product authority and workspace capture seam that such a UI consumes.
- Scoring visual quality, aesthetics, taste, similarity to a centroid, or likelihood of acceptance.
- Marking any candidate as recommended, best, first choice, winner, strongest, or preferred.
- Treating acceptance, dismissal, preview dwell time, or presentation ordinal as training feedback.
- Capturing raw text, raw paint/material values, images, screenshots, complete snapshots, prompts,
  selection history, cursor movement, or remote collaborators' edits.
- Training or serving a preference model.
- Reviving the frozen `frontier-judge` research apparatus or deleting its historical artifacts.
- Changing the one-screen milestone, adding refinement rounds, or mounting a new public HTTP route.

---

## 3. Approaches considered

### A. Product presentation manifest plus workspace-native edit capture — selected

Add a new durable product presentation artifact and event instead of reusing the research
recommendation vocabulary. It is built from product-qualified candidates by one deterministic
farthest-first diversity policy. Acceptance names that presentation artifact. A separate workspace
observer attributes local post-insert changes to the committed roots and emits bounded,
content-free edit summaries through an injected sink.

This is the only approach that closes both D6 and D7 end to end. It also keeps the research schemas
recognizable rather than silently changing the meaning of `recommended` and `ranked`.

### B. Rename the existing rank and add an edit-event schema only

This would be smaller, but the old graph would still carry `quality`, `leaderQuality`, quality
margins, `rankedCandidateRefs`, and a readiness floor into acceptance. A schema without a real
workspace producer would also claim edit capture without observing edits. Rejected.

### C. Build the React candidate rail first

This would make the result visible sooner, but the server would still authorize a quality-ranked
recommendation and there would be no trustworthy edit signal underneath the UI. The public
generation transport is not mounted yet, so UI-first work would introduce a second mock authority.
Rejected for this slice.

---

## 4. Vocabulary and authority boundaries

The implementation uses four terms precisely:

1. **Product qualification** means deterministic Tier A/Tier B and copy-risk admission. It says the
   candidate is not known to be broken or unsafe. It does not say the design is good.
2. **Presentation order** is a deterministic arrangement by measured structural diversity. It is not
   a preference rank.
3. **Acceptance** is exact attended user authorization to apply one candidate's operations. It is
   operational authority, not a quality label or feedback example.
4. **Edit observation** is a bounded, consented summary of local changes after commit. It is the only
   learning-signal surface added by this slice.

The product path must not import or inspect `qualityVector`, judge comparisons, leader quality,
quality margins, absolute readiness floors, or research recommendation order. These fields may remain
in frozen research artifacts, but changing any of them must leave product presentation byte-for-byte
unchanged.

---

## 5. Product presentation

### 5.1 Input candidate

The presentation builder receives a bounded set of candidate records. Each record contains:

- the exact owner-scoped `frontier-candidate` reference and parsed commit view;
- the exact canonical render reference used by that candidate;
- the sealed direction id and one short presentation thesis;
- the strict diversity fingerprint used for pairwise distances;
- the durable qualification binding produced after the completed layout pipeline;
- the candidate's copy-risk outcome and policy binding.

The existing candidate commit view carries an older, incomplete fingerprint shape while the
`frontier-portfolio` distance contract expects all nine §19.1 components. This slice closes that
split instead of inventing a lossy mapping. The candidate binding is migrated to contain every
structural hash, `layoutDensityStats`, direction id, and the exact `diversity-embedding` reference.
The referenced embedding artifact strictly binds candidate id, canonical-render hash, algorithm
version, and a bounded finite vector. A resolver hash-verifies and parses those bytes, then
reconstructs the existing full `DiversityFingerprintV1` used by `diversityDistance`. Missing legacy
components, unbound embedding bytes, or disagreement with the candidate/render refuse the candidate;
they never fall back to the reduced legacy fields.

The durable publisher independently resolves the candidate bytes and checks every relational binding
it relies on: candidate id, direction id, canonical render, context/run scope, generation manifest,
and copy-risk decision. It then invokes the shared product qualification and copy-risk authorities to
re-run the gates from durable evidence. A transported boolean or caller-supplied report is never
admission authority; any available prepublication report is audit evidence only.

The direction thesis is stated intent, not a claim about the artifact. It is one trimmed line of
1–280 Unicode code units. The upstream direction contract adopts the same bound so presentation does
not truncate, summarize, or invent copy after generation.

### 5.2 Product admission

A candidate is eligible to be presented only when all of the following are true:

- the shared product authority re-runs the exact Tier A/Tier B composition from durable evidence and
  returns no Tier A failure and no failed applicable blocking Tier B check;
- copy risk is `safe` or `not-applicable`; `blocked` and `abstained` both refuse presentation;
- the candidate/direction/render/context bindings are exact;
- the thesis satisfies the presentation contract.

The absolute floor and `qualityVector` are deliberately absent from this function. Product admission
is not a substitute quality oracle. A candidate with `floor.kind = 'not-evaluated'` may be presented
and accepted when the deterministic gates and copy-risk authority pass.

Refusals are typed and complete, not first-error-only. The caller can report why no option is
available without converting the result into a quality score.

### 5.3 Diversity-only order

The policy admits 1–4 candidate inputs and emits 1–3 visible entries. `maxVisible` is an explicit
host policy value in `[1, 3]`; this slice does not invent a heuristic for the empirically unknown
ideal option count.

The deterministic order is:

1. Parse and freeze every eligible fingerprint before comparing any pair.
2. Compute every unordered pair once using the existing `diversityDistance` authority.
3. Choose the seed whose sum of distances to every other eligible candidate is greatest.
4. Repeatedly choose the remaining candidate whose minimum distance to the already ordered set is
   greatest (farthest-first/maximin).
5. Break a maximin tie by greater total distance to the full eligible set, then by ascending canonical
   candidate-reference digest.
6. Stop at `maxVisible`. The planner's structural-diversity screen remains the admission authority;
   presentation does not invent a second empirical threshold or discard a valid direction.

The digest tie-break is arbitrary but honest and deterministic. It is never shown as a reason to
prefer the candidate. Vector shape mismatch, non-finite arithmetic, duplicate candidate identity,
duplicate direction identity, or an incomplete pairwise matrix fails the whole build; there is no
fallback to input order or quality order.

The policy output records pairwise diversity evidence and `nearestEarlierDistance` for audit. The UI
need not display those numbers. No preference field is named `rank`, `score`, `winner`, or
`recommended`; the sole quality-named field is the literal proof `qualityClaim: false`.

### 5.4 Durable presentation artifact

The product adds the closed artifact kind `portfolio-presentation` and a strict
`PortfolioPresentationV1` envelope:

```ts
interface PortfolioPresentationV1 {
  readonly schemaVersion: 1;
  readonly state: 'presented';
  readonly runId: string;
  readonly contextRef: OwnerScopedArtifactRefV1<'frontier-context'>;
  readonly finalGenerationPathManifestHash: string;
  readonly ordering: {
    readonly kind: 'diversity-farthest-first-v1';
    readonly policyHash: string;
    readonly qualityClaim: false;
    readonly maxVisible: 1 | 2 | 3;
  };
  readonly entries: readonly PortfolioPresentationEntryV1[]; // 1..3
  readonly omitted: readonly PortfolioPresentationOmissionV1[];
  readonly presentationHash: string;
}

interface PortfolioPresentationEntryV1 {
  readonly candidateRef: OwnerScopedArtifactRefV1<'frontier-candidate'>;
  readonly candidateId: string;
  readonly directionId: string;
  readonly thesis: string;
  readonly canonicalRenderRef: OwnerScopedArtifactRefV1<'canonical-render'>;
  readonly diversityFingerprintHash: string;
  readonly productEligibilityHash: string;
  readonly copyRiskDecisionHash: string;
  readonly nearestEarlierDistance: number | null;
}
```

The envelope hash covers the canonical body. The new `portfolio-presented` run event names the exact
artifact and the exact visible candidate refs. The reducer accepts it only for the current context
epoch and generation-path manifest, with a successful plan and successful candidate branches. It is
idempotent only for the exact same artifact; a different second presentation is a new run, not a
silent reorder.

Historical `portfolio-recommended`, `portfolio-comparison`, judge, and research-display contracts
remain frozen research vocabulary. They cannot authorize the product acceptance path.

### 5.5 Acceptance without a quality claim

Product acceptance changes its binding from `recommendationRef` to `presentationRef`. The resolver
requires the requested candidate to occur exactly once in `presentation.entries`, re-parses the
candidate and presentation artifacts from bounded bytes, and re-derives Tier A/Tier B plus copy-risk
commit eligibility.

The attended interaction still proves the authenticated user authorized this exact candidate,
context epoch, manifest, and presentation. It no longer doubles as a professional-readiness
attestation. `verifyHumanAttestedFloor` and calibrated floors remain frozen research/attended-study
authorities; they are not called by product commit.

The immutable acceptance decision and commit capability continue to bind operations, placement,
resources, dependency read-set, target fingerprints, and the final workspace CAS. Removing the
quality floor removes only an unsupported quality claim; it does not weaken structural, placement,
copy-risk, provenance, identity, expiry, or attended-action checks.

Operational logs may still record that an acceptance and commit occurred. Learning-signal readers
must not expose that event as a positive preference label.

---

## 6. Post-insert edit capture

### 6.1 Start and lifetime

A capture session starts only after a successful candidate commit receipt is verified and only when
the caller supplies explicit telemetry consent. Its immutable authority contains:

- workspace id, run id, accepted decision ref, commit receipt ref and receipt hash;
- the committed candidate's created root ids;
- the committed snapshot hash used as the baseline;
- a monotonic clock and an injected observation sink;
- an abort signal owned by the workspace/session lifecycle.

No consent returns a typed disabled session that attaches no observer and emits nothing.

The default bounds are exact and fail closed:

- at most 10,000 attributed nodes;
- at most 1,024 local tracked transactions;
- at most 64 emitted batches;
- 16 tracked transactions per full batch;
- at most 30 minutes from capture start;
- at most 64 KiB canonical bytes per emitted batch.

The session stops on explicit close, abort, workspace destruction, root-set deletion followed by a
final flush, or any bound. Cleanup is idempotent and detaches every observer once.

### 6.2 Which changes count

The observer listens at the local Yjs transaction boundary because that is the one seam shared by
atomic property edits, geometry gestures committed on release, and coalesced text editing.

It includes:

- local tracked user transactions;
- local undo and redo transactions, labelled as such;
- descendants added beneath an attributed generated root;
- deletion, reparenting, or movement of an attributed root/subtree.

It excludes:

- remote collaborators' transactions;
- renderer/layout previews and `ephemeral`/drag ticks;
- candidate commit itself and other system/bootstrap origins;
- selection, hover, viewport, tool, cursor, presence, and read-only activity;
- changes wholly outside the committed candidate roots.

An action touching both generated and unrelated nodes contributes only the generated-subtree portion.

### 6.3 Content-free observation

The capture code may compare before/after node state locally, but serialized output contains only:

- transaction and elapsed-time counts;
- counts of added, removed, moved/reparented, and otherwise changed attributed nodes;
- counts by closed edit category: `content`, `geometry`, `layout`, `style`, `component`, `variable`,
  and `metadata`;
- source counts for `direct`, `undo`, and `redo`;
- before/after hashes of a privacy projection;
- truncation/drop counters and the exact stop reason, when applicable.

The privacy projection contains node type, stable generated identity, parent relation, component-key
presence, finite geometry, and bounded text-length buckets. It replaces text, paint/material values,
resource bytes, names, plugin data, variable values, and all other content with type/presence markers
before hashing. The hash therefore proves that the summarized projection changed without hashing raw
user content.

Strict schemas reject extra keys. There is no field for selected candidate, ordinal, thesis, prompt,
raw operation, raw node, raw value, screenshot, or presentation order.

### 6.4 Batching and delivery

Every 16 included transactions close one deterministic batch. Explicit flush/close emits the final
partial batch. Batching uses counts, not wall-clock debounce, so replaying the same local edit stream
produces the same boundaries.

The sink is observational: a delivery failure can never roll back or block an editor mutation. A
failed batch remains in a bounded retry buffer and `flush()` returns a typed delivery result. When
the buffer or lifetime bound is exhausted, capture stops and reports exact dropped/unsent counts; it
never claims complete telemetry.

### 6.5 Server recording

The server adds a small `frontier-edit-capture` hexagon:

- a strict parser for `PostInsertEditBatchV1`;
- `recordPostInsertEditBatch` application logic;
- an append-only store port and memory adapter for the offline contract;
- explicit DI registration, but no newly mounted public transport;
- a read seam that returns only edit batches, never joins them into pick/rank labels.

Recording independently verifies the authenticated principal and exact tenant/workspace/run scope,
the acceptance decision, commit receipt content hash, monotonic batch sequence, policy hash,
idempotency key, canonical byte limit, and session bounds. Exact replay is idempotent. A reused key
with different bytes, a sequence gap/regression, a stale/foreign receipt, or an extra field is a typed
rejection.

The store's data model is keyed by commit receipt plus capture-session id. It is deliberately
separate from the generation run reducer so post-commit edits do not reopen or mutate a terminal run.

---

## 7. Error and deadline behavior

- Presentation parsing, qualification, distance computation, and artifact construction are bounded
  synchronous authorities. Any invalid or hostile value produces a typed refusal/error with no
  partial artifact.
- Presentation artifact storage and event append use the current run revision/head CAS. Losing the
  append race cannot publish an orphaned second presentation as current authority.
- Acceptance fails closed when only a historical recommendation exists; there is no compatibility
  fallback from presentation to recommendation.
- Edit capture never changes the user's document outcome. Observer bugs, clock failures, hashing
  failures, sink failures, aborts, and caps stop or degrade telemetry only, with sanitized typed
  results.
- Captured dependencies and intrinsics are used across async boundaries. Hostile mutation of ambient
  clocks, constructors, array helpers, or sink records cannot widen limits or change identity.

---

## 8. Testing strategy

### Presentation contracts and ordering

- Strict-envelope, byte/depth/width, freeze/detach, hash-reseal, and hostile descriptor tests.
- Admission mutations for each Tier A/Tier B/copy-risk/thesis/binding clause.
- Product acceptance of `floor.kind = 'not-evaluated'` and proof that changing floor or
  `qualityVector` cannot alter admission/order/acceptance.
- Hand-computed 1/2/3/4-candidate matrices pin seed, maximin step, both tie-breaks, `maxVisible`, and
  vector-shape refusal.
- Permutation property: every permutation of the same valid input set produces the same artifact.
- Mutations that restore input order, discard the least-diverse valid direction, inspect a quality
  field, or choose the opposite tie-break must fail focused tests.
- Static and schema assertions exclude forbidden quality/recommendation/rank vocabulary from the
  product artifact and public result.

### Durable presentation and acceptance

- Event/projection CAS, replay, context epoch, manifest, branch, ref-set, and artifact-byte closure.
- An old `portfolio-recommended` event alone cannot authorize product acceptance.
- Presented candidate membership is exact and unique; omitted/foreign/duplicated candidates fail.
- Acceptance re-runs gates/copy risk but does not call a readiness-floor verifier.
- Existing placement, dependency, source-map, materialization, copy-risk, and workspace-CAS mutation
  suites remain green.

### Edit capture

- Geometry, layout, content, style, component, variable, add, delete, move, undo, and redo cases each
  increment only their closed categories.
- Text editing across coalesced Yjs writes is observed; ephemeral preview ticks and commit/bootstrap
  writes are not.
- Remote and outside-subtree changes emit nothing; a mixed transaction attributes only generated
  nodes.
- Serialize every observation fixture and scan recursively for known prompt/text/paint/node-value
  sentinels and forbidden pick/rank/presentation fields.
- Exact 16/17, 1,024/1,025 transaction, 64/65 batch, 10,000/10,001 node, 64 KiB/max+1 byte, and
  30-minute boundary tests.
- Abort/close/destroy cleanup, sink failure/retry, buffer exhaustion, no-consent, and root deletion.
- Server exact replay, conflicting idempotency, sequence gap, wrong principal/scope/receipt/hash, and
  strict extra-key rejection.

### Whole-slice integration

An offline test builds multiple candidates with an injected renderer and gate authority, permutes
their input order, creates one diversity-only presentation, accepts a non-first entry, commits its
operations to a workspace, performs local edits, and records the resulting edit batch. The assertion
proves:

- presentation is invariant under input permutation and independent of quality/floor fixtures;
- the exact human-selected entry, not the first entry, is committed;
- no product artifact calls it recommended or carries a quality claim;
- changing the workspace produces edit evidence while the acceptance itself produces no feedback
  label;
- the final nodes remain native and editable.

---

## 9. File and ownership boundaries

- `frontier-portfolio` owns product admission and deterministic diversity presentation.
- `frontier-run` owns durable presentation publication and exact acceptance/commit lineage.
- `frontier-qualification` owns re-derived product gate eligibility; research floor verification
  remains separate.
- `@repo/workspace` owns local transaction attribution and privacy-preserving edit summaries because
  only it can distinguish tracked local edits from preview/system/remote writes.
- `frontier-edit-capture` owns authenticated, idempotent server recording of those summaries.
- React/client transport owns neither authority and is deliberately deferred.

Each boundary exposes an explicit factory or pure function. No import-time singleton, implicit module
registration, network call, or mounted route is introduced.

---

## 10. Acceptance criteria

The slice is complete when:

1. one strict `portfolio-presentation` artifact orders 1–3 product-qualified candidates solely by
   the frozen diversity policy;
2. changing any quality, judge, absolute-floor, or input-order value cannot change that artifact;
3. product acceptance requires the exact current presentation and no readiness-floor claim;
4. all previous placement/qualification/copy-risk/commit authorities remain closed and green;
5. a consented workspace session emits bounded content-free summaries for real local post-insert
   edits and excludes picks, previews, remote edits, and raw user content;
6. the server records those summaries with exact scope, receipt, sequence, hash, and idempotency
   checks without reopening the generation run;
7. the offline vertical proves presentation → human selection → native commit → edit capture with no
   network and no automated quality ordering;
8. full server, workspace, renderer, type, lint, format, and exact-range review gates pass.
