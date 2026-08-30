# Task 9 evidence-map audit report

Status: **PASS**. The companion map adds no executable arrow and does not alter the scene, manifest, runner, scenarios, ledgers, encoder, share export, or canvas.

## Coverage

| Measure | Count |
| --- | ---: |
| Raw scene elements | 9138 |
| Resolved rows | 9138 |
| Unique semantic owners | 1314 |
| Type: arrow | 3253 |
| Type: diamond | 767 |
| Type: ellipse | 16 |
| Type: rectangle | 530 |
| Type: text | 4572 |
| Trace: EMPIRICAL | 264 |
| Trace: MECHANICAL | 8863 |
| Trace: SCOPE | 11 |

- Rows SHA-256: `sha256:01cea1f0d446f7475df1accddaea656d6f8d0c8988f01f530860195ff5cb8d0d`
- Checked-in map file SHA-256: `sha256:fef2d18f8226570222faac6d637192fdd749e10a04ccab76305677726857827a`
- Duplicate IDs: **0**
- Missing raw element IDs: **0**
- Extra raw element IDs: **0**

Every raw shape, bound node label, arrow, bound arrow label, zone, passive card, and free header/title has one resolved row. Arrows and their labels inherit the bound source node as semantic owner; this is trace metadata only and creates no transition.

## Frozen input hashes

| Input | SHA-256 |
| --- | --- |
| scene | `sha256:e9893b965d1617a7eef897552a2855cf0b8fe75d59fcdd2a526765b85e36e364` |
| manifest | `sha256:49e1afed4eeded3cf573e238d4284674db6a887dc4b0adc8041c7ba1b0aef1e7` |
| evidenceLedger | `sha256:879f175c48445466f77d213504f119fa8734dcd9cd362df7a6a1f52ee8e2a809` |
| decisionRegister | `sha256:f8f89be8f98441f68e3516e3bbec8b2d5f1eafd21404384a970528920c90234f` |
| sourceRegistry | `sha256:40488c64affc6f1fc7ceb4cb4c0a7069183d3a6debc7ab655306a0fcbfd00965` |
| contradictions | `sha256:07f060287b85f2a9e13c018f06a229ba001bb9329ac5fff2e338b5e9a1f6ed65` |
| redTeam | `sha256:a9938f75ef25f4404849a9a33e73a1193291ac755e40ca411a84283a75a7e908` |
| catalog | `sha256:4ad144deaed4a6c562445f7745cb57e2cf6f4501430508c78610b2479d1fd6eb` |
| spec | `sha256:7938e1a84b3acd0ac85abec0ad0008d054e9fa1bfa4d879ac0535ff6c7613257` |
| plan | `sha256:d330f90bff44bf32335cc85a6864e91a824687db52ea94cce7837c64265754c5` |
| task7Brief | `sha256:297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16` |
| task7Oracle | `sha256:1ccbc7f1865d06985c3d348deb4a783c55794eccd6bdb1f7e864e3642aa73805` |

## Task 7 oracle provenance

| Pin | SHA-256 |
| --- | --- |
| Oracle-declared authoritative brief | `sha256:297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16` |
| Physical authoritative brief bytes | `sha256:297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16` |
| Manifest contract schema | `task7-contracts-v9` |
| Exact manifest contract | `sha256:f6ffcccd7ba3f1a79247eacac9008c1f49422e0aaa6f6f2cec064c2c7995cba8` |
| Oracle source file | `sha256:1ccbc7f1865d06985c3d348deb4a783c55794eccd6bdb1f7e864e3642aa73805` |

Generation reads and hashes the physical Task 7 brief, requires its bytes to match the oracle-declared brief SHA, validates the manifest's closed baseline shape, then validates the scene and manifest against the exact Task 7 v9 contract oracle. A content-matched regeneration cannot bless an absent or changed brief, a malformed manifest, a semantically stale Task 7 contract, a changed oracle source, or any other changed frozen input.

## Research registry freeze

The frozen research inputs contain exactly 72 claims, 77 sources, and 14 contradictions. Generation validates the complete contiguous C0001–C0072, S0001–S0077, and CT-001–CT-014 inventories and verifies every claim's source lineage, including claims not selected by a scene-owner profile. New C0059–C0072, S0065–S0077, and CT-013–CT-014 records remain unmapped unless an explicit semantic profile selects them.

## Evidence boundary

Only policy-bearing semantic nodes that are also present in the 376-node human-readable catalog may be `EMPIRICAL`. Their claims must be in the selected DR's claim spine, and their source IDs must equal the exact transitive union from `05-evidence-ledger.csv` and exist in `04-source-registry.csv`. Applicable CT references are derived from the decision register; applicable RT references are derived from the red-team scenarios that name each DR.

Transitions, transition labels, expanded recovery/submachine nodes, passive contracts, and implementation plumbing are `MECHANICAL`. Zones and canvas organization are `SCOPE`. These rows carry a non-empirical rationale and contract-specific invalidation condition and are forbidden from carrying claims, sources, CT, or RT references. Evidence attached to a policy node supports the named decision lineage; it does not claim that research validates the exact protocol mechanism.

## Semantic mapping audit

The audit checks 22 representative evidence families covering every explicit profile rule, then mutation-swaps unrelated families to prove the validator rejects cross-family decisions, claims, sources, contradictions, red-team references, and reversal lineage.

| Representative owner | Decisions | Claims |
| --- | --- | --- |
| `alg2_m_authorize` | DR-20 | C0029 |
| `alg2_m_intent` | DR-03 | C0011, C0042 |
| `alg2_a_authority_gate` | DR-08 | C0006, C0045 |
| `alg2_a_d22` | DR-09, DR-23 | C0001, C0007 |
| `alg2_a_creative_scope` | DR-04, DR-21 | C0036, C0038 |
| `alg2_a_taste_modalities` | DR-05 | C0023, C0031 |
| `alg2_a_design_debt` | DR-08, DR-09 |  |
| `alg2_a_ds_available` | DR-08 | C0006, C0045 |
| `alg2_a_no_existing_ds` | DR-09 | C0001, C0007 |
| `alg2_a_greenfield_seed` | DR-06 | C0040, C0041 |
| `alg2_b_strategy` | DR-06, DR-12, DR-22 | C0027, C0043 |
| `alg2_b_strategy_portfolio` | DR-07 | C0040, C0041 |
| `alg2_b_egress` | DR-20, DR-21 | C0028, C0030 |
| `alg2_b_compile_ast` | DR-10 | C0018, C0053 |
| `alg2_b_apply` | DR-10, DR-11, DR-19 | C0024, C0025 |
| `alg2_b_semantic_checkpoint` | DR-15 | C0024, C0026 |
| `alg2_b_cost_settle` | DR-12, DR-22 |  |
| `alg2_c_validation_barrier` | DR-01, DR-17 | C0033, C0056, C0057 |
| `alg2_c_repair_eligibility` | DR-14, DR-22 | C0019, C0022 |
| `alg2_c_preview_payload` | DR-11, DR-15 | C0024, C0026 |
| `alg2_c_approval_request` | DR-20 | C0029 |
| `alg2_c_cm100` | DR-11, DR-19 | C0024, C0025 |

The corrected separations are explicit: `alg2_a_ds_available` belongs to existing-design context (DR-08), `alg2_a_no_existing_ds` to latent-system uncertainty (DR-09), and only `alg2_a_greenfield_seed` remains greenfield planning (DR-06). `alg2_m_authorize` and AP000–AP030 use only the direct permission/human-approval lineage DR-20 → C0029 → S0031; `alg2_b_egress` alone retains the injection/minimization lineage C0028/C0030. `alg2_a_design_debt` and `alg2_b_cost_settle` remain MECHANICAL because the ledger has no direct claim validating their exact consistency-versus-quality/debt assessment or cost-settlement protocol.

## Fail-closed validator

The validator rejects unknown or missing top-level, input-hash, Task 7 provenance, and row fields; wrong artifact or description literals; malformed/null rows; missing/duplicate/extra rows; wrong type, semantic owner, module, role, or group rule; unsupported group-rule registries; container/owner cycles; invalid DR/claim/source/CT/RT references; decision-to-claim and claim-to-source mismatches; evidence on non-empirical rows; missing rationale or reversal conditions; stale row hashes; malformed or semantically stale manifests; and stale frozen-input hashes.

## P0 / P1 / P2 self-audit

### P0 — 0 blockers

No element is uncovered, duplicated, or allowed to create an executable edge. No empirical row is source-free.

### P1 — 0 blockers

The exact frozen scene, manifest, ledger, decision register, Task 7 oracle source, physical authoritative brief bytes, oracle-declared brief SHA, Task 7 v9 schema, and manifest-contract SHA are pinned and validated. The 72-claim ledger, 77-source registry, 14-entry contradiction log, red-team catalogue, human-readable catalog, spec, and plan hashes are pinned as additional provenance. All 22 evidence-family representatives have exact decision, claim, and source lineage.

### P2 — 0 open findings

Container and semantic-owner cycles return stable input issues, malformed rows never escape as exceptions, the report is freshness-tested byte-for-byte, and mechanical reversal conditions now name the exact node, label, arrow source/guard/target, passive contract, or explicit-owner contract that invalidates the trace. The 376-node catalog boundary remains deliberate: expanded Task 6 machinery is `MECHANICAL`, never silently promoted by prefix.

## Verdict

The 9,138/9,138 trace is complete for the frozen inputs. Any change to a pinned input, Task 7 oracle, row schema or resolution, group rule, evidence lineage, reversal/rationale boundary, or generated report fails validation or freshness verification until explicitly re-audited.
