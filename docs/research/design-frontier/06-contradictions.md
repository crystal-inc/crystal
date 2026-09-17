# Contradiction log

`contradicts_claim_ids` w ledgerze pozostaje puste tam, gdzie źródła mierzą różne współistniejące efekty zamiast logicznie sprzecznych claimów. Ten log przechowuje napięcia konstruktu (`CT-001–CT-012`) bez fabrykowania claim-vs-claim contradictions; przyszły rekord ledgeru otrzyma ID konkurenta tylko wtedy, gdy population, intervention i outcome są rzeczywiście porównywalne.

Status: active. A contradiction is recorded before synthesis, not explained away implicitly.

## CT-001 — Similarity is useful for retrieval but insufficient for identity

- **Supporting candidate discovery:** S0001, S0002 and S0004 show that structure, visuals and semantics can retrieve or detect related UI elements.
- **Against automatic canonicalisation:** none of these sources establishes that visually or semantically related elements share the same component contract, token identity or intended governance.
- **Current interpretation:** retrieval and canonical merge are separate decisions. Similarity can generate candidates; identity requires declared bindings or stronger multi-source evidence.
- **Decision impact:** Q4.1, Q4.2 and Q4.3 remain open.

## CT-002 — Inspiration retrieval is feasible but its quality effect is unknown

- **Capability evidence:** VINS retrieves structurally and visually similar designs.
- **Facilitation evidence:** a meta-analysis of 43 design-example experiments finds average novelty/quality gains, and near/far inspiration supports different feasibility/uniqueness outcomes. CreativeConnect supports decomposed recombination for graphic ideation.
- **Fixation evidence:** the same meta-analysis finds more copying and fewer categories, while a GenAI visual-ideation experiment finds more fixation and lower fluency/variety/originality.
- **Missing outcome:** no reviewed study directly compares prompt-only, whole-screen, local/decomposed and formal-design-system references on final multi-screen UI attractiveness, brand fit, usability and maintainability.
- **Current interpretation:** reference use is a controllable intervention with dual effects. First-party/local precedents should be separated from near and far exploratory references; every reference needs a declared role and provenance.
- **Decision impact:** Q1.2 remains conditionally ranked rather than universally resolved.

## CT-003 — Declared token semantics versus inferred repeated values

- **Declared-system evidence:** DTCG 2025.10 supports explicit type, value and reference semantics.
- **Inference gap:** the standard does not make repeated literals tokens and does not specify reconstruction from use.
- **Current interpretation:** declared token identity is evidence; literal clustering is a probabilistic proposal that must preserve provenance and abstain when roles conflict.
- **Decision impact:** Q4.1 and Q4.3 remain open.

## CT-004 — Rich metadata improves fidelity but can damage implementation abstractions

- **For richer context:** Figma2Code reports that Figma metadata materially improves visual fidelity compared with image-only input.
- **Against literal use:** the same paper attributes weak responsiveness and maintainability partly to models copying absolute positions and primitive visual attributes.
- **Current interpretation:** structured metadata is evidence to interpret, type and compile; it is not a code-generation instruction stream. Context amount and context transformation are separate variables.
- **Decision impact:** Q3.2, Q5.1 and Q9.3. An unfiltered full-context dump remains disfavoured, but metadata retrieval remains likely useful.

## CT-005 — Better critique is not the same outcome as a better design

- **For critique:** UICrit and visual-prompting systems improve the relevance/localisation of generated UI comments under targeted prompting.
- **Against automatic refinement:** UICrit does not apply the comments and re-evaluate the UI; only 13.1% of zero-shot comments in its collection pipeline were approved by designers.
- **Positive adjacent evidence:** designer-aligned feedback improves UI generators when used as training data; a frontend critic-in-the-loop increases its own visual metrics.
- **Counterweight:** the frontend study bundles critic, improver and selector, partially reuses its evaluator for selection, incurs large cost and can reduce code quality across rounds.
- **Current interpretation:** rich external feedback is valuable; mandatory same-model aesthetic self-critique remains disfavoured. Diagnosis, proposed change and commit must be separate.
- **Decision impact:** Q6.1–Q6.3.

## CT-006 — Iteration helps measurable repair but is not monotonically better

- **For iteration:** 1D-Bench generally improves render success and often visual similarity through component-level edits with execution feedback.
- **Against universal iteration:** repair post-training is limited/unstable; critic-in-the-loop reports best-over-cycles above the last cycle and a code-quality regression; a constrained SVG study reports best-of-N matching or beating local refinement.
- **Current interpretation:** targeted repair is likely when a trustworthy, outcome-specific oracle exists. Open-ended taste should use a small diverse portfolio and independent/user selection before local repair.
- **Decision impact:** Q2.2, Q6.2 and the stopping policy.

## CT-007 — Streaming affects waiting/agency; final-quality effect is unresolved

- **For visible progress:** controlled waiting studies find effects on perceived duration, ambiguity and frustration; current products demonstrate steer-before-final capability.
- **Against quality inference:** the wait study found no downstream task-performance improvement, and no reviewed native-design experiment isolates streaming format and final design quality.
- **Current interpretation:** telemetry, provisional preview and canonical commit must be evaluated separately. A live-looking canvas is an interaction property, not evidence of a better design; wcześniejszy steering lub anchoring mogą jednak pośrednio zmieniać rezultat, więc causal effect na final quality pozostaje nieznany.
- **Decision impact:** Q8.1–Q8.3.

## CT-008 — Professional preference is evidence, but not one universal taste

- **For expert/community judgment:** professional comparisons are more relevant than ungrounded model self-scores for many aesthetic choices.
- **Against simple consensus:** DesignPref reports low agreement (Krippendorff alpha approximately 0.25) among 20 professional designers and benefits from personalisation.
- **Current interpretation:** quality requires hard gates plus target-population/brand-specific preference with uncertainty. Majority vote cannot silently become a universal beauty objective.
- **Decision impact:** Q7.1–Q7.3 and candidate selection.

## CT-009 — Human/model initiative trades quality against diversity and ownership

- **For model initiative:** a large creative-ideation RCT found model-led rewrite increased rated quality.
- **Against uniform autonomy:** the same intervention reduced diversity and ownership; reflective human-led assistance improved quality while preserving those outcomes.
- **Current interpretation:** autonomy is a policy conditioned on scope, uncertainty, risk and user preference, not a single maturity axis. Transfer to UI remains indirect.
- **Decision impact:** Q2.2 and profile/scheduler design.

## CT-010 — A structured brief can expose intent while degrading iteration

- **For structure:** WireGen and DesignWeaver suggest that domain structure, constrained representations and explicit creative dimensions can improve wireframe pipelines or design-space exploration.
- **Against “more structure = better design”:** Brief2Design improved requirement visibility but did not improve artifact diversity or Creative Support Index, reduced completion, and exposed a component-to-whole integration gap.
- **Current interpretation:** free-form input, an editable structured brief and direct manipulation are complementary surfaces. Structure should be adaptively disclosed and continuously previewed at whole-composition level; it is not a mandatory form to finish before designing.
- **Decision impact:** Q1.1 remains a hybrid architecture decision, not a prompt-template decision.

## CT-011 — More remembered history can produce less accurate project state

- **For richer history:** long-horizon work needs decisions, exceptions, failure traces and state transitions that are not visible in a current screenshot.
- **Against indiscriminate accumulation:** LongMemEval shows full history below oracle evidence and information loss from summary-only memory; IFCMemoryBench shows material degradation when assistant answers or complete turns are ingested; LongMemEval-V2 finds evidence slices and failure-aware notes more useful than full trajectories.
- **Current interpretation:** the canonical design remains source of truth. Memory stores typed, versioned, source-linked decisions, invariants, exceptions, preferences and failures; rolling summaries are rebuildable caches, and model prose is not promoted to fact without provenance.
- **Decision impact:** Q3 and Q10; a full-project context dump and one rolling-summary memory are both disfavoured.

## CT-012 — Pairwise and rubrics improve judging without creating an oracle

- **For pairwise/rubrics:** WebDevJudge finds pairwise judging materially stronger than single-answer grading and query-grounded rubrics improve human agreement.
- **Against a universal automated judge:** UI-specific MLLM evaluation reaches only about 35–38% exact absolute and 53–60% pairwise agreement; WebDevJudge's best automated result remains below humans; TASTE finds no tested judge above 0.55 macro agreement across professional graphic-design criteria.
- **Current interpretation:** pairwise and task-specific rubrics are preferred measurement formats, not truth guarantees. Automated judges may triage, diagnose and rank with calibration; final contextual/aesthetic selection retains disagreement, uncertainty and target-population evidence.
- **Decision impact:** Q0.1, Q0.2 and Q9; one scalar quality oracle is rejected.

## CT-013 — Structured validity helps the contract while model-facing format can change semantics

- **For structure:** GameUIAgent separates JSON validity from perceptual failure (`C0059`) and finds a bundled schema/domain/repair contribution (`C0060`); SpecifyUI supports a controllable hierarchical specification as part of a larger system (`C0018`); JSONSchemaBench finds that constrained decoding need not reduce downstream performance in its tested tasks (`C0061`).
- **Against universal neutrality:** constrained decoding and format-requesting prompts can degrade some instruction-tuned/generative tasks (`C0062,C0063,C0066`), while informationally equivalent formats can produce large model-by-dataset differences (`C0064,C0065`).
- **Missing comparison:** no reviewed UI experiment isolates strict JSON, JSX-like and compact DSL over the same typed AST, model, renderer, budget and retry policy.
- **Current interpretation:** canonical typing/validation and model-facing syntax are separate decisions. Parseability is not design quality; no serialization receives a universal prior independent of model/task. `D33-01` is a reversible architecture hypothesis, not a demonstrated winner.
- **Decision impact:** Q5.2, `D33-01–D33-04` and `BR-013`.
- **Reversal:** a replicated matched UI ablation demonstrates format invariance or a stable winner across relevant models and tasks without shifting correction cost.

## CT-014 — Semantic macro actions reduce horizon while closed action spaces can lose expressiveness

- **For hierarchy and flexible macro actions:** ReDesign's hierarchy plus local verification beats its matched linear Tool Agent in raster reconstruction (`C0067`); SWE-agent's LM-oriented edit interface beats shell-only on its benchmark (`C0069`); flexible macro actions reduce horizon/training collapse (`C0070`); dependency planning can reduce serial latency (`C0072`).
- **Expressiveness counterweight:** CodeAct improves complex tool composition over compared text/JSON action formats (`C0071`), and the official capability record shows that a native envelope can carry typed arguments or a constrained raw-text DSL (`C0068`).
- **Missing comparison:** no native-design study isolates primitive calls, semantic tools, declarative subtrees and executable/code actions under equal authority, model, validation and budget.
- **Current interpretation:** prefer testing dependency-aware, flexible semantic patches, but retain bounded escape hatches and observation boundaries. Neither one primitive per node nor one fixed subtree size is justified as a universal policy.
- **Decision impact:** Q5.1, Q5.2, Q8.1 and `D34-01–D34-04`.
- **Reversal:** a matched native-design benchmark shows a different fixed action surface dominates on quality, edit locality, latency, correction cost and safety.
