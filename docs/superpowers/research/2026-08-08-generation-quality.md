# What actually makes AI-generated interface design good — state of the field, August 2026

Research date: 2026-08-08. Sources are dated individually; where the newest thing I could find predates 2026 I say so.

**Evidence labels used throughout:**

- **[M] measured** — controlled experiment, ablation, or human-rater study with numbers.
- **[P] practitioner** — hands-on report by someone who does not sell the tool.
- **[V] vendor claim** — the seller's own description or demo. Not evidence of pipeline quality.
- **[C] convergence** — multiple independent parties adopted the same design, which is weak evidence about *what people believe works*, not about outcomes.

**Modality caveat, applied everywhere:** our generator emits a **native editable document tree** (frames, text, fills, auto-layout) rendered on canvas. Almost all published evidence is about **code generation** (HTML/React) or **image generation**. A mechanism transfers only if it does not depend on executing code or on diffusion sampling. Each mechanism below carries an explicit transfer note.

---

## 0. Headline answer

Ranked by measured effect size × transferability to a native editable design tree:

1. **Programmatic verifiers instead of model judges.** 2D-poster verification F1 **0.21 → 0.79**; verifier-guided generate-check-repair **23.4% → 89.6%** human pass rate; needs ~10 labelled examples; **detailed feedback beats binary by ~24 points.** (§2.7a)
2. **An optimizer/projection step after generation.** Alignment **0.054 → 0.009** (~5×) and overlap 1.636 → 0.906 *while FID also improves* — not a quality trade. Removing the solver in the 3D analogue collapses in-boundary 94.9 → 14.1. (§2.7b)
3. **How the tree is serialized.** FID **27.87 → 2.08** and **−29% tokens** from coordinate encoding alone, with a 1.5B model beating 175B. (§2.8)
4. **Retrieval of exemplar layouts.** FID **13.59 → 3.45**; works with K=1; dynamic vs random exemplar choice alone is FID 8.15 → 3.23. (§2.3)
5. **Structure-then-content hierarchy.** Replicated across six papers, and the gain *grows* with complexity (+48% relative on long pages). Our data model makes this native. (§2.0, §2.6)
6. **An explicit, machine-checkable plan before realization.** Planning alone is worth **+0.24 (+57% relative)** in the cleanest ablation — about 2.7× the value of the entire revision-loop stack in the same system. **But >25% of stated rationales go unimplemented, so the plan must be *scored*, not narrated.** (§1a, §3.0)
7. **A schema as target representation, strictly validated and repaired** — worth **+3.1/10** in the one system whose output format matches ours. Emit under a grammar with token healing rather than prompted JSON, and keep optional fields genuinely optional. (§2.1, §2.8)
8. **A component registry the generator assembles from**, rather than a style guide it is asked to obey — 95.08% compliance vs 84% for injected context. Models use component patterns in **0.24–19%** of output unless forced. (§1b, §2.7d)
9. **Deterministic-checker rewards for computable properties** — −60% accessibility violations with visual quality preserved. Geometry rewards first, aesthetics second. (§2.7c)
10. **Sketch-based designer feedback for training** — 0.80 win rate vs GPT-5's 0.67, **and conventional ranking RLHF was worse than no tuning at all.** (§2.2)
11. **Best-of-N with a trained layout reward model** — +3.6% at inference, ~+3% via RL. Modest but real. Contrast with #1. (§2.5)
12. **Screenshot-grounded VLM revision — last and smallest.** +0.05 in the one clean ablation, plateaus at 3–4 iterations, degrades on already-good input (r = −0.96), snowballs errors across turns, and is confounded by render fidelity. Useful for **overlap and balance** specifically. **Do not use it for alignment, and do not make it the primary quality gate.** (§2.4)

Actively undercut by 2026 results: **natural-language self-critique without external feedback**, **LLM-as-judge selection**, and **hard constrained decoding used as a quality lever**.

**Four results that should change how we build, more than anything else here:**

- **"Design theater"** — >25% of the design rationale generative UI tools state is not implemented in what they produce (34% for functional requirements). The direction→realization link is exactly where the field fails, and it fails while narrating success. (§3.0)
- **"Pattern over pixels"** — models systematically override an element that deviates from a repeated pattern with the pattern-consistent value: 69.78% bias rate on widths, 80.22% on font sizes, *while correctly identifying the anomaly*. Genericness measured at the mechanism level, and it means an intentional design decision is the thing models are most likely to destroy. (§5.2)
- **DesignPref** — 20 professional designers agree on pairwise UI design preference at α/κ ≈ **0.25**, majority-vote aggregation for reward modelling is ineffective, and personalized models win with 20× fewer examples. A single global "good design" score has a low ceiling by construction. (§5.1)
- **Feed the tree, not the render** — across 9 MLLMs, code-only input beat image-only input on design repair (6.53–6.70 vs 5.47–5.81) and combining the two did not help. (§2.4a)

**And one number to keep in view:** AI-generated UI averaged **9.8 design-guideline violations per project vs 1.74** for human projects, 76% of them component-related (§2.7c). That is the size of the gap we are closing.

**Three results that should change how we build, more than anything else here:**

- **"Design theater"** — >25% of the design rationale generative UI tools state is not implemented in what they produce (34% for functional requirements). The direction→realization link is exactly where the field fails, and it fails while narrating success. (§3.0)
- **"Pattern over pixels"** — models systematically override an element that deviates from a repeated pattern with the pattern-consistent value: 69.78% bias rate on widths, 80.22% on font sizes. This is genericness measured at the mechanism level, and it means an intentional design decision is the thing models are most likely to destroy. (§5.2)
- **DesignPref** — 20 professional designers agree on pairwise UI design preference at Krippendorff's α = **0.25**, and majority-vote aggregation for reward modeling is ineffective while personalized models win with 20× fewer examples. A single global "good design" score has a low ceiling by construction. (§5.1)

---

## 1. Direction-before-realization: does our prior conclusion hold?

Our prior conclusion had three claims. They fare differently.

### 1a. "Plan the direction before the tree" — SUPPORTED, and more strongly than I expected

There are now **three separate 2026 ablations that remove a planning stage and measure the cost.** This is the leg of our thesis I initially judged untested; it is not.

**[M] MM-WebAgent** — Yan Li, Zezi Zeng, Yifan Yang et al. (**Microsoft Research Asia** et al.), arXiv:2604.15309, **2026-04-16**. On MM-WebGEN-Bench (120 curated webpages, 11 scene categories), GPT-5.1-as-judge overall score:

| Configuration | Overall |
|---|---|
| One-shot (no planning, no reflection) | **0.42** |
| + hierarchical planning only | **0.66** |
| + local reflection | 0.68 |
| + local + context reflection | 0.70 |
| + all reflections (global, sees HTML + screenshots) | **0.75** |

**The planning stage alone is worth +0.24 (+57% relative). All three reflection layers together add +0.09.** Human study: 50 annotators, 78.99% win rate.

Crucially, the planning is split exactly the way our architecture would split it: **global layout planning** (section hierarchy, ordering, spatial organization) then **local element planning** (per-component role / constraint / style specs). That maps onto frames-then-children.

- URL: https://arxiv.org/abs/2604.15309
- **This is the strongest single number for direction-before-realization in the literature, and it says the plan is worth ~2.7× more than the entire revision-loop stack.**

**[M] DesignAsCode's Semantic Planner ablation** (Microsoft Research; arXiv:2602.17690), on Crello:

| | Validity↑ | Alignment↓ | CLIP↑ | Layout↑ | Colour↑ |
|---|---|---|---|---|---|
| Full | 0.9521 | 0.0008 | 0.6287 | **63.67** | 68.42 |
| w/o Semantic Planner | 0.9389 | 0.0004 | 0.5896 | **52.78** | 64.25 |
| w/o Visual Reflection | 0.9357 | 0.0025 | 0.6299 | 58.97 | 60.99 |

**Removing the planner costs ~11 points of Layout score** and degrades every aesthetic metric. Note the planner matters *more* for Layout than the visual reflection does.

**[M] LaTCoder** ("Layout-as-Thought") — Yi Gui, Zhen Li et al., **KDD 2025**, arXiv:2508.03560. Divides the design into blocks, runs chain-of-thought per block, assembles with explicit positioning. **TreeBLEU +66.67%, MAE −38%** (DeepSeek-VL2), human preference >60%. Layout as an explicit reasoning step rather than free generation.

**[M] PrototypeFlow** (Yuan et al., CSIRO's Data61 / UNSW / Monash / ANU; arXiv:2412.20071, v3) is the closest published system to our modality: it outputs **editable SVG prototypes plus JSON**, not code. Its pipeline puts a *Theme Design Module* first, which generates an enhanced theme description ("narrative guide") and retrieves k=2 exemplars, then orchestrates three sub-modules (Text, Image, Icon) that share a cache pool for coherence.

Ablations (FID, lower is better):

| Configuration | FID |
|---|---|
| Full system | 23.76 |
| − knowledge retrieval | 42.56 |
| − theme description generation | 28.43 |
| baselines | ~54–69 |

Removing the direction stage (theme description) costs 4.7 FID and, per the authors, introduces "localized color disharmonies" and inconsistent component styling. Removing retrieval costs 18.8 FID.

- URL: https://arxiv.org/html/2412.20071v3
- **Caveat that matters:** FID measures distributional similarity to a reference corpus of existing UIs. It structurally *rewards looking typical*. So this ablation supports "direction improves coherence" but cannot support "direction improves distinctiveness" — arguably it measures the opposite axis. This is a real limit on how much weight the number carries for us.
- Base work is 2024 with later revisions; not a 2026 result.

**[M] GameUIAgent** (Zeng, An, Liu, Zhao; SUSTech / Tsinghua / Zhongguancun Academy; arXiv:2603.14724v1, 2026-03-16) also outputs an **editable Figma design tree** via a "Design Spec JSON" — a recursive node tree with geometry, fills, strokes, effects, text, and hierarchy (FRAME / RECTANGLE / ELLIPSE / TEXT), 6,000-token budget per call. Notably, the authors state their six-stage pipeline has **no separate explicit planning stage**; the intermediate representation *is* the structure. Its ablation is about the schema, not a plan (see §2.1).

- URL: https://arxiv.org/html/2603.14724v1

**[M] DesignAsCode** — Ziyuan Liu, Shizhao Sun, Danqing Huang, Yingdong Shi, Meisheng Zhang, Ji Li, Jingsong Yu, Jiang Bian (**Microsoft Research Asia**). arXiv:2602.17690, **2026-02-06** (rev 2026-02-23). Explicitly a **Plan → Implement → Reflect** pipeline in which a **Semantic Planner** builds a **variable-depth element hierarchy** before implementation, plus Visual-Aware Reflection to fix rendering artifacts. Reports gains in both "structural validity and aesthetic quality." This is the clearest published instance of direction-before-realization where the *direction artifact is itself a hierarchy*, not prose.
- URL: https://arxiv.org/abs/2602.17690

**[M, small] SPRITE** — Yunshu Bai et al. arXiv:2604.18591, **2026-03-18**, CHI EA '26. Game-UI mockup → engine-ready assets via a **structured YAML intermediate representation that explicitly encodes container relationships and non-rectangular layouts**. Evaluated on a custom benchmark plus an expert developer study; the reported finding is that an explicit hierarchy IR outperforms direct code emission **when nesting is complex**.
- URL: https://arxiv.org/abs/2604.18591

**[M] Bridging Gulfs in UI Generation through Semantic Guidance** — Seokhyeon Park, Soohyun Lee, Eugene Choi, Hyunwoo Kim, Minkyu Kweon, Yumin Song, Jinwook Seo. arXiv:2601.19171, **2026-01-27** (v2 2026-02-09), **CHI '26**. Thematic analysis of UI prompting guidelines found design semantics are "hierarchical and interdependent"; the system uses semantics as "an intermediate representation between human intent and AI output." Comparative user study reports improved perceived control over intent expression and outcome interpretation, and more predictable iterative refinement. **No numbers available in the abstract** — see §8.
- URL: https://arxiv.org/abs/2601.19171

**[V/C] Portal UX Agent** (Li, Jiang, Selvaraj; arXiv:2511.00843, 2025-11) is explicitly specification-first: NL → explicit intermediate specification → deterministic renderer assembling from **vetted components**. The paper argues the middle layer improves consistency and traceability, but I could not extract a spec-first vs. direct-generation comparison with numbers. Architectural argument, not measurement.

- URL: https://arxiv.org/pdf/2511.00843

**[P, but the largest effect size in this document] Scaffolding beats model capability.** Michael Fairchild, Technical Program Manager for Accessibility at **Microsoft**, ran frontier models on accessibility-relevant UI generation ("AI-generated accessibility, an update — frontier models still fail, but skills change the game", dev.to, ~May 2026):

| Condition | Pass rate |
|---|---|
| Control (no guidance) | **12%** |
| Basic instructions | **60%** (+48.5 pp) |
| "Building Accessible UI" skill file + two-turn "Generate then Review" | **86%** (+74.6 pp) |

One model that scored 8% at baseline reached 86% with scaffolding. Conclusion: structured guidance dominates raw model capability.
- URL: https://dev.to/mfairchild365/ai-generated-accessibility-an-update-frontier-models-still-fail-but-skills-change-the-game-5629
- Caveats: single practitioner, model roster reported inconsistently across the page and search snippets, and the referenced GitHub repo 404s. The *deltas* were consistent across readings. Treat the magnitude as indicative, the direction as well-supported (it agrees with the registry-vs-instruction result and with UI-Bench's tool-over-model finding).

### 1b. "One design-language contract shared across the screens of a direction" — STRONGLY SUPPORTED, and the industry standardized it in 2026

This is the leg that got real-world validation between May and August 2026.

**[V, but load-bearing] DESIGN.md** — Google Labs open-sourced the DESIGN.md draft specification on **2026-04-21**. It is a portable, machine-readable design-language contract: YAML front matter with tokens plus Markdown prose carrying rationale and constraints. Eight canonical ordered sections: Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Components, Do's and Don'ts. Apache-2.0. Ships with a CLI that **lints, diffs and exports** — eleven rules including broken token references, missing primary colors, and WCAG AA contrast at 4.5:1 minimum. Exports to Tailwind v3/v4 and W3C Design Token Format.

Google's framing: "Instead of guessing intent, AI agents can know exactly what a color is for, and can validate their choices against WCAG accessibility rules."

- Announcement: https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-design-md/ (2026-04-21)
- Spec repo: https://github.com/google-labs-code/design.md
- Origin: it began as Google Stitch's internal portable design-system format, added to Stitch in a March 2026 update alongside multi-screen generation (up to five screens at once).
- **This is a vendor artifact, not a measured result.** No quantitative claims are made in the announcement. What it *is* evidence for: the design-language-contract idea is now a cross-tool interchange format that Claude Code, Cursor and Copilot are expected to consume, i.e. our design decision is aligned with where the ecosystem went. It is **not** evidence that it improves output.

**[M] The measured version of this claim** is a CHI 2026 study: *Design System-Compliant User Interface Generation with LLM Agents: A Comparative Study of Context Engineering Strategies* (CHI '26 Extended Abstracts). It compares three ways to feed a design system to an LLM agent:

| Strategy | Design-system compliance |
|---|---|
| Registry-based (assemble pre-built components) | **95.08%** |
| Context-based (inject task-relevant style guide) | lower |
| Instruction-based (whole style guide in prompt) | lowest |

Conclusion in the authors' words: shifting adherence "from LLM interpretation to component-level pre-validation provides a more reliable and scalable path." Only moderate overhead reported.

- DOI: https://doi.org/10.1145/3772363.3798616
- **Limitation:** the exact per-strategy numbers for context- and instruction-based, sample size, and which design system was used, I could **not** retrieve — the ACM DL page returns 403 to automated fetch and there is no arXiv preprint. Only the registry figure (95.08%) and the ordering are confirmed. This is a 4-page Extended Abstract with an exploratory pilot as Study 2, so it is a small result, not a definitive one.

**[C] Independent convergence on the same shape:** Nielsen Norman Group published *UX-Context Design* on **2026-07-24** (Tony Alicea), proposing a `UX.md` companion to `DESIGN.md` holding research synthesis as constraints, interaction standards, glossary, user models, world models. NN/g is explicit that this is a **hypothesis**: "Our experiments suggest that curated UX context improves AI-generated UI" — with unanswered questions about efficacy metrics and scaling. Their stated failure mode without it: an AI "will default to whatever is most common in its training data."

- URL: https://www.nngroup.com/articles/ux-context-design/

**[V] Figma's version:** at Config 2026 (**2026-06-24**) Figma shipped agent **Skills** — reusable saved workflows/conventions shared across a team — plus context via file links: "paste a Figma file link, the agent gets the full structure — components, tokens, layout, and styles."

- https://www.figma.com/blog/config-2026-recap/
- https://www.figma.com/blog/agent-custom-tools-context-skills/

### 1b-bis. The one study that directly tests structured-and-staged against freeform — and it is not a clean win

**[M] Rethinking the UI of GenUI: A Tale of Two Designs** — Xiang Anthony Chen, Petridis, Deng, Bari, Ruofei Du, Yang Li (**Google Research + UCLA**). arXiv:2606.13843, **2026-06-11**. **24 UX designers and PMs** compared two interaction designs for a generative UI tool:

- **prompt-first / depth-first / high-fidelity** (the freeform default), versus
- **structured / breadth-first / low-fidelity** (approximately our proposal).

Findings, in the authors' framing:

- **Structured input surfaces key facets but adds friction.**
- **Breadth-first reveals more possibilities, but previewing many screens is hard.**
- **Professionals nonetheless preferred high fidelity** — because "it fits practice and GenAI heightens fidelity expectations."

- URL: https://arxiv.org/abs/2606.13843

**This is the most direct empirical test of our approach that exists, and it is a mixed verdict.** The structured/breadth-first design did what we would predict — surfaced the facets that matter, exposed more of the possibility space — and professionals still preferred the other one. Two readings, and I think both are true:

1. **The mechanism is right and the presentation was wrong.** Low fidelity was bundled with structure in this study. Our architecture does not require low fidelity — a design *thesis* can be planned first and still realized at full fidelity immediately. If we adopt structure-plus-breadth *without* the low-fidelity penalty, the friction finding is the one to design against and the preference finding may not apply.
2. **Or: structure genuinely costs something users feel**, and the cost has to be paid back in control and revision quality (which is exactly what Bridging Gulfs measured — Ease of Modification 3.71 → 6.00, §3.0c).

Either way: **"plan the direction first" is not a free win at the interaction layer, even if it is a win at the artifact layer.** The literature says users resist the friction. Magic Patterns' commercial answer (§8.3) is instructive — its `/Plan` mode drafts the plan *for* you and makes it editable, so the structure is offered rather than demanded.

### 1c. Refinement our prior conclusion needs

The two halves of our thesis have **very different evidential status**, and we were treating them as one idea.

- **Design-language contract (tokens, components, spacing, do/don't):** externalized, machine-checkable, industry-standard, and measured (95.08% compliance via registry). Strong.
- **Design *thesis* / information architecture / hierarchy principles:** almost entirely unmeasured. DESIGN.md deliberately does **not** cover it — its eight sections are all realization vocabulary (color, type, layout, elevation, shape, components). NN/g proposed UX.md precisely because that gap exists, and labels it a hypothesis. The only ablation touching it is PrototypeFlow's theme description (−4.7 FID), on a metric that cannot see distinctiveness.

**So: our conclusion is confirmed, but it needs splitting into three claims with very different evidential status.**

| Our claim | Status | Best evidence |
|---|---|---|
| **Plan the *structure* first** (section hierarchy, element specs, blocks-before-content) | **Well supported, large effects, replicated** | MM-WebAgent +0.24 (+57% rel.); DesignAsCode Layout 63.67 → 52.78; LaTCoder TreeBLEU +66.67%; UICopilot +48% rel. on long pages; DCGen +15% |
| **One design-language contract shared across screens** | **Supported and now an industry standard** | Registry-based compliance 95.08% vs context 84%; DESIGN.md, A2UI, Guidelines.md, Skills, `DESIGN.md` in Claude Design and Stitch |
| **Plan the *direction*** — a design thesis, art direction, information-architecture rationale, hierarchy *principles* | **Essentially unmeasured** | PrototypeFlow's theme description (−4.7 FID, on a metric blind to distinctiveness); Bridging Gulfs (measures perceived control, not artifact quality); NN/g's UX.md, explicitly labelled a hypothesis |

**Three consequences:**

1. **The structural-plan half is the strongest-supported thing in our architecture.** We were right, and by a bigger margin than we claimed — the plan was worth ~2.7× the entire revision-loop stack in MM-WebAgent's ablation.
2. **The vocabulary half should be enforced mechanically** (registry the generator assembles from + validator), not merely prompted. That is what the 95.08%-vs-84% result says, and DesignBench's 0.24–19% component-usage rate says models will not do it voluntarily.
3. **The direction/thesis half is genuinely open ground.** Nobody has isolated it. If we build it, we must measure it ourselves. And DESIGN.md's eight sections are all *realization vocabulary* — colour, type, layout, elevation, shape, components, do/don't — so even the industry standard stops short of it.

**And one thing to watch, from §3.0 and §5.2 together:** the two most important negative results in this document both attack the *seam* our architecture creates. Design Theater says stated rationale and produced artifact diverge >25% of the time. Pattern over Pixels says models flatten deliberate exceptions toward the pattern. **A direction artifact that is not machine-scored against the realized tree will reproduce both failures with better prose.** The plan has to be checkable, and the contract has to be able to express sanctioned exceptions, not only rules.

Two competing hypotheses we should not dismiss:

- **GameUIAgent, the other editable-tree system, explicitly has no planning stage** and reports 8.0/10 average VLM quality — it got its structure from the schema instead. A sufficiently strong schema may substitute for part of what we expect a plan to do.
- **The Google Research + UCLA study (§1b-bis) found professionals preferred the unstructured, high-fidelity alternative.** Structure has an interaction cost users feel.

---

## 2. Mechanisms, ranked by evidence

### 2.0 Decomposition — the best-quantified mechanism in the review

Generate the tree in pieces, validate each piece, assemble. Do not emit a whole document in one pass. Three independent 2026 measurements:

**[M] Evaluating LLM Trade-offs for Enterprise Automation** — Xavier Wrenn, Radoslav Raykov, Aleksandar Angelov, Hirokuni Kitahara, Yuji Watanabe, Anca Sailer (**IBM**). arXiv:2608.03311, **2026-08-04**. Six LLMs, 29 real automation scenarios, **2,784 runs**, generating structured nested workflow documents.

| Approach | Structural success |
|---|---|
| Monolithic generation | 31.5–82.8% |
| **Piecewise decomposition** (variable scaffolding → base block assembly → nested block generation) | **74.1–97.8%** |

`mistral-small` reached **95.7% at $0.01/workflow**; `mistral-medium-2505` managed 96.1% at **19× the cost**. The authors' conclusion: "piecewise decomposition enables smaller models to reach production viability, removing dependency on expensive frontier models."

- URL: https://arxiv.org/abs/2608.03311
- **Transfer: high.** Nested structured documents with parent/child blocks is structurally our problem. This is the closest thing to a direct measurement of our generation strategy, and the delta is large.

**[M] ExtractBench** — Nick Ferguson, Josh Pennington, Narek Beghian, Aravind Mohan, Douwe Kiela, Sheshansh Agrawal, Thien Hang Nguyen (**Contextual AI**). arXiv:2602.12247, **2026-02-12**. 12,867 evaluatable fields; schemas from tens up to **369 fields**; models GPT-5, GPT-5.2, Gemini-3 Flash/Pro, Claude 4.5 Opus/Sonnet.

Finding: "performance degrades sharply with schema breadth, culminating in **0% valid output on a 369-field financial reporting schema across ALL tested models**."

- URL: https://arxiv.org/abs/2602.12247
- **This is a cliff, not a slope.** It is the strongest available answer to "does a model degrade deep into a large structured output" — and the answer is that past some breadth it fails completely, in every frontier model.

**[M] ReDesign's "graceful verification"** (§4.1): per-expansion-step local **accept / prune / retry** stopped the error cascades that sank a ReAct-style whole-output agent baseline. **[M] GameUIAgent's post-processing** stage was worth **+2.2 Readability** (§2.1). **[M] MT-Web2Code** (arXiv:2608.03474, 2026-08-04) names **error accumulation across turns** as one of three primary agent failure modes. **[M] ComUICoder** (arXiv:2602.19276) uses segment → merge → element-wise feedback.

Every editable-tree system I found — GUIDE, BannerAgency, AI Prototyper, ReDesign, GameUIAgent — decomposes. **None** generates a whole document in one pass. That is convergence *and* it is now backed by the IBM numbers.

### 2.1 Schema and structured output — large effect, but with a serious 2026 counterweight

**[M] GameUIAgent ablation** (arXiv:2603.14724v1, 2026-03-16), 50 cases, DeepSeek V3, GPT-4o as VLM critic scoring Layout / Consistency / Readability / Completeness / Aesthetics on 1–10:

**[M] GameUIAgent ablation** (arXiv:2603.14724v1, 2026-03-16), 50 cases, DeepSeek V3, GPT-4o as VLM critic scoring Layout / Consistency / Readability / Completeness / Aesthetics on 1–10:

| Configuration | Validity | Avg score | Layout | Readability | Aesthetics |
|---|---|---|---|---|---|
| Full pipeline | 98.0% | **8.0** | 8.1 | 7.9 | 8.1 |
| − few-shot | 96.0% | 7.9 | 8.0 | 7.9 | 7.5 |
| − post-processing | 96.0% | 6.5 | 6.7 | 5.7 | 6.5 |
| − schema (no Design Spec JSON) | 100% | **4.8** | 4.9 | 4.7 | 4.8 |

Removing the schema costs **−3.1 points (p<0.001)** — by far the largest effect in the table. Note the trap: the no-schema variant scored **100% validity** while collapsing on quality. Validity and quality are orthogonal; a generator can be perfectly well-formed and bad.

Post-processing (repair / injection / enhancement) contributed **+2.2 on Readability** — mechanical repair, not model capability.

Few-shot exemplars cut node count 38% with only −0.1 perceptual impact; the authors call this a "perceptual blind spot" of the VLM judge.

**Transfer: direct.** This is the same modality as ours (recursive node tree → editable Figma).

**[C] Google's A2UI protocol** (described by Andrei Balmus, Grid Dynamics, **2026-02-17**) is the same idea as a wire protocol: agents emit **JSON blueprints against a whitelisted component catalog**, every message schema-validated before processing, invalid payloads rejected; clients map abstract components to native widgets. Motivation given: not executing untrusted agent code, cross-platform portability, and automatic design-system respect. v0.9 moved to "Prompt First" — schemas embedded in the system prompt plus post-generation validation.
- URL: https://www.griddynamics.com/blog/ai-agent-for-ui-a2ui
- No empirical data in the writeup; it is an engineering description.

#### The counterweight: schema validity is not quality, and hard constraints can cost semantics

**[M] The Constraint Tax: Validity–Correctness Tradeoffs in Structured Outputs for SLMs** — Jaideep Ray. arXiv:2605.26128, **2026-05-20**. Qwen2.5-0.5B, Qwen2.5-1.5B, SmolLM2-1.7B; **15,000 generations**.

| Metric | Prompt-only | Hard constrained decoding |
|---|---|---|
| Schema validity | 61.5% | **100.0%** |
| Answer accuracy | 19.7% | **11.0%** |
| Wrong-but-schema-valid outputs | 49.5% | **88.9%** |

On a deterministic calendar tool-call task, Qwen2.5-1.5B scored **91.5% executable accuracy with prompt-only JSON vs 48.0% with a hard tool-call schema** — both at 100% schema validity. The author's summary: "the error is semantic, not structural." Recommended practice, which we should adopt: report **schema validity, answer accuracy, executable accuracy, and wrong-valid-schema rate separately**.

- URL: https://arxiv.org/abs/2605.26128

**[M] Let Me Speak Freely?** — Zhi Rui Tam, Cheng-Kuang Wu, Yi-Lin Tsai, Chieh-Yen Lin, Hung-yi Lee, Yun-Nung Chen. arXiv:2408.02442, 2024-08-05 (rev 2024-10-14): "stricter format constraints generally lead to greater performance degradation" in reasoning. **Two years old and I found no 2026 paper overturning it.**

**[M] Reconciling this with GameUIAgent.** These are not contradictory once you separate three different things people call "schema":

1. **A schema as a *target representation*** (emit a node tree instead of prose/code) — GameUIAgent's win, +3.1 points. Keep.
2. **A schema as *hard constrained decoding*** (grammar-mask the sampler) — the Constraint Tax's loss, −8.7 points of accuracy in small models. Use with care, and never as a quality mechanism.
3. **A schema as *post-hoc validation and repair*** — GameUIAgent's +2.2 readability, ReDesign's accept/prune/retry, and **[M] CommitLLM** (arXiv:2607.17532, 2026-07-20) which raised format compliance from 22% to 98% but whose own conclusion is that "post-processing layers contribute more to quality improvement than the fine-tuning itself." Strongly keep.

So the defensible claim is narrower than "schema is the biggest lever": **having a structured target representation and validating/repairing against it is a large win; forcing the sampler into it is a separate decision that can cost semantic quality.**

**Two practical hazards worth recording:**

- **[M] Sampling config can destroy structured output independent of the model.** *Gauge Dependence and Structured-Output Corruption in Sign-Branched Repetition Penalties*, arXiv:2607.09791, **2026-07-09**: a repetition penalty of θ=1.3 dropped JSON schema-conformant validity **from 97% to 23%** across 200 real schemas.
- **[M] Few-shot will not teach rare node types.** *Categorical Prior Lock-in: Why In-Context Learning Fails for Structured Data*, arXiv:2606.11961, **2026-06-10**: ICL hits a sharp ceiling on categorical distributions and "fails to reproduce rare classes entirely." If our tree has uncommon node types, exemplars will not cover them — that needs a registry or a fine-tune.
- **[M] Grammar-constrained decoding is getting cheap**, if we do want it: *Efficient Grammar-Constrained Decoding via Parser Stack Classification*, arXiv:2608.03065, **2026-08-04**, reports **700× faster mask computation** on complex grammars.
- **[M] Schema handling is not portable across providers.** *TSCG* (arXiv:2605.04107, 2026-05-04) restored Phi-4 14B from **0% → 84.4%** accuracy at 20 tools via deterministic tool-schema compilation, and reports that Opus 4.7, GPT-5.2 and Sonnet 4 have "distinct operator-response profiles."

**Takeaway for us:** a structured target representation plus decomposition plus a validating repair pass is the core of the machine. Hard-constrained decoding is optional and not free.

### 2.2 Fine-tuning on designer feedback — beats frontier models

**[M] Improving User Interface Generation Models from Designer Feedback** — Jason Wu, Amanda Swearngin, Arun Krishna Vajjala, Alan Leung, Jeffrey Nichols, Titus Barik (**Apple**). arXiv:2509.16779 (v1 2025-09-20, v2 2026-02-16); published at **CHI '26**, Barcelona, 2026-04-13/17.

Method: on-policy sampling from a code LLM → 21 designers correct the samples using **commenting, sketching, and direct revision** → ~1,500 design annotations → train a reward model with margin-based contrastive learning → train the generator with **ORPO**.

Results (Elo and win rate, judged by 6 HCI experts):

| Model | Elo | Win rate |
|---|---|---|
| Qwen2.5-Coder 32B + **Sketch** | 1054 | 59% |
| Qwen2.5-Coder + Revision | 1026 | 54% |
| Qwen2.5-Coder + UIClip | 1009 | 52% |
| Qwen2.5-Coder (baseline) | 977 | 46% |
| Qwen2.5-Coder + **Comment** | 970 | 45% |
| Qwen2.5-Coder + Ranking (classic RLHF) | 962 | 44% |

Generalization:

| Model | Elo | Win rate |
|---|---|---|
| **Qwen3-Coder 30B + Sketch** | **1242** | **80%** |
| GPT-5 | 1121 | 67% |
| Qwen3-Coder 30B (untuned) | 1121 | 66% |

- URLs: https://arxiv.org/abs/2509.16779 · https://arxiv.org/html/2509.16779v2 · https://machinelearning.apple.com/research/designer-feedback
- Output: **HTML**, rendered headlessly to screenshots; Sketch files used for the design-editing feedback path.

**Three findings that should change how we think:**

1. **Sketch (spatial/geometric correction) > direct revision > comment (natural-language critique).** Comment feedback landed *below* the untuned baseline (970 vs 977), as did classic ranking RLHF (962). Language critique of visual design was the *worst* signal tested. This is the most direct evidence I found against relying on written self-critique. The paper also reports that in the **ranking condition, researcher–designer agreement on which UI was preferred was only 49.2%** — i.e. chance. **Pairwise ranking is a bad channel for design taste**, which lines up exactly with DesignPref's α = 0.25 (§5.1) and with TASTE's finding that aesthetic dimensions have the lowest inter-rater agreement (§5.4). Sketching produced *region-level* feedback; commenting produced only high-level feedback. Code released as `apple/ml-rldf`.
2. **A 30B open model fine-tuned this way beat GPT-5 by 80% vs 67% win rate.** For structured design output, alignment on design data outweighed frontier scale.
3. Designers' most frequent corrections: **field misalignment, text sizing, information hierarchy, overlapping text.** Geometry and hierarchy, not colour.

**Caveats:** the 6 judges were members of the research team (HCI experts, but not blind external designers); n=6 is small. Output is HTML, not a design tree — but the *feedback modality* finding (sketch beats prose) transfers directly and arguably transfers *better* to a tree, where a sketch correction maps onto concrete geometry.

**Transfer: high for the feedback-modality finding, medium for the pipeline.**

### 2.3 Retrieval / exemplar conditioning — the cheapest large win available

**[M] RALF** — Daichi Horita, Naoto Inoue, Kotaro Kikuchi, Kota Yamaguchi, Kiyoharu Aizawa. **CVPR 2024 Oral**, arXiv:2311.13602. Retrieves K=16 nearest-neighbour layouts by input image and feeds them to an autoregressive generator:

| | PKU FID↓ | Underlay↑ | Overlap↓ | Readability↓ |
|---|---|---|---|---|
| Autoregressive baseline | 13.59 | 0.43 | 0.019 | 0.0164 |
| **RALF** | **3.45** | 0.92 | 0.008 | 0.0128 |

CGL: FID 2.89 → 1.32. **A 4× FID improvement from retrieval alone** — and critically, "retrieval augmentation significantly enhances performance even with a *single* retrieved layout," improving moderately as K rises. That robustness is what makes it cheap.

**[M] LayoutPrompter** — Jiawei Lin, Jiaqi Guo, Shizhao Sun, Zijiang James Yang, Jian-Guang Lou, Dongmei Zhang (**Microsoft Research Asia**). **NeurIPS 2023**, arXiv:2311.06495. Training-free, and its *dynamic exemplar selection* is ablated on RICO:

| RICO Gen-T | mIoU↑ | FID↓ |
|---|---|---|
| Dynamic (retrieval-based) exemplars | **0.429** | **3.233** |
| Random exemplars | 0.251 | 8.154 |
| **RICO Gen-TS** | | |
| Dynamic | **0.552** | **1.458** |
| Random | 0.337 | 8.107 |

**FID 8.15 → 3.23 purely from choosing *which* exemplars to show.** Currency flag: 2023, GPT-3 era — but RALF (2024) and every 2026 system independently rely on retrieval, and nothing I found contradicts it.

**[M]** PrototypeFlow: removing knowledge retrieval moved FID 23.76 → 42.56 (+18.8, the paper's largest degradation). k=2 semantically retrieved exemplars.

**[M] The scope limit, and it matters.** GameUIAgent's few-shot ablation found the exemplar produced **no perceptual gain (Δ = −0.1) yet +38% node count and +42% colour diversity.** Their reading: exemplars drive *compositional richness* that the VLM judge is blind to — "a perceptual blind spot in VLM evaluation."

**So the honest statement is:** retrieval reliably improves **structural statistics and distributional realism** (FID, mIoU, alignment, overlap). Whether it improves *perceived* quality depends on whether the evaluator can see richness at all. Note also that node-count *reduction* (GameUIAgent) and richness *increase* are both reported as retrieval effects in different systems — the direction depends on the corpus.

**Related: extracting structure from references.** **SpecifyUI** (Yunnong Chen, Chengwei Shi, Liuqing Chen; arXiv:2509.07334, 2025-09-09) extracts a structured hierarchical **SPEC** intermediate representation *from reference UIs* via region segmentation + VLM, then composes across multiple references. User study, 16 professional designers: "significantly outperformed Stitch on intent alignment, design quality, controllability, and overall experience." Numeric values not retrievable — measured but unverified.

**Transfer: direct.** RALF, LayoutPrompter, LGGPT and DesignSense all operate on bounding-box + type trees — the same representation as ours. This is the part of the literature that transfers with no reinterpretation at all.

### 2.4 Screenshot-grounded revision — works, but bounded and self-limiting

**[M] UI2Code^N** (Zhen Yang, Wenyi Hong, Mingde Xu et al.; arXiv:2511.08195, 2025-11-11) reframes UI-to-code as **interactive visual optimization**: generate → execute → visually inspect → refine. Introduces **RVPO** (Relative Visual Policy Optimization), a preference-based RL method optimizing relative visual rankings among rendered candidates under execution feedback. A **9B** open model, trained by continual pre-training + SFT + RL, reported state-of-the-art on UI drafting, polishing and editing benchmarks, "even outperforming larger models," improving monotonically with iteration count.
- URL: https://arxiv.org/abs/2511.08195
- I could **not** extract the per-benchmark numbers or baselines (the PDF exceeded fetch limits and the abstract page omits tables). Treat the direction as measured, the magnitude as unverified by me.

**[M] GameUIAgent's two hard limits on this loop** — the most useful negative results I found:

- **Quality ceiling.** Improvement from the reflection loop correlates **r = −0.96** with initial quality. Revision loops help bad output and do nearly nothing for good output. Gain is bounded by evaluator headroom, not generator capacity.
- **Rendering-evaluation fidelity.** Adding gradients to the preview renderer *without* fixing layout **decreased** VLM scores by **1.00 point**, because better rendering exposes structural defects the flat renderer concealed. Render fidelity and judge behaviour are coupled: what you render determines what the critic can see.

**Transfer: direct, and this is a hard requirement for us** — we must render our tree faithfully before any critic looks at it, or the critic scores the renderer rather than the design.

#### 2.4a The result that should most change our instincts: feed the tree, not the render

**[M] DesignBench** (arXiv:2506.06251) directly compares input modalities for design repair and editing across 9 MLLMs:

| Design Repair (top models) | Score |
|---|---|
| Image-only | 5.47–5.81 |
| **Code-only** | **6.53–6.70** |
| Code + image combined | 6.25–6.85 |

Design Edit: image-only 7.37–7.67, **code-only 8.40–8.43**, combined 8.42–8.51. The authors' conclusion: "Code-only input consistently outperforms image-only input… Combining code and image inputs does not yield significant improvements."

**Our "code" analogue is the design tree itself, and it is far more legible than HTML/CSS** — typed, hierarchical, with explicit geometry and no cascade to reason about. This result argues we should feed the model the tree and treat the render as a supplementary signal at best. It is the opposite of the intuition that a design tool should lean on vision.

#### 2.4b Where visual grounding genuinely earns its place — and one better design

**[M] Rules own alignment; vision owns balance and overlap.** *SheetDesigner* (Qin Chen, Yuanyi Ren, Xiaojun Ma, Mugeng Liu, Han Shi, Dongmei Zhang; arXiv:2509.07473, 2025-09-09), 3,326 spreadsheets, seven-criterion protocol, outperforms 5 baselines by ≥22.6%. Ablation on a 5.20 total (GPT-4o):

| Removed | Total | Δ |
|---|---|---|
| **Rule-based reflection** | 4.784 | **−5.20%** |
| **Vision-based reflection** | 4.784 | **−2.33%** |

Per-criterion, the split *is* the finding: rules own **alignment** (0.880 → 0.827 without rules); vision owns **balance** (0.920 → 0.867 without vision) and **overlap**. The abstract says it outright: "through vision modality, MLLMs handle overlap and balance well but struggle with alignment, necessitat[ing] hybrid rule and visual reflection strategies."
- **For a design tree, alignment is exactly what we can compute deterministically.** Use rules there; reserve the VLM for the gestalt properties it is actually good at.

**[M] Rendering beats not-rendering, when the alternative is in-band self-critique.** *Iterative Self-Verification for Slide Generation* (Yunqing Xu, Xinbei Ma, Jiyang Qiu, Hai Zhao — SJTU/XJTU; arXiv:2502.15412, 2025-02-21). Renders JSON layout → MLLM Reviewer flags overlaps/overflow/misalignment → Refiner corrects the structured format:

| | Baseline | JSON-only refinement | **Visual self-verification** |
|---|---|---|---|
| Alignment & spacing | 2.0 | 2.1 | **3.0** |
| Logical flow | 3.0 | **2.6** | **3.8** |
| Visual appeal | 2.0 | **1.8** | **2.8** |
| Readability | 2.5 | 2.4 | **3.0** |

**Text-only refinement of the same JSON actively hurt two of four dimensions** (logical flow 3.0 → 2.6, visual appeal 2.0 → 1.8), while rendering-then-reviewing helped all four. LLM-judge metric, small scale.

**[M] DesignAsCode's Visual-Aware Reflection is a better-designed loop, because it is not self-critique.** The sequence is: render HTML → **an image-editing model produces an improved version of that raster** → a multimodal Refiner edits the structure conditioned on the *diff* between improved image, original render, and current tree. **One iteration only.** Removing it: alignment 0.0008 → 0.0025 (3× worse), Text 74.06 → 64.21, Layout 63.67 → 58.97.
- **This sidesteps "can a VLM judge?" entirely by replacing judgement with a generated target.** On the available evidence it is the best-behaved visual loop published, and it is the design I would copy if we build one.

**[M] Iteration plateaus and then hurts.** *Sketch2Code* (Ryan Li, Yanzhe Zhang, Diyi Yang — Stanford; arXiv:2410.16232): multi-turn feedback over 5 rounds gave **+7.1% visual similarity, +2.7% IoU** — real but small — and **performance plateaued or declined after rounds 3–4.** Models "struggled to pose effective questions"; human-asked questions were worth +1.49% layout similarity each vs +0.74% for AI-generated ones.

**[M] Deterministic-state routing beats visual polish.** *HTMLCure* (Jiajun Wu, Jian Yang, Tuney Zheng et al. — Beihang/PKU; arXiv:2605.26807, **2026-05-26**) routes repair by *browser state* rather than screenshots: score <40 → rewrite (90% success), 40–79 → targeted diagnosis-guided repair (95.4%), ≥80 → preserve (0% regression). At matched corpus size (12,392 examples, 27B): raw SFT 45.0 → filtered 48.2 → **state-refined 49.9** on HTMLBench; MiniAppBench 62.5 → 71.8 → **75.1** (+15.3 over raw SFT). Their framing: browser-state signal matters more than visual polish.

**[M] Two 2026 papers claim strong positives for visual feedback that I could not verify at all.** *VFLM / "Seeing is Improving"* (Junrong Guo, Shancheng Fang, Yadong Qu, Hongtao Xie — USTC; arXiv:2603.22187, 2026-03-23) identifies visual feedback as *the* critical factor and claims it "consistently outperforms advanced MLLMs, existing layout models, and code-only baselines" — **HTML builds broken, PDF over fetch limit, not a single number obtained.** Same for *GVR-Coder* (arXiv:2607.28073, 2026-07-30), "RL from dual rendering feedback" for SVG. **Treat both as claims only.**

### 2.5 VLM-as-judge and multi-candidate selection — the weak link, and 2026 made it weaker

If you plan best-of-N or a critique loop, the judge is the mechanism, and the 2026 evidence on judges is not good.

**[M] VLM Judges Can Rank but Cannot Score** — Divake Kumar et al. (University of Illinois Chicago; AI Labs at Capital One), arXiv:2604.25235v1, **April 2026**. Judged models: LLaVA-Critic-7B, Phi-4-reasoning-vision-15B, Gemini 2.5 Flash. 14 visual task categories.
- **32–34% exact agreement** with human ratings on a 5-point scale; **24–30% of predictions off by ≥2 points**; correlations only 0.30–0.46.
- **Ranking–scoring decoupling:** high rank correlation coexists with uselessly wide intervals (ChartQA: Pearson 0.507 but 3.08-wide intervals).
- Interval width varies 68% across tasks; annotation quality matters enormously — single-annotator data gave 3.05-wide intervals vs 0.68 for clean multi-annotator data (**4.5× narrower**).
- Recommendation: use interval width as a reliability gate; prefer **pairwise ranking over absolute scoring** where intervals are wide.
- **No UI or design task is in the benchmark** — so this is an adjacent-domain warning, not a UI measurement.
- URL: https://arxiv.org/html/2604.25235v1

**[M] When LLM Judge Scores Look Good but Best-of-N Decisions Fail** — Eddie Landesberg, arXiv:2603.12520v1, **March 2026**. Judges can look well-calibrated on standard metrics while their best-of-N *selections* underperform what those metrics predict ("non-regularity": score rankings do not reliably reflect selection quality across batch sizes). Proposed fix: efficient influence functions for decision-value estimation.
- URL: https://arxiv.org/pdf/2603.12520
- **This directly attacks best-of-N-with-LLM-judge.** A judge that scores well is not thereby a good selector.

**[M] Corroborating from inside the UI domain:** GameUIAgent's own judge reliability — within-VLM ICC(2,1) = **0.555** (fair), **cross-VLM ICC(2,1) = 0.021** (essentially no agreement between different VLM judges). Their own 8.0-vs-4.8 headline rests on a judge that another VLM would not reproduce. The large deltas (−3.1 for schema) probably survive this; the small ones (−0.1 for few-shot) certainly do not.

**[M] Four independent measurements of VLM judgement of UI quality, 2024 → 2026, all poor — and two years of model progress did not fix it:**

| Source | Date | Measurement |
|---|---|---|
| **UIClip** (Wu et al., Apple/CMU) | Apr 2024 | **GPT-4V: 51.58% accuracy** on pairwise UI design-quality choice — chance — and refused ~10% of requests. LLaVA-1.6-13B 54.59%. Trained UIClip: **75.12%** (87.1% on synthetic jittered defects). |
| **DesignBench** (CUHK/SMU) | Jun 2025 | **UI issue-detection accuracy across 9 MLLMs: 0.2714 average** (React 0.2972, Vue 0.2205, Angular 0.2275, Vanilla 0.3403). |
| **GameUIAgent** | Mar 2026 | Within-VLM ICC(2,1) = 0.555 (fair). **Across three VLMs: ICC(2,1) = 0.021, Krippendorff's α = −0.088** — effectively no agreement between judges. |
| **FlowEval** (Apple) | May 2026 | **Claude Opus 4.5 as UI judge: Spearman ρ = 0.71**, κ = 0.44, 71.1% human agreement. Reference-based **WMD over navigation traces: ρ = 0.96.** (eBLEU ρ = 0.39; DTW ρ = 0.25.) |

FlowEval is the most current and most damning comparison: **even Claude Opus 4.5 as a UI judge reaches only ρ = 0.71, while a reference-based structural metric reaches ρ = 0.96.** The 2024 UIClip finding has been softened from "near chance" to "moderate" — not repaired.

**Contrary datapoint:** a Design2Code-HARD evaluation reportedly found strong VLM–human alignment for UI-to-code evaluation. I could not verify this primary source and it concerns *fidelity to a target screenshot* — a much easier judgement than "is this good design from a prompt." Do not generalize from it.

**[M] What multi-candidate selection is actually worth, when the ranker is learned rather than a judge:**

- **DesignSense** (§5.4): reward model **+54.6% Macro-F1** over the strongest proprietary VLM baseline; used as an RL reward **~+3% generator win rate**; **best-of-N reranking at inference +3.6%.**
- **LayoutPrompter's layout ranker**: L=10 candidates sampled, ranker picks one — RICO Gen-T mIoU 0.367 → **0.429**; Gen-TS 0.505 → **0.552**.
- **LayoutVLM's self-consistent decoding**: PSA 46.4 → **58.8**, a +12.4 point gain purely from multi-sample consistency.

So: **best-of-N with a *trained layout reward model* is worth roughly +3–4%. Best-of-N with a *programmatic verifier ensemble* is worth 23.4% → 89.6% (§2.7a).** That is the difference that should decide how we build selection.

**[M] And if we do use model critics, split them by role.** *CritiqueCrew* (Xiaojiao Chen, Jiahuan Zhou, Yunfeng Shu, Ruihan Wang, Qinghua Liu — Zhejiang University; **CHI 2026**, arXiv:2602.01796) is a Figma tool with three role-specialized critics (UX / Product / Engineering) plus a Lead Coordinator. Two within-subjects studies, N=48 total, no participant overlap.

*Study 2 is the ablation that matters* — multi-perspective vs a single unified expert, identical interaction layer, N=24 independent designers:

| | Multi-perspective | Single unified critic |
|---|---|---|
| Issue coverage | **11.08** | 9.92 (W=9.0, p<.001, **r=.82**) |
| Solution effectiveness (7-pt) | **5.77** | 5.02 (W=5.0, p<.001, **r=.85**) |
| Creativity Support Index | 7.37 | 6.45 (d=0.64) |

*Study 1, vs a static checker baseline (N=24 professional designers):* issue coverage 9.58 vs 7.96 (p=.006); solution effectiveness 5.22 vs 4.30 (d=1.19); SUS 77.29 vs 55.52; NASA-TLX 40.57 vs 51.99; trust 3.76 vs 2.89.

- URL: https://arxiv.org/html/2602.01796v1
- **Splitting one critic into three role-specialized critics, holding the interface constant, produced r = .85 on solution effectiveness.** Converges with the persona-panel result (§2.5a). Caveat: this measures human-in-the-loop critique of designer work, not autonomous generation quality.

#### 2.5a Three 2026 results that partly rescue the judge — and they all work by removing free judgment

**[M] A panel of diverse personas beats a single judge, by a lot.** Wu, Luo, Zhang, Yang, Zhang. arXiv:2607.28439, **2026-07-30**. Replacing a single LLM judge with a **panel of evidence-grounded, psychologically diverse personas that exchange opinions** raised alignment with human judgment from **Pearson r = 0.716 → 0.922**, and surfaced subgroup divergence that a homogeneous judge misses.
- URL: https://arxiv.org/abs/2607.28439
- **This is the mechanism that fits DesignPref's α = 0.25 finding (§5.1).** If designers genuinely disagree, a single judge fitting an average is the wrong instrument, and a panel that *preserves* the disagreement is the right one. Cheapest high-value experiment in this document.

**[M] A small model trained on injected violations makes a reliable critic.** *Learning to Detect UI Principle Violations via RL* — Mehta, Alse, Kumawat, Yu, Jayarao. arXiv:2607.20690, **2026-07-22** (updated 2026-08-04). Unified **19 principles** across WCAG 2.2, deceptive-design taxonomies and cognitive usability; built ~**10,000 pages with synthetically injected violations**; RL on a **4B VLM** lifted micro-F1 from **36% → 84%**, with **13 of 19 principles above 80% F1**. Released publicly, and positioned as an auditor, a training-data filter, **and a reward signal for design-conscious generation.**
- URL: https://arxiv.org/abs/2607.20690
- **This is UIClip's JitterWeb recipe (§6.3d) validated at scale in 2026 with RL and a 4B model.** It is the strongest evidence in the review that **the way to get a usable design critic is to define the defects yourself, inject them, and train on them** — not to ask a frontier VLM for its opinion. For a design tree we can inject defects with total precision.

**[M] Grounding evaluation in agent *behaviour* beats asking a model to look.** FlowEval (Apple; arXiv:2605.04165, **2026-05-05**, Jason Wu / Vaithilingam / Schoop / Nichols / Barik) generates UIs, drives them with a **vision-based computer-use agent (UI-TARS-1.5-7B)**, then compares navigation traces against real-website references via DTW / eBLEU / **Word Mover's Distance**. **WMD reached Spearman ρ = 0.96 and 73% agreement with expert human judgment — beating an MLLM-judge baseline.** Claude Sonnet 4.5 ranked highest on task-flow support. Explicitly excludes aesthetics and accessibility.
- URL: https://arxiv.org/html/2605.04165

**The pattern across all three is the same and it is worth stating plainly: every judge that works in 2026 works by replacing free aesthetic judgment with something checkable** — a panel that preserves disagreement, a classifier trained on defects we defined, or an agent's actual behaviour. None works by asking a VLM whether a design is good.

**Takeaway:** multi-candidate generation is cheap and probably useful for *diversity*, but automated selection among candidates is the weakest link in the whole pipeline as of mid-2026. Prefer pairwise comparison to absolute scores; prefer mechanical checkers (contrast, overflow, spacing-scale conformance) to VLM opinion for anything a checker can decide; keep a human in the selection seat where it matters.

### 2.6 Language self-critique without external feedback — actively undercut

Four independent lines point the same way:

- **[M]** Apple's comment-feedback condition performed **below baseline** (970 vs 977 Elo), and ranking-feedback RLHF worse still (962) — **conventional RLHF made the model worse than untuned.**
- **[M]** VLM judges cannot reliably score (§2.5).
- **[M]** JSON-only refinement of a slide layout **hurt** logical flow (3.0 → 2.6) and visual appeal (2.0 → 1.8), while rendering-then-reviewing helped all four dimensions (§2.4b).
- **[M, pre-2026 but not overturned]** *Large Language Models Cannot Self-Correct Reasoning Yet* — Jie Huang, Xinyun Chen, Swaroop Mishra, Huaixiu Steven Zheng, Adams Wei Yu, Xinying Song, Denny Zhou (**Google DeepMind**), **ICLR 2024**, arXiv:2310.01798: LLMs struggle to self-correct without external feedback, and "at times, their performance even degrades after self-correction."

**Every positive self-critique result in this review supplies external feedback**: a renderer (slide self-verification, DesignAsCode), a browser (HTMLCure, DeclarUI), a rule engine (SheetDesigner, A11YN), or a verifier DSL (Zhang et al.). Where the model critiques its own structured output in-band, results are flat to negative.

**Two hard limits on any revision loop, both measured:**

- **Quality ceiling.** GameUIAgent's reflection controller over 28 cases: initial 5.93±0.98 → final 6.89±0.92 (+0.96) — but low-tier +1.10, mid +1.11, **high-tier +0.67**, with **Pearson r = −0.96, p<0.01** between initial quality and improvement. Their words: "iterative improvement is bounded by evaluator headroom — where evaluation capability, not generation power, becomes the limiting factor."
- **Error snowballing across turns.** *MT-Web2Code* (arXiv:2608.03474, **2026-08-04**), 102 multi-turn tasks over 16 domains: "early-stage imperfections are continuously inherited and amplified in later rounds, causing an error snowballing effect." Macro-level **out-of-box preservation — not damaging content the edit shouldn't touch — ranged 31.6%–65.7%** across models (best: Gemini-3.5-Flash 65.7%); micro-level was fine (88.1–99.2%).
- **Our structural advantage over code is real here:** a design tree lets us scope a revision to a subtree and *structurally forbid* writes elsewhere. That is not available to a code generator editing a file, and it directly targets the 31.6–65.7% preservation failure and the ripple-effect finding in §3.0c.

Related: hierarchical generation is independently corroborated by **UICopilot** (WWW 2025, arXiv:2505.09904 — coarse DOM structure first, then fine code: Visual Score 0.84 vs GPT-4V 0.68 short, **0.78 vs 0.62 long, +48% relative**; >60% human preference) and **DCGen** (FSE 2025, arXiv:2406.16386 — segment, generate per segment, reassemble: **+15% visual, +8% code similarity on large inputs**). **The gain from structure-first grows with page complexity** — which is the regime we care about.

### 2.7 Constraint solvers and programmatic verification — the largest measured effects in this review

This is the mechanism I initially recorded as an unresearched gap. It is not a gap. It has the biggest numbers here, and it is the most transferable evidence to a system that already owns a layout engine.

#### 2.7a Verify programmatically, do not judge with a model

**[M] Aggregating LLM-Based Weak Verifiers for Spatial Layout Generation** — Sharon Zhang, R. Kenny Jones, Jiajun Wu, Maneesh Agrawala (**Stanford / Brown**). arXiv:2606.05268, **2026-06-03**.

An LLM synthesizes many **verifier programs in a layout verification DSL** (layout-level, position, size, orientation and intersection queries over elements with id / class / position / size / orientation / bbox). Each verifier is individually imperfect; weak-learning aggregation combines them using only **~10 human-labelled example layouts.** Evaluated on 13 2D-poster tasks and 13 3D-room tasks:

| Verifier F1 | 3D rooms | **2D posters** |
|---|---|---|
| LLM judges (aggregated) | 0.25 | **0.21** |
| **Programmatic verifiers (aggregated)** | **0.84** | **0.79** |

**~4× F1 (up to 7×) over LLM-as-judge.** Then used in a generate-check-repair loop (max 10 iterations), human pass rate:

| | Human pass rate |
|---|---|
| Base generator, no verifier | **23.4%** |
| Verifier, **binary** feedback | 65.6% |
| Verifier, **detailed** feedback | **89.6%** |

- URL: https://arxiv.org/html/2606.05268v1
- **Two conclusions, both actionable:** (a) the selection/critique mechanism to build is a DSL-verifier ensemble, not an LLM judge; (b) **feedback granularity is worth ~24 points** — telling the generator which constraint failed and how beats pass/fail by a wide margin. The 2D-poster half of this is our modality.
- **This is the single most important result in this document for how to build the loop.**

#### 2.7b An optimizer after generation

**[M] LACE** — Jian Chen, Ruiyi Zhang, Yufan Zhou, Rajiv Jain, Zhiqiang Xu, Ryan Rossi, Changyou Chen. **ICLR 2024**, arXiv:2402.04754. Differentiable aesthetic constraints (alignment, overlap) during training *plus* constrained optimization at inference. PubLayNet, C→S+P:

| | FID↓ | Alignment↓ | Overlap↓ |
|---|---|---|---|
| LACE w/o constraints | 6.12 | 0.054 | 1.636 |
| LACE (local), train-time constraints | 4.88 | 0.043 | 1.638 |
| LACE (local) + **post-optimization** | 4.63 | **0.010** | 1.211 |
| LACE (global) + post-optimization | 4.56 | **0.009** | 0.906 |

**The inference-time optimizer improves alignment ~5× (0.054 → 0.009) while also improving FID** — it is not a quality/fidelity trade. Unconditional generation: alignment 0.238 → 0.141 (train constraints) → **0.032** (post-opt). RICO: FID 3.31 → 2.88, alignment 0.107 → 0.031.

- URL: https://arxiv.org/html/2402.04754
- **This is exactly "the model proposes, a cheap projection step realizes," measured in 2D.**

**[M] LayoutVLM** — Fan-Yun Sun, Weiyu Liu, Siyi Gu, Dylan Lim, Goutam Bhat, Federico Tombari, Manling Li, Nick Haber, Jiajun Wu (**Stanford / Google**). **CVPR 2025**, arXiv:2412.02193. The canonical "VLM emits constraints, differentiable optimizer realizes them" ablation:

| | Collision-free | In-boundary | Position | Rotation | PSA |
|---|---|---|---|---|---|
| LayoutVLM (full) | 81.8 | **94.9** | 77.5 | 73.1 | **58.8** |
| w/o optimization (VLM absolute coords) | 75.8 | **14.1** | 70.4 | 67.3 | **6.7** |
| w/o self-consistency | — | — | — | — | 46.4 |
| w/o visual marks | — | — | — | — | 48.2 |
| w/o numerical initialization | — | — | — | — | 41.0 |

**Removing the solver collapses in-boundary from 94.9 → 14.1 and PSA from 58.8 → 6.7.**

- URL: https://arxiv.org/html/2412.02193v2
- **Transfer caveat, stated plainly:** this is 3D indoor scene layout, which has gravity, mesh collision and orientation, so raw VLM coordinates fail there more catastrophically than they would in 2D. **What transfers is the shape of the finding: the VLM is good at relational intent ("this above that, aligned left, equal gaps") and bad at absolute numbers.** LACE is the 2D confirmation that the same split holds at smaller magnitude.

**[M, pre-2026] CLG-LO** — Kotaro Kikuchi, Edgar Simo-Serra, Mayu Otani, Kota Yamaguchi. **ACM MM 2021**, arXiv:2108.00871. The original 2D formulation: layout generation as constrained optimization in a generative model's latent space, with constraints for alignment, overlap avoidance and arbitrary user-specified relations. Numeric tables not retrieved. Still the reference framing for "a solver is complementary to any generator."

**Still genuinely absent:** an LLM + **Cassowary / integer-programming** hybrid for a 2D UI design tree. The solver evidence above is diffusion-latent optimization, differentiable 3D optimization, or generate-check-repair with a verifier DSL. **Nobody has published "LLM emits Cassowary constraints, Cassowary realizes them" for a UI tree.** Given a design tool already owns a constraint-capable layout engine, and given LACE's 5× and LayoutVLM's 94.9-vs-14.1, this reads as unexploited rather than disproven.

#### 2.7c Deterministic-checker rewards and guideline-KB repair

**[M] A11YN** (§3.1): reward = a deterministic accessibility engine's WCAG violations, severity-weighted → **−60% inaccessibility, visual quality preserved.** The template generalizes to any computable design property: overlap, alignment residual, token conformance, contrast, overflow.

**[M] PosterCopilot** — Jiazhe Wei, Ken Li, Tianyu Lao, Haofan Wang, Liang Wang, Caifeng Shan, Chenyang Si. arXiv:2512.04082, **2025-12**. Qwen-2.5-VL-7B, 160K posters / 2.6M layers, three stages:

| Stage | IoU↑ | Overlap (IOPR)↓ | ARD↓ |
|---|---|---|---|
| Perturbed SFT | 0.311 | 3.38 | 0.699 |
| + RL with **geometry** rewards (DIoU, aspect ratio, size; GRPO) | 0.347 | **1.72** | 0.061 |
| + RL with **aesthetic** reward | 0.342 | **0.56** | **0.045** |

Human study, 40+ designers, 750 responses: **>74% win rate against every baseline** (Microsoft Designer, Nano-Banana, LaDeCo, CreatiPoster, Gemini 2.5 Pro, Qwen-VL-2.5-72B).
- **Note the ordering: geometry rewards halve overlap, then the aesthetic reward cuts it 3× further. Geometry first, taste second.** Also: perturbed SFT beat standard SFT (IoU 0.285 → 0.311) — training on deliberately corrupted layouts helps.

**[M] DesignRepair in full** (arXiv:2411.01606). Material Design 3 restructured into two retrievable knowledge bases — **KB-Comp: 24 component types, 628 guidelines (228 hard constraints, 399 soft); KB-System: 12 system-design aspects → 7 actionable properties.**

- On 20 Vercel v0 projects (196 violations): **detection 92.1% recall / 87.3% precision; repair 89.3% / 86.6%.** Baseline UIS-Hunter: 32.3% / 55.4% — roughly +60pp recall.
- **Hard constraints repaired at 92.3% recall; soft constraints only 70.4%.** Codifiable rules work; taste-rules do not.
- User study, 26 participants, 20 project pairs: satisfaction 3.04 → 3.92 (5-pt), 58.7% rated repaired pages superior, p ≈ 7×10⁻⁹.
- **And the load-bearing number for our product: AI-generated UI averaged 9.8 design-guideline violations per project vs 1.74 for human GitHub projects. 76% of v0's violations were component-related.**

#### 2.7d Models will not reuse a component library unless forced

**[M] DesignBench** (arXiv:2506.06251, 900 samples, 9 MLLMs): **only 0.24% (React), 5% (Vue), 19% (Angular) of generated code used component-based patterns at all.** This is the quantitative case for a registry that the generator *must* assemble from, rather than a library it is invited to use.

### 2.8 How you serialize the tree is a first-class quality decision

**[M] LGGPT / "Smaller But Better"** — Peirong Zhang, Jiaxin Zhang, Jiahuan Cao, Hongliang Li, Lianwen Jin (**SCUT**), arXiv:2502.14005, accepted 2025-01-06. A **1.5B** GPT2-XL beats LayoutPrompter (175B GPT-3) and LayoutNUWA (7B) on layout generation. The striking ablation is **Interval Quantization Encoding**: geometry attributes are offset into disjoint numeric intervals (`x+0·1024`, `y+1·1024`, `w+2·1024`, `h+3·1024`) instead of using placeholder tokens. PubLayNet Completion:

| | FID↓ | Alignment↓ | Max IoU↑ | Avg tokens |
|---|---|---|---|---|
| Placeholder baseline | 27.87 | 0.13 | 0.27 | 76 |
| **Interval Quantization Encoding** | **2.08** | **0.04** | **0.57** | **54** |

**FID 27.87 → 2.08 and 29% fewer tokens, purely from how coordinates are serialized.**

- URL: https://arxiv.org/html/2502.14005
- **Directly transferable and cheap.** How we encode transform values in the tree we ask a model to emit is not plumbing — on this evidence it is one of the largest single levers available, and it also reduces token cost.

**[M] Related: schema key names are part of the prompt.** *Schema Key Wording as an Instruction Channel in Structured Generation under Constrained Decoding* (Yifan Le, arXiv:2604.14862, **2026-04-16**): "changing only schema-key wording can substantially affect accuracy while keeping the prompt, model, output structure, and decoding setup fixed." Qwen benefits more from schema-level instruction, LLaMA from prompt-level, and the two channels **interact non-additively.** No effect size in the abstract.
- **Our node type and component key names are a prompt.** Worth naming them for the model's benefit, not only ours.

**[M] Required fields induce fabrication.** *PhantomFill* (Rana Muhammad Usman, arXiv:2607.20492, **2026-07**): GPT-5.5 correctly says there is no reply data 98% of the time in free text, but **"invents an answer 40 times out of 40"** when a JSON sentiment field is mandatory; five open models used an available escape token **0 times out of 203 trials** under grammar-constrained decoding.
- **Make optional design-tree fields genuinely optional and give the model an explicit omit path, or it will invent values.** This is a concrete hallucination vector in exactly our output format.

**[M] The constrained-decoding reconciliation, properly stated.** Two results look contradictory and are not:

*Prompted JSON mode devastates reasoning* — **Let Me Speak Freely?** (arXiv:2408.02442, EMNLP 2024 Industry): GSM8K natural language → JSON mode: GPT-3.5-Turbo 76.6% → 49.3%; **Claude-3-Haiku 86.5% → 23.4%**; LLaMA-3-8B 74.7% → 48.9%; Gemini-1.5-Flash 89.3% → 89.2% (−0.1pp). Classification tasks *improved* (DDXPlus, Gemini-1.5-Flash 41.6% → 60.3%).

*True grammar-constrained decoding does not degrade and slightly helps* — **JSONSchemaBench** (Saibo Geng, Hudson Cooper, Michał Moskal, Samuel Jenkins, Julian Berman, Nathan Ranchin, Robert West, Eric Horvitz, Harsha Nori — **Microsoft / EPFL**, arXiv:2501.10868), 10K real-world JSON schemas across Guidance / Outlines / llama.cpp / XGrammar / OpenAI / Gemini: constrained decoding "achieves higher performance than the unconstrained setting," roughly **+3pp**, attributed to Guidance's **token healing**. Empirical schema coverage 30–96% depending on complexity.

**The reconciliation: the damage comes from asking the model to emit JSON *in-band*, which suppresses reasoning tokens — not from masking logits to a grammar.** The design rule that follows is concrete: **let the model reason in free text, then emit the design tree under a real grammar constraint with token healing.** Schema guarantees without the reasoning tax. (This is an inference across two literatures, not a measured result in our domain — see §9.)

---

## 3. Failure modes, named concretely

### 3.0 The one that reframes everything: "Design Theater"

**[M] Design Theater: Evaluating the Gap Between User-Facing Design Reasoning and Implementation in Generative UI Tools** — Kashif Imteyaz, Kaif Imteyaz, Nakul Rajpal, Kaif Shaikh, Michael Muller, Saiph Savage. arXiv:2607.22928, submitted **2026-07-24**, revised 2026-07-31. Benchmark of 24 UI generation tasks in three categories (structural, styling, functional), **120 interfaces across five tools**.

| Finding | Number |
|---|---|
| User-facing design rationales **not** implemented | **>25%** |
| Functional requirements: rationale not implemented | **34%** |
| UX principles embedded in the prompt that tools recognized | mean **0.54** |
| Tools implementing ≤6% of functional principles | **4 of 5** |

The authors' term for the pattern: "plausible and confident design rationales that have little relationship to the actual implementation."

- URL: https://arxiv.org/abs/2607.22928

**Why this is the single most important result for us.** It is a measurement of exactly the seam our architecture creates. Producing a direction is easy and models do it fluently; *binding the realization to it* is where current tools fail, and they fail while confidently narrating that they succeeded. A direction-first architecture that does not **verify** the tree against the direction reproduces this failure with extra steps and better prose. This is the strongest argument in the literature both *for* separating the two stages (so the direction is a checkable artifact rather than an implicit intention) and *against* assuming the separation alone buys quality.

### 3.0a The second reframing: output is *pragmatically fine and hedonically flat*, and the split is measured twice

**[M] Usable but Conventional: An Empirical Study on the UX of AI-Generated Interface Prototypes** — Karoline Romero, Igor Wiese, Renato Balancieiri, Gislaine Camila Leal, Guilherme Guerino. arXiv:2605.15124v1, **2026-05-14**. **92 participants**, UEQ-S, within-subjects, 10 prototypes: 5 AI (UX Pilot, Uizard, Stitch, Lovable, Magic Patterns) vs 5 human.

- All prototypes scored **positive pragmatic quality (0.6–1.7)** but **neutral-to-negative hedonic quality (−1.1 to +0.8)**.
- The "Conventional/Inventive" and "Usual/Leading-edge" items were negative nearly across the board (Stitch: −1.0 and −1.1). Friedman χ²=47.8, p<0.001.
- **But there was no consistent AI-vs-human advantage** — AI and human prototypes both appeared at the top and the bottom, and the authors attribute quality to "specific characteristics of each solution" rather than authorship.

- URL: https://arxiv.org/html/2605.15124v1
- Caveats: undergraduate raters, static prototypes, a single human designer as the comparison.

**This is an important corrective to how we talk about the problem.** The measured deficit of AI-generated UI is *hedonic* (conventional, not leading-edge), not *pragmatic* (usable). And three of five human first-draft prototypes were also hedonically flat — so conventionality at first-draft stage is partly a property of the **stage**, not of the generator. We should not over-attribute genericness to AI.

**[M] Looks Good, But Is It Usable? Evaluating Usability in AI-Generated Mobile User Interfaces** — Wajdi M. Aljedaani, Aldeghaither et al. CHI 2026 Extended Abstracts, 2026-04-13. **138 mobile UI screens from Figma, Banani and Stitch**, coded against Nielsen's 10 heuristics. Headline: "a significant performance gap between visual and functional usability."
- DOI: https://dl.acm.org/doi/10.1145/3772363.3799002 — per-heuristic violation counts not retrievable (ACM 403).

**[M] Decoupling of Usefulness and Novelty** — Yue Fu, Tony Zhou, Bin Han, Marx Wang, Yixin Chen et al. (University of Washington HCDE). CHI 2026, DOI 10.1145/3772318.3791329. GenAI-supported design outputs were rated **more novel** but "neither group perceived differences in usefulness, and clients noted no improvement in brand alignment"; outputs were criticized as **"too busy."**
- **The relevant lesson: pushing for novelty without a usability constraint produces "different," not "better."** This is the closest evidence that a naive distinctiveness objective backfires.

### 3.0b Missing states are measured, and the numbers are bad

**[M] WebRISE: Requirement-Induced State Evaluation for MLLM-Generated Web Artifacts** — Yuxin Meng, Yuhan Suo, Junjie Wang et al. arXiv:2606.03220, **2026-06-02**. 442 tasks, 5,271 requirement checks, 5,495 transitions, **14 MLLMs**.

- Best **transition validity: 65.6%**. Best **requirement coverage: 66.3%**.
- The visual/functional decoupling made explicit: Qwen3.6-35B-A3B on Markdown scored **visual 80.8 / transition 15.5**.
- Method: compile requirements into interaction-contract state graphs with observable states and assertions. **State-graph scoring caught state errors at 2–16× the rate of checkpoint-style evaluation.**

- URL: https://arxiv.org/abs/2606.03220
- This is the measured version of Muzli's "missing empty/loading/error states" complaint, and it also supplies the mechanism: **enumerate required states as assertions and check them**, rather than hoping the model volunteers them.

### 3.0c Iterative editing has its own two failure modes — and they are the ones that will bite an editable-tree tool

**[M] Bridging Gulfs in UI Generation through Semantic Guidance** — Park, Lee, Choi, Kim, Kweon, Song, Seo (Seoul National University). CHI 2026, arXiv:2601.19171. **N=14** (8 UX/UI designers, 3 developers, 3 PMs), within-subjects against a chat baseline.

Two named failure modes:

- **Semantic drift** — successive edits introduce conflicting interpretations and degrade coherence over a session.
- **Ripple effects** — **5 of 14** baseline participants hit them. One quote: *"I asked to change the top section… but it randomly changed the button colors."* **Zero** equivalent reports when edits were scoped through the semantic layer.

With a 4-level semantic hierarchy (**Product → Design System → Feature → Component**), all five measured dimensions moved Wilcoxon-significantly:

| Dimension | Baseline | With semantic scaffolding |
|---|---|---|
| Intent expressiveness | 4.64 | 5.93 |
| Output interpretability | 3.86 | 5.93 |
| **Ease of modification** | 3.71 | **6.00** |
| Controllability | 3.86 | 5.64 |

Effect sizes r = 0.71–0.87. 9 of 14 participants named scoped edits as the key benefit.

- URL: https://arxiv.org/html/2601.19171v1
- **This is the best evidence in the review for our architecture** — an explicit four-level hierarchy that separates product-level direction from design-system from feature from component, with edits scoped to a level. It maps almost exactly onto direction-vs-realization, and the measured gains are on *modifiability and control*, which is what our editable tree is for.
- **And it carries the sharpest warning against us:** the authors report the system "excels at conventional, minimal styles" but "struggle[s] with highly branded or stylistically distinctive designs," and read their own contribution as **trading creative flexibility for interpretability and consistency.** The gains were in perceived control and predictability, not artifact quality. If we build the same scaffolding we should expect the same trade and design against it deliberately.

**[M] Co-Constructed or Constrained?** — Charlotte Kobiella, Lukas Schneider, Albrecht Schmidt, Nađa Terzimehić. CHI 2026, DOI 10.1145/3772318.3790758. **16 professional UX designers**, within-subjects, 22-minute time-boxed tasks, Figma AI First Draft vs manual. Finding: GenAI shifts the UI workflow **from additive to subtractive** — designers refine and delete from an AI draft rather than building up — and AI-assisted work was "more reactive and improvisational." (ACM 403; summary via index.)

### 3.0d If we build an AI critic, it will mostly be wrong

**[M] Does AI Find Real UI Problems or Just Hallucinations?** — Jim Lewis, Jeff Sauro, Will Schiavone, Lucas Plabst. MeasuringU, **2026-05-26**. Of 11 problems flagged **only** by ChatGPT-5.4 Thinking / Gemini 3 Flash Thinking and not by four professional researchers: **1 genuine (9%), 7 false alarms (64%), 3 pure hallucinations (27%).**
- URL: https://measuringu.com/does-ai-find-real-ui-problems-or-just-hallucinations/
- Combined with the VLM-judge results in §2.5, the conclusion for a critique loop is: **keep the critic advisory and anchor it to a guideline knowledge base or a deterministic checker, never to free judgment.**

### 3.1 Measured, in our modality (tool-based design editing)

**[M] CANVAS** (Jeong, Byun, Son, Kim, Kim; arXiv:2511.20737, 2025-11-25) reports three error categories from VLMs operating real design software through 50 Figma tool operations:

1. **Geometric operation errors** — "errors in count, directionality, and spatial arrangement." Models cannot reliably control geometry.
2. **Layout operation errors** — models struggle with auto-layout mechanics, where "modification to the layout parameters can propagate through an entire hierarchy."
3. **Text operation errors** — "models commonly fail to infer appropriate dimensions from text attributes, leading to narrowly sized text components and subsequent **text overflow**."

This confirms text overflow and hierarchy breakage as *measured* defects, not just folklore — and locates the cause: failure to derive box geometry from text content.

**[M] Apple designer-feedback study** (arXiv:2509.16779): the corrections 21 designers most often made were **field misalignment, text sizing, information hierarchy, overlapping text**. Independent corroboration of the same cluster: geometry, type scale, hierarchy, overlap.

**[M] Expert evaluation of ten tools on one real redesign task — NN/g.** *Good from Afar, But Far from Good: AI Prototyping in Real Design*, Huei-Hsin Wang & Megan Brown, **2025-10-24**. Heuristic evaluation of **Bolt, UX Pilot, Claude, Figma Make, v0, Stitch, Lovable, Replit, Figma First Draft, Relume** across three prompt tiers (broad text / detailed text / text + sketches + Figma links) on an actual NN/g profile-page redesign. Named defects:

- lack of **visual hierarchy and element grouping**
- **overused colours** creating visual tension; **poor colour contrast**
- **inconsistent margin spacing**; **large gaps separating related information**
- **wrong information architecture** — read "profile page" as a *social-media* profile rather than a course-attendee dashboard, and emphasized secondary contact info over the primary task
- **generic, indistinctive sans-serif**; flat unpolished-wireframe appearance; **homogeneous aesthetics with no brand identity**

- URL: https://www.nngroup.com/articles/ai-prototyping/

And from the earlier NN/g round (*AI Design Tools Are Marginally Better*, Megan Brown, Caleb Sponheim, Taylor Dykes, **2025-05-09**), three findings worth quoting because they are directly about our product category:

- Figma First Draft output was "generic and had poor information and visual hierarchy."
- **The same prompt generated only minor variations** — a *diversity* failure, not merely a quality failure.
- "The quality of the response did not improve regardless of the prompt length."
- And flatly: **"no genAI tool effectively supports design systems."**

- URL: https://www.nngroup.com/articles/ai-design-tools-update-2/
- That last line is from May 2025 and DESIGN.md / registry-based generation are the 2026 answer to it. Whether the answer works at product scale is unverified.

**[M] Semantic accessibility failures are distinct from syntactic ones, and they are the common case.** *Measuring the Semantic Accessibility Gap in LLM-Generated Web UIs*, Tommaso Calò & Gurita, CHI 2026 Extended Abstracts, DOI 10.1145/3772363.3799364. **300 UIs from 3 commercial models → 541 semantic accessibility violations across 6 fault types.** The concept: a *syntactic* checker passes `alt="image"` — the attribute exists, the content is meaningless. LLM judges detected non-descriptive alt text and vague link purposes at **80–92% recall** under controlled fault injection, and in a human-annotation study (324 components, 9 UIs, 4 expert annotators) LLM-judge/human agreement was comparable to human inter-rater reliability.
- This is the one task where an LLM judge earned its place: **narrow, fault-injected, verifiable.** Contrast with free-form design critique at 27% hallucination (§3.0d).

**[M] Accessibility-oriented prompting helps but does not solve it.** *When LLM-Generated Code Perpetuates User Interface Accessibility Barriers*, W4A 2025, DOI 10.1145/3744257.3744266. Accessibility-oriented prompts raise success counts and cut violation rates, "but semantic structure barriers persist." Year-over-year shift in the dominant violation: 2024 = resize text, contrast, info-and-relationships; 2025 = language of page, then info-and-relationships, then name/role/value.

**[M] Accessibility** is measurable and fixable: **A11YN** (Yoon, Cho, Kim, Chung, Jeon, Yu; arXiv:2510.13914, 2025-10-15) aligned an LLM with a reward penalizing WCAG violations, severity-scaled by an accessibility testing engine, and cut the **Inaccessibility Rate by 60%** vs the base model "while preserving semantic fidelity and visual quality." Datasets: UIReq-6.8K (train), RealUIReq-300 (eval). So baseline generated UIs *do* have a substantial accessibility defect rate, and a deterministic checker in the loop removes most of it without a quality tradeoff.

- URL: https://arxiv.org/abs/2510.13914

### 3.2 Practitioner-reported failure modes

**[P] Daniela Nguyen Trong, "AI-generated UI — from generic defaults to production-ready screens"**, Bootcamp/Medium, **2026-04-22**:

- **Generic conventionality** — "AI will always produce the standard, most conventional approach."
- **Cross-screen inconsistency** — AI generates each screen independently, failing to "maintain visual language, component behavior, or information hierarchy across a sequence."
- **Brand misalignment** — a screen "can pass every technical check and still feel like it belongs to a different product."
- **Component misuse** — output that "looks correct but breaks in production or misuses a component."
- **Responsive failure** — perfect at one viewport, "breaks entirely at another."

URL: https://medium.com/design-bootcamp/ai-generated-ui-from-generic-defaults-to-production-ready-screens-0e7d1639ce38

**[P] Muzli, "Vibe Design in 2026"**, **2026-04-14**:

- **No design system, only components** — "the button generated for screen A and the button generated for screen B may share a visual appearance without sharing a component, a token reference, or a maintainable relationship." This is the sharpest statement of the problem our editable-tree output is supposed to solve.
- **Missing states** — "the empty state when the API returns nothing, the error state when the payment fails, the loading state for a table with 50,000 rows" are absent because "AI generates what was asked."
- **Template sameness** — "every AI-generated product in 2026 reads as a variation of the same three SaaS templates," attributed to defaults in Lovable and v0.
- **No mental model of specific users** — cannot serve dispatchers or radiologists.

URL: https://muz.li/blog/vibe-design-in-2026-what-ai-generated-ui-means-for-your-work/

**[P/C] NN/g** (Alicea, 2026-07-24) names the mechanism behind genericness: "an AI without that context will default to whatever is most common in its training data."

### 3.2a Two formal defect taxonomies worth borrowing

**[M] UISGPT: Automated Mobile UI Design Smell Detection with Large Language Models** — MDPI *Electronics* 13(16):3127, **2024-08**. Formalizes **93 Material Design "don't" guidelines** into **7 dimensions — layout, typography, iconography, navigation, communication, colour, shape** — plus **4 component aspects: anatomy, placement, behaviour, usage.** Detection **F1 = 0.729**.
- URL: https://www.mdpi.com/2079-9292/13/16/3127
- The only formal source I found that treats **iconography misuse** as a first-class measurable smell. Predates 2026; the taxonomy is the durable part, not the F1.

**[M] DesignRepair: Dual-Stream Design Guideline-Aware Frontend Repair with LLMs** — Mingyue Yuan, Jieshan Chen, Zhenchang Xing, Aaron Quigley, Yuyu Luo, Tianqi Luo, Gelareh Mohammadi, Qinghua Lu, Liming Zhu. arXiv:2411.01606, **ICSE 2025** (preprint 2024-11-03). Explicitly motivated by v0's design-quality problems. Two knowledge bases: **KB-Comp** (per-component hard/soft constraints) and **KB-System** (colour harmony, typography, cohesive layout). **89.3% recall on AI-generated projects**, beating UIS-Hunter on both precision and recall; a 26-participant Wilcoxon study confirmed significant visual improvement after repair.
- URL: https://arxiv.org/abs/2411.01606
- **Caveat on currency: it targets v0-era output. The 89.3% should not be assumed to hold on 2026 generators.**
- The architectural idea transfers cleanly to us: a **guideline knowledge base as the repair oracle**, split into per-component constraints and system-level constraints. That is a design-tree linter, and it is the anchored alternative to free-form VLM critique.

### 3.3 Failure → mechanism map

| # | Failure mode | Evidence | Mechanism reported to fix it | Strength |
|---|---|---|---|---|
| 1 | **Stated direction not implemented ("design theater")** | [M] Design Theater: >25% of rationales, 34% functional, 0.54 principle recognition | **Nothing published.** Implied fix: machine-verify the tree against the direction artifact | **none — open** |
| 2 | Missing empty / loading / error / permission states | [M] WebRISE: best requirement coverage 66.3%, transition validity 65.6% across 14 MLLMs; [P] SmoothUI, Muzli, Brady | Compile requirements into **state graphs with observable assertions**; caught state errors at 2–16× checkpoint eval | [M] method demonstrated |
| 3 | Text overflow / clipping / undersized containers | [M] CANVAS (fails to infer dimensions from text attributes); [M] Apple (text sizing, overlapping text) | Derive geometry from text metrics; deterministic post-pass; render-in-the-loop reflection (DesignAsCode Readability metric) | [M] post-processing +2.2 readability |
| 4 | Broken visual hierarchy / poor grouping | [M] Apple; [M] CANVAS geometric errors; [M] NN/g ×2 | **Sketch-based** designer-feedback reward (+59% win rate); guideline-KB repair (DesignRepair 89.3% recall); learned scorer as ranker (UIClip 75.12% designer agreement) | [M] strong |
| 5 | Semantic drift + **ripple effects** during iterative editing | [M] Bridging Gulfs: 5/14 baseline participants | **Scoped edits on an explicit semantic hierarchy** (Product→Design System→Feature→Component); zero ripple reports with scoping; Ease of Modification 3.71→6.00 | [M] strong, small n |
| 6 | Inconsistent component usage across screens | [P] Muzli, Nguyen Trong, Google Stitch forum (Apr 2026: nav bars, icon sets, logos, colours, radius, typography drift) | **Registry-based assembly of pre-built components** — 95.08% compliance; ComUICoder: reuse rate 59.96%, repetitive ratio 2.10% vs 20.97–57.43% baseline | [M] strong |
| 7 | Inconsistent / off-scale spacing | [M] NN/g ("inconsistent margin spacing", "large gaps separating related information"); [P] universal | Token-first generation; DesignAsCode's **Alignment** metric (grid adherence) is the only quantified handle found; UIClip trains on layout/spacing perturbation as a defect class | [M] weak |
| 8 | Accessibility — syntactic | [M] A11YN baseline; [M] A11y LLM Eval 12% baseline pass | Severity-scaled WCAG reward from a real checker (−60% inaccessibility); skill file + generate-then-review (12%→86%); DESIGN.md linter at 4.5:1 | [M] strong |
| 9 | Accessibility — **semantic** (`alt="image"`) | [M] Calò & Gurita: 541 violations / 300 UIs / 6 fault types | LLM-as-semantic-a11y-judge at 80–92% recall, agreement comparable to human inter-rater | [M] good |
| 10 | Colour / style incoherence within a screen | [M] PrototypeFlow ablation (FID 23.76→28.43 without theme description) | Theme/direction artifact + shared cache across sub-generators | [M] moderate |
| 11 | Wrong information architecture / prompt domain ignored | [M] NN/g ("profile page" → social profile, not attendee dashboard); [M] Design Theater 0.54 | Semantic scaffolding forcing Product/Target-User/Goal before Feature/Component; **feature decomposition with human review before render** (AI Prototyper) | [M] moderate |
| 12 | Generic sameness / conventionality | [M] *Usable but Conventional* (hedonic −1.1 to +0.8, "Conventional" negative); [M] Pattern over Pixels (69–80% bias); [P] everywhere | Reference/brand conditioning (MDPI: without references, outputs "default to generic styles and lack brand distinctiveness"); **not fixable at inference alone** (diversity collapse is in the weights) | [M] weak, none UI-specific for the fix |
| 13 | **Only minor variation on re-prompt** | [M] NN/g May 2025: same prompt → minor variations only | **Selective sampling** — risk classifier switches greedy↔high-temp per position (arXiv:2510.01218); determinantal / diverse beam search (2021, never applied to UI) | [M] weak |
| 14 | Icon misuse / mixed icon families | [M] only via UISGPT's iconography dimension (F1 0.729 overall, no per-dimension split obtained); [P] checklists | Guideline formalization + validation | [M] very weak |
| 15 | Responsive / mobile breakage | [P] checklists (320–1920px); **no measured audit found** | [V] Figma requires auto layout + min/max widths so agents can infer sizing intent | **none — open** |
| 16 | Hallucinated / fabricated *content* | **not measured for UI content generation**; nearest analogue is 27% hallucination in AI *critique* | Promptframes (documented content goals per region) — conceptual, unmeasured | **none — open** |
| 17 | Multi-screen flow incoherence | [P] widespread; [M] **evaluation method now exists** — FlowEval (Apple, Jul 2026), navigation-trace DTW vs a reference, correlates strongly with expert judgment | Nothing published that *fixes* it; DESIGN.md + batch-standardize-against-a-reference-screen is Google's own advice on their forum | measurement yes, fix no |
| 18 | The AI critic itself being wrong | [M] MeasuringU: 9% genuine / 64% false alarm / 27% hallucination | Keep critic advisory; anchor to a guideline KB rather than free judgment | [M] good |

**Two things to read off this table.** First, the failure with the *worst* evidence for any fix is #1 — the one our architecture is specifically about. Second, four failure modes practitioners complain about loudly (responsive breakage, fabricated content, flow incoherence, icon consistency) have **no measured remedy** at all. Those are places where we would be inventing, not adopting.

### 3.4 One claim in our brief that the evidence does not support

**Lorem ipsum is the wrong failure mode to design against.** The evidence runs the other way: NN/g's *Promptframes* (Evan Sunwall, 2024-05-17) positions generative content as the **cure** for lorem ipsum's low content fidelity. The real content defect is **plausible-but-fabricated** copy and data — and nobody has measured that in UI generation at all (row 16). Also worth flagging: the popular claim "users can tell it was AI-generated and dislike it" has, as far as I can find, **no study behind it**; the measured version is much weaker — low *hedonic* ratings, not detection, and not a usability deficit (§3.0a).
- URL: https://www.nngroup.com/articles/promptframes/

---

## 4. Editability

This is the area where 2026 delivered the most that is *new to us*, including — contrary to what I expected — an actual benchmark. But the headline is still a gap: **nobody measures the editability of a generated design tree in the sense a designer means it.** Every quantified "editability" number below is either an edit-replay proxy or a code-side proxy. Layer-name quality, grouping-depth appropriateness, and auto-layout correctness (would a resize actually behave?) are unmeasured everywhere.

### 4.0 The quantified proxies that do exist

| Proxy | Source | Numbers |
|---|---|---|
| **Grouping fragmented layers into real components** | **EGFE**: Liuqing Chen, Yunnong Chen, Shuhong Xiao, Yaxuan Song, Lingyun Sun, Yankun Zhen, Tingting Zhou, Yanfang Chang. arXiv:2309.09867, **ICSE 2024** | 4,606 UI prototypes; **+29.75% precision, +31.07% recall, +30.39% F1** over baselines. Rationale stated as: "grouping these fragmented elements can greatly improve the readability and maintainability of the generated code" |
| Same, via graph learning | Yunnong Chen, Shuhong Xiao, Jiazhi Li et al. arXiv:2412.05555, 2024-12-07 | SOTA on two real-world datasets; user study confirmed more maintainable/readable output. Simultaneous layer classification + component-boundary prediction |
| UI semantic group detection | **UISCGD**: arXiv:2403.04984, 2024 (also *Pattern Recognition* 2024) | deformable-DETR + UI colour representation + learned group-distribution prior; motivated by code structure and screen-reader data |
| **Component reuse / de-duplication** | **ComUICoder**: Jingyu Xiao, Jiantong Qin, Shuoqi Li, Man Ho Lam, Yuxuan Wan, Jen-tse Huang, Yintong Huo, Michael R. Lyu. arXiv:2602.19276 | **Reuse Rate 59.96%**; **Repetitive Ratio 2.10% vs 20.97–57.43% for baselines.** Diagnosis: "MLLMs tend to generate duplicate code for similar components, reducing reusability and maintainability" |
| **Design-system compliance** | **Cha, Jo, Shin, Seo** (SeoulTech), CHI 2026 EA, DOI 10.1145/3772363.3798616 | **Registry-based 95.08%** > context-based **84%** (fastest, 5.5 min) > instruction-based. Pilot with 9 practitioners: lower perceived difficulty/time burden, higher self-efficacy |
| **Structural editability of a design representation** | **DesignAsCode**: Liu, Sun, Huang, Shi, Zhang, Li, Yu, Bian (MSRA). arXiv:2602.17690v2 | Validity 0.9521 / 0.9905; **Alignment 0.0008 / 0.0003** (grid adherence); Readability 0.0849 / 0.0911; CLIP 0.6287 / 0.6732 (Crello / Broad-Spectrum). User study best average ranks **1.85 structure, 2.02 aesthetics** |
| Layer-decomposition fidelity | **Qwen-Image-Layered**: Shengming Yin, Zekai Zhang, Zecheng Tang et al. arXiv:2512.15603v1, 2025-12-17 | RGB L1 **0.0594** vs LayerD 0.0709; alpha soft IoU **0.8705** vs 0.7520 (Crello). Editability defined as per-layer independent modification |

**DesignAsCode names the three prior editability failure modes precisely, and they are worth internalizing because they are architecture critiques, not model critiques:**

1. **Rigid, inexpressive representation** — the format cannot say what the design means.
2. **Fixed-schema composition** — background/foreground slots cannot express variable-depth hierarchies. (Directly relevant: a flat or fixed-depth schema is itself an editability defect.)
3. **Unresolvable visual dissonance from open-loop workflows** — no render, no correction.

Two metrics here are directly portable to our tree with no translation: **Reuse Rate / Repetitive Ratio** (does the same visual element resolve to one reusable component, or N copies?) and **Alignment** (do positions land on the grid/spacing scale?).

### 4.1 There is now a measured definition of editability: edit replay

**[M] ReDesign: Recovering Editable Design Structures from Images via Agentic Decomposition** — Jooyeol Yun, Jintae Park, Hyesu Lim, Junha Hyung, Hyungjin Chung, Jaegul Choo. arXiv:2607.25565, **2026-07-28**, accepted to **ECCV 2026**.

It contributes the **Figma Edit Replay Benchmark**: 909 raw Figma files, 14,796 controlled edit instructions across six edit types (delete, opacity, recolor, rotation, translation, z-order).

The metric is the interesting part. Editability is operationalized as: **apply the same edit operation to the ground-truth design and to the reconstructed design, render both, compare.** Elements are matched by IoU; unmatched edits are excluded. Primary metric SSIM on the post-edit renders; for text edits, OCR **text recall** against ground-truth rendered text.

Reconstruction metrics: L1 = 0.0431, PSNR = 26.286, LPIPS = 0.0883, Panoptic Quality = 45.37, F1 = 0.535 — best across all against baselines **Qwen-Image-Layered, LayerD, VTracer, and a ReAct-style Tool Agent**. The Tool Agent baseline "degrades sharply because error cascades" on text edits.

Method: agentic decomposition that progressively builds an editable layer hierarchy by composing specialized tools across typography, vector geometry, colour, grouping, and layer ordering, with **"graceful verification"** at each expansion step giving local **accept / prune / retry** feedback to stop error cascades.

- URLs: https://arxiv.org/abs/2607.25565 · https://arxiv.org/html/2607.25565v1

**Two things we should take from this:**

1. **Edit replay is a benchmark design we can adopt directly.** It converts "is this tree editable?" — which sounds subjective — into a mechanical experiment: perform a scripted edit, compare renders. We could run it on our own generator with our own edit vocabulary (change a token, change a text string, reflow an auto-layout frame) without needing human raters.
2. **Per-step verification with prune/retry beats whole-output critique.** The ReAct-style agent baseline failed by cascading errors; local verification at each expansion step is what fixed it. This matches GameUIAgent's post-processing result and argues for validating each subtree as we emit it rather than critiquing a finished tree.

**Explicit limit, and it is a real gap:** the paper "does not discuss grouping quality, naming conventions, or auto-layout evaluation metrics." So even the best editability benchmark of 2026 measures *whether edits behave*, not whether a human would find the layer tree intelligible. Layer naming and semantic grouping remain unmeasured.

### 4.2 Systems that emit editable trees with auto-layout

**[M] AI Prototyper: A Figma Plugin for Decomposition-Based GUI Prototyping with LLMs** — Tawatchai Salangsingha, Ashkan Sami, Md Zia Ullah, Iain McGregor. arXiv:2607.14830, **2026-07-16/17**, accepted at **ICSME 2026**.

Pipeline: NL description → decompose into discrete GUI features → retrieve from a **32-primitive component library** → render each as "a fully editable Figma layer with auto-layout." Model: Gemini 2.5 Flash.

Full pipeline: (1) Gemini 2.5 Flash decomposes the prompt into a structured JSON feature array; (2) **RAG over a 32-component library** across 7 categories (Typography, Input & Form, Actions, Display & Content, Navigation, Feedback & Status, Layout & Structure); (3) schema-validated JSON; (4) the plugin renders **native Figma layers using auto-layout**. Human-in-the-loop: users review / delete / reorder / add features **before** rendering.

Measured:

- Productivity, N=11: **4.0 vs 2.17 mean tasks completed** (p=.016, Cliff's δ=0.83).
- Quality: 10 expert practitioners × 9 dimensions, AI **7.4/9 vs manual 4.4/9**, all p<.001, r=0.615–0.866.

Its diagnosis of one-shot generation: "systems often miss critical components, produce inconsistent layouts, or require **full regeneration to accommodate small changes**."

Design detail worth copying: **human-in-the-loop review of the decomposed feature list *before* rendering.** That is direction-before-realization with an explicit approval gate, and it is one of very few systems where such a gate was evaluated rather than asserted.

- URL: https://arxiv.org/abs/2607.14830 · https://arxiv.org/html/2607.14830v1
- **Treat the numbers cautiously:** the authors evaluated their own tool, N is tiny, and the manual baseline was time-boxed — so part of the "quality" gap measures unfinished manual work rather than better design. The durable finding is architectural: **decomposition + a fixed component registry → native auto-layout layers**, which converges with Cha et al.'s 95.08%.
- I could not determine how auto-layout is *inferred*. Most likely it is **carried by the retrieved primitives** rather than derived from intended semantics. That distinction matters a great deal for us and no paper I found resolves it.

**[M/weak] CoGen: Creation of Reusable UI Components in Figma via Textual Commands** — Ishani Kanapathipillai, Obhasha Priyankara. arXiv:2601.10536, **2026-01-15**. Fine-tuned T5 seq2seq, bidirectional JSON ↔ prompt, emits JSON plus Figma layers for atomic components (buttons, labels, inputs). The headline **98%** is the accuracy of the T5 mapping between JSON and natural language, **not** a design-quality measure; BLEU 0.2668. Scope limited to "simple JSON outputs" and atomic components; variants/component properties not addressed.
- URL: https://arxiv.org/abs/2601.10536
- Weak evidence. Cited mainly to show the JSON-tree-output direction has multiple independent attempts.

**[M] GUIDE** (arXiv:2502.21068, 2025-02-28) and **BannerAgency** (arXiv:2503.11060, v2 2025-08-21) both use decomposition + retrieval to produce editable Figma/SVG components. Both predate 2026 but establish the pattern: **decompose → retrieve primitives → compose**, rather than generate geometry freehand. Every editable-tree system I found uses retrieval from a component library. None generates arbitrary geometry from scratch and then hopes it is well-structured.

**[P] "Gradual Generation of User Interfaces as a Design Method for Malleable Software"** — Bryan Min, Peiling Jiang, Zhicheng Huang, Haijun Xia. arXiv:2601.17975, **2026-01-25**. Structures customizations into **intermediate UI layers that AI gradually loads during generation**, exposing different customization dimensions at each stage and letting users **rewind to an earlier point** in the generation to change direction. Three prototype websites; **no quantitative evaluation** (5 pages, position/workshop paper).
- URL: https://arxiv.org/abs/2601.17975
- Relevant as a design idea for us: making the intermediate stages *addressable* so a user edits the direction rather than the leaves. Not evidence.

### 4.2a Figma published the preconditions for editability — read it as a spec

**[V, but the most useful vendor document in this review]** *AI workflows: Best practices to help Figma AI understand your design system* — Figma Help Center. This is Figma stating what a design file must contain for an agent to infer structure. Effectively a checklist for what our generator should *emit*:

- The component library must be **published**.
- **Slash-notation naming** (`Button/Primary/Large`), never `Group 7` / `Rectangle 3`.
- **Auto layout is required** to communicate structure and responsiveness — fill/hug/fixed used intentionally, min/max widths set.
- Component **properties and variants** must cover the full behaviour range.
- Variables named **semantically** (`color/surface/primary`, not `blue-500`).
- Documentation in **description fields**, not in canvas frames.

Stated limits: agents reference **up to 200 examples in a file**; and — the line that matters most — **"agents struggle with visual inference alone; structured metadata is essential,"** with static frames lacking auto layout conveying **no sizing or responsiveness intent**.

- URL: https://help.figma.com/hc/en-us/articles/38978644498199-AI-workflows-collection-Best-practices-to-help-Figma-AI-understand-your-design-system
- **Why this matters to us more than to Figma.** Figma is telling humans how to author files so agents can read them. We are generating the files. Every item on that list is something our generator can guarantee by construction rather than request by documentation — semantic layer names, intentional fill/hug, real variants, token-named variables. That is a concrete, externally-specified definition of "editable output," from the party with the most to lose by getting it wrong.

### 4.2b Independent verification of vendor "editable layers" claims: none exists

**[P, verified]** *Figma AI in 2026: Everything it can do — and what it still can't* — Bart Krawczyk (upd. Daniel Schwarz), LogRocket, **2026-04-21**:

- **First Draft:** components/sections/screens only, **no prototyping connections**, struggles with uncommon patterns, and **cannot leverage custom design systems.**
- **Figma Make:** output is "not inherently modular" despite having a file explorer; designs look "every bit AI-generated"; code lacks accessibility and semantic structure.
- **Auto-rename-layers:** considers content, surroundings and relationships, and names duplicates consistently across frames — but **ignores hidden/locked layers, nested instances, and individual vector shapes**, and leaves already-renamed layers alone.

- URL: https://blog.logrocket.com/ux-design/figma-ai-2026-quick-overview/

**[V, unverified]** divRIOTS **ai.to.design** (2026-01-27) claims prompt → "Figma frames, layers, and components… text layers, shapes, groups, auto-layout frames," with **no stated limitations at all** — no naming convention, no accuracy claim, no complexity threshold. Its sibling **image.to.design** (2025-08-08) claims screenshots → "fully editable Figma designs—complete with auto layout, structured layers, and smart naming," and prices in tiers (Image free → Vectors → Quick 20+ → Quality 100+ → Max 500+ credits) — **the pricing tiers are themselves an admission that structural quality is variable**, though no accuracy caveat is published.
- URLs: https://divriots.com/blog/introducing-ai-to-design/ · https://divriots.com/blog/image-to-design-now-converts-screenshots/

**There is not a single independent structural audit of any "editable layers" claim** — not Figma First Draft or Make, not ai.to.design, not image.to.design, not Codia, not Banani. Zero third-party verification. One unverified practitioner claim worth chasing first-hand: that **once you manually edit First Draft output you lose the ability to refine it with further prompts**, forcing early commitment to manual iteration. If true, that is precisely the editability failure our architecture must not have.

### 4.2c Auto-layout inference is unmeasured

Figma ships "Suggest auto layout" (announced Config 2024, matured through 2025). **I found no independent accuracy assessment of it, or of any plugin.** The plugin ecosystem (AutoLayout, Autolayout converter Helper, PavelLaptev/Figma-Auto-Layout-Styles) is entirely heuristic and unevaluated; Builder.io publishes guidance on auto-layout-for-code-conversion with no measurement. Given that CANVAS names auto-layout propagation as one of three primary model failure modes (§3.1), and Figma names auto layout as the mechanism by which intent is communicated at all (§4.2a), **the absence of any measurement here is one of the most striking holes in the field.**

### 4.3 The industry's answer to editability is not a better tree — it is direct manipulation over code

**[V, but instructive] Figma Make** added a **properties panel and annotations** on **2026-07-30**: visual editing of spacing/padding, typography (line height, letter spacing, weights), gap, opacity, z-index, borders, and element reordering, mapped back into the generated code and consuming "color and typography tokens already defined in your codebase." Edits are staged before applying.

The sentence that matters: **"Direct manipulation gives Make a precise target, instead of the searching and guesswork a text prompt requires. Each edit uses far fewer tokens and finishes faster."**

- URL: https://www.figma.com/blog/properties-panel-and-annotations-now-in-figma-make/

Figma also shipped **code layers** at Config 2026 (2026-06-24) — turn a design layer into an interactive code layer by click or prompt — and stated of Figma Motion that "every timing value, every easing curve, every keyframe is readable without interpretation."

- URL: https://www.figma.com/blog/config-2026-recap/ · https://www.figma.com/blog/code-on-the-figma-canvas/

**Read on this:** the market leader, whose generator emits code, spent 2026 building a design-tool editing surface *on top of* generated code — re-deriving properties, tokens and reordering. That is a convergent admission that prompt-only iteration is the wrong loop, and it is an argument for our position (native editable tree) by the route of watching a code generator pay to approximate one. It is a vendor artifact, not evidence of quality; what it evidences is where the effort is going.

---

## 5. Taste and distinctiveness

### 5.0 The honest headline

I found **no measured study of style conditioning, reference boards, negative prompting, or diversity objectives for generated interface design specifically.** But 2026 produced two results that explain *why* output is generic and *why a single quality target cannot fix it*, and both are directly about UI. They are more useful than a style-conditioning ablation would have been.

### 5.1 Designers do not agree on what good is — so "quality" cannot be one number

**[M] DesignPref** — Yi-Hao Peng, Jeffrey P. Bigham, Jason Wu (CMU / Apple lineage — the UIClip group). arXiv:2511.20513, **2025-11-25**. **12,000 pairwise UI-design comparisons from 20 professional designers**, with multi-level ratings and natural-language rationales.

- **Krippendorff's α = 0.25** for binary preferences among *trained* designers. Disagreement traces to differing weightings of design aspects, not to noise.
- **Majority-vote aggregation for training reward models is ineffective.**
- **Personalized preference models beat aggregated baselines using 20× fewer examples.**

- URL: https://arxiv.org/abs/2511.20513

**Consequences, and they are large for us:**

1. Every aggregate design-preference leaderboard — Design Arena, UI-Bench, WebDev/Text Arena — is fitting a consensus that professionals demonstrably do not share. A global "design quality" score has a low ceiling **by construction**, not because the raters were sloppy.
2. This is the strongest available argument that **"taste" is a per-user parameter, not a global optimum.** Chasing an average design preference converges on the generic thing by definition. Personalization (per user, per brand, per project) is not a nice-to-have on top of quality — the DesignPref result says it is *cheaper* than aggregate alignment (20× fewer examples).
3. It also reframes multi-candidate generation: if experts disagree at α=0.25, **presenting several genuinely different directions and letting a human pick is better-founded than trying to select automatically.** The value of best-of-N is in the N, not in the selector (§2.5 says the selector is unreliable anyway).

### 5.2 The measured mechanism of genericness: models regress deviations to the pattern

**[M] Pattern over Pixels** — Khai-Nguyen Nguyen, Oscar Chaparro, Antonio Mastropaolo (William & Mary). arXiv:2608.03691, **2026-08-04**. 1,440 screenshots from 30 Design2Code pages. Method: mask one element's width or font-size and ask the model to recover it from screenshot + HTML context, in cases where that element **deliberately deviates** from a repeated pattern.

| Perturbation | Mean bias rate (answered with the pattern value) | Mean accuracy |
|---|---|---|
| Card width | **69.78%** | 21.17% |
| Text font size | **80.22%** | 7.89% |

Per-model: Codex-5.3 68.61% accuracy on cards collapsing to **13.89%** on text; Flash-3.0 **96.11% bias** on text. More reasoning effort reduced bias, but qualitatively the models **identify the anomalous element and then override it with the pattern-consistent answer anyway**.

- URL: https://arxiv.org/abs/2608.03691

**Why this is the single most important taste result.** It is a measurement of the exact failure that makes generated design feel generic and that destroys art direction: the deliberate exception — the one oversized number, the one wider card, the intentional break in the ramp — is what models are *most likely* to erase, and they erase it while correctly perceiving it. Design is largely the management of intentional exceptions to a system. This says models have a strong prior against exactly that.

Two implications:

- **Aggregate visual-similarity scores hide this.** A model that scores well on SSIM/CLIP fidelity may be regressing outliers to the pattern mean, which reads as "clean" to a metric and "bland" to a designer.
- **A generator that owns a design-language contract must distinguish "conform to the system" from "this is a deliberate exception."** If the contract only expresses the system, the model's pattern prior will flatten every intended deviation. Our contract format should be able to carry *sanctioned exceptions*, not only rules. I found nothing published that does this.

### 5.3 What is measured on diversity (in text/ideation, not design) and probably transfers

**[M] Where does output diversity collapse in post-training?** — Constantinos Karouzos, Xi Tan, Nikolaos Aletras. arXiv:2604.16027, **2026-04-17**. Traced diversity through three parallel post-training lineages of Olmo 3, 15 tasks, four diversity metrics.

Findings:

- The chain-of-thought-distillation lineage "loses most semantic diversity at **supervised fine-tuning**"; the multi-source instruct lineage is hit harder by **DPO**.
- On verifiable tasks, diversity loss splits into a **quality-control component** (removing wrong outputs — benign) and a **residual component** (genuine narrowing among *correct* outputs — the harmful part).
- The decisive claim: **"the collapse is embedded in the model weights by training data, not imposed by the generation format,"** and it "cannot be addressed at inference time alone."

- URL: https://arxiv.org/abs/2604.16027

**Consequence for us, if it transfers:** the sameness of AI-generated design is not primarily a prompting problem, and temperature, negative prompts, or "be original" instructions cannot repair it. It is a property of post-trained weights. That argues for our own fine-tune on design data with diversity preserved as an explicit objective, and against expecting prompt engineering to buy distinctiveness. It also sits uncomfortably beside §2.2: the Apple result says fine-tune on designer preference to get quality, and this result says preference post-training is exactly where diversity dies. **Those two findings are in tension and nobody has reconciled them for design.** That tension is, I think, the most interesting open research question in this whole area for a tool like ours.

**[M] Interventions that raised diversity** (all text/ideation, none design):

| Work | Date | arXiv | Effect |
|---|---|---|---|
| Beyond the Hivemind: Meta-Persona Anchoring (Fu et al.) | 2026-05-31 | 2608.02618 | pairwise cosine similarity ~0.85 → ~0.65 |
| Seeing the Hivemind: consensus-aware interaction (Khan, Wester) | 2026-06-08 | 2606.09587 | semantic diversity **+85–167%**, consensus phrases −43–95% |
| Parameter-Efficient Neuroevolution / QD-LLM (Guo et al.) | 2026-05-10 | 2605.09781 | +46.4% coverage, +41.4% QD-Score |
| Barriers to Diversity in LLM-Generated Ideas (Deng et al.) | 2026-02-23 | 2602.20408 | targeted prompting improved diversity; LLM ideas below human baseline due to fixation |
| CreativeDC (Nguyen et al.) | 2025-12-29 | 2512.23601 | ~1.6× more distinct high-utility outputs |
| Incentives shape human–AI co-creation (Jo, Raghavan) | 2026-04-04 | 2604.03529 | originality incentives → collectively more diverse output than quality-only rewards |

**[M] Counterweight — there may be a floor.** *IDEAFix* (Carichon et al., arXiv:2606.00875, 2026-05-30) reports "persistent output homogenization across models, confirming inherent limits in their ability to generate diverse solutions." And *Human diversity fuels collective creativity that LLMs cannot simulate or sustain* (Dong, Yakura; arXiv:2607.26899, **2026-07-29**) found "AI ideation compressed collective diversity for everyone" — with the striking detail that L2 writers' pre-existing diversity advantage became undetectable once AI assistance was introduced. If that transfers, an AI design tool homogenizes *across users*, not just within one output — and multi-candidate generation from one model does not fix it, because the candidates share the collapse.

### 5.3a Reference conditioning: the one measured support for "give it a brief, not a label"

**[M, secondhand — MDPI page 403'd]** *Optimizing Retrieval-Augmented Generation-Assisted User Interface Generation: A Comparative Study on Data Standardization for Brand Visual Consistency* — MDPI *Engineering Proceedings* 120(1):37, 2025, DOI 10.3390/engproc2025120037. Two findings:

- **Brand style references significantly improve generated-UI consistency, and without reference material outputs default to generic styles and lack brand distinctiveness.** This is the only *measured* support I found for reference/exemplar conditioning as an antidote to genericness in UI specifically.
- A genuine format/preference divergence: **structured natural-language guides yielded the highest CSS recall, but participants preferred outputs derived from plain text.** A measured instance of "more compliant ≠ preferred" — worth remembering before we over-formalize the contract.

**[M] Design-System-Aware Development with AI: Evaluating Productivity and Design Consistency** — Luciane Silva, Thayssa Rocha, Nicole Davila, Gustavo Pinto. arXiv:2607.13156v1, **2026-07-14**. **49 professional developers** at Zup Innovation, Angular/iOS/Android, controlled between-subjects, two cycles.

| Metric | Manual | DS only | AI + DS |
|---|---|---|---|
| Task completeness | 68% | 85% | **96%** |

Time-to-delivery fell **46.7%–69.4%**; variance collapsed (Angular SD 145 → 85 → 42).

- URL: https://arxiv.org/html/2607.13156v1
- **Note the framing carefully:** the authors describe the result as "more uniform and predictable results." Design-system grounding buys **consistency, explicitly not distinctiveness.** Every mechanism that raises compliance also narrows the output distribution. That is the trade we are making, and we should make it knowingly.

### 5.3b Negative prompting will be partially defeated

**[M] The Homogenization Problem in LLMs: Towards Meaningful Diversity in AI Safety** — Ian Rios-Sialer. arXiv:2601.06116v3, **2026-05-04**. Names two homogenization mechanisms — **unbalancing representation within normativity** and **strengthening pull toward normativity** — and shows in a case study (Claude 3.5 Haiku, 201 samples/condition) that **normativity acts as an attractor stronger than surface-level constraints**: even explicit marking was partly overridden.

- URL: https://arxiv.org/html/2601.06116v3
- Applied to design, this predicts that a negative list ("no purple gradients, no Inter, no centred hero") will be **partially defeated** rather than obeyed. Caveat: the paper's proposed interventions have no empirical validation.
- **I found no measured study of negative prompting for UI or design generation at all.** Treat negative lists as weak, not sufficient.

### 5.3c One diversity mechanism that fits a design tree unusually well

**[M] Control the Temperature: Selective Sampling for Diverse and High-Quality LLM Outputs** — Sergey Troshin, Wafaa Mohammed, Yan Meng, Christof Monz, Antske Fokkens, Vlad Niculae. arXiv:2510.01218, **2025-09-20**. Diagnoses the quality/diversity trade precisely: accuracy loss from high temperature comes from **sampling wrong continuations at a small number of sensitive decoding positions**, not uniformly. Mechanism: a lightweight risk classifier switches greedy ↔ high-temperature per position.

- URL: https://arxiv.org/abs/2510.01218
- **This maps onto our problem better than onto prose.** If we emit a typed design tree, we know which fields are *structural* (parent links, node types, layout modes — must be right) and which are *stylistic* (colour choice, radius, type pairing, spatial rhythm — should vary). Being greedy on structure and high-temperature on style is directly implementable and requires no risk classifier, because our schema already tells us which is which. **This is the most actionable un-taken idea I found in the whole review.**

**[Pre-2026] Diversity search methods exist but nobody has applied them here.** *Determinantal Beam Search* (Clara Meister, Martina Forster, Ryan Cotterell, arXiv:2106.07400) recasts each beam step as subdeterminant maximization over a DPP kernel — diagonal = candidate quality, off-diagonal = pairwise similarity, giving repulsion between candidates. Plus *Diverse Beam Search* (Vijayakumar et al.). **I found no application of DPP or diverse beam search to UI or design-tree generation.** The nearest work is graphic-layout GAN/diffusion diversity (arXiv:2301.06629; Shi & He, DEAI 2025, DOI 10.1145/3745238.3745244, which names the diversity↔sample-quality trade-off as its central challenge). For multi-candidate *directions* — which §5.1 argues is the right use of N — this is unexplored and cheap to try.

### 5.4 Do designers rate style-conditioned output as better, or merely different?

**No study answers this.** But two 2026 datasets provide the instrument, and both carry warnings that should shape how we evaluate anything.

**[M] TASTE: A Designer-Annotated Multi-Dimensional Preference Dataset for AI-Generated Graphic Design** — Haonan Zhu, Elad Hirsch, Alexandria Minetti, Allison Nulty, Purvanshi Mehta (Lica World / Contra). arXiv:2605.20731v2, **2026-06-02**. **9 dimensions**, 5 designers per cohort, 80 prompts per dimension, **14,400 ratings**, 4 generators, pairwise → Bradley-Terry, designers paid ~$90/hr, with hallucination flags.

The finding that should shape our evaluation design: **designer agreement is dimension-dependent by ~2.2×.**

| Dimension | Kendall τ |
|---|---|
| Descriptions–Typography (rendering fidelity) | **+0.224** (strongest) |
| Spatial accuracy | +0.182 |
| Aesthetics–Colour harmony | **+0.103** (weakest) |

Cross-domain anchors place design-taste agreement *between* subjective-taste and photo-quality regimes (Sushi +0.133, MovieLens +0.200, HPSv2-test +0.267). No Condorcet cycling above null — so there are **no factional taste camps, just genuinely low agreement**. Off-the-shelf scorers barely transfer: best dedicated scorer HPSv2.1 = 0.543 macro accuracy, best VLM Qwen3-VL-8B = 0.539, a TASTE-trained head = 0.611, against a **0.741 single-rater ceiling**.

Authors' recommendation, which we should adopt wholesale: **treat description-fidelity criteria as the hard gate and aesthetic criteria as soft preferences.**

- URL: https://arxiv.org/html/2605.20731v2

**[M] DesignSense: A Human Preference Dataset and Reward Modeling Framework for Graphic Layout Generation** — Varun Gopal, Rishabh Jain, Aradhya Mathur, Nikitha SR, Sohan Patnaik, Sudhir Yarram, Mayur Hemani, Balaji Krishnamurthy, Mausoom Sarkar. arXiv:2602.23438, **2026-02-26**. **10,235 human-annotated preference pairs**, four-class labels (left / right / both good / both bad) to capture ambiguity explicitly.

- **+54.6% Macro-F1** over the strongest proprietary baseline; frontier VLMs "fail catastrophically on the full four-class task."
- Used as an RL reward: **~+3% generator win rate.** Inference-time best-of-N selection: **+3.6%.**

- URL: https://arxiv.org/abs/2602.23438
- **Note how small those last two numbers are.** A reward model can be dramatically better than baselines at *judging* and still move the generator only ~3%. The ceiling is in selection and steering, not in the judge's accuracy — which is the same conclusion §2.5 reached from the other direction.

**The "both good / both bad" four-class design is a detail worth stealing.** Forcing a binary preference on two equally-fine or equally-bad designs manufactures noise, which is plausibly part of why DesignPref's α is 0.25.

### 5.5 What retrieval does for distinctiveness — ambiguous

PrototypeFlow's retrieval ablation (§2.3) shows retrieval strongly improves FID. But FID rewards typicality. Retrieval from a corpus of *good, varied* designs could plausibly increase distinctiveness; retrieval from a corpus of *common* designs would cement genericness. **No paper I found separates these two effects.** Exemplar conditioning is therefore the most promising lever for taste and simultaneously the one with the least evidence about which direction it pushes.

---

## 6. Benchmarks and datasets

### 6.0 The structural finding: four silos, and the intersection we need is empty

**There is no benchmark that measures "design quality from a prompt, in an editable structured document, across multiple screens."** Not one. The literature splits into four silos, each of which explicitly disclaims the others' axis:

| Silo | Measures | Blind to | Examples |
|---|---|---|---|
| Screenshot→code fidelity | pixel/CLIP similarity to a **target screenshot** | design quality from a prompt — there is no prompt, only a target | Design2Code, Figma2Code, DesignBench, WebCompass, MT-Web2Code, Vision2Web |
| Human-preference arenas | aggregate crowd or expert preference on rendered output | structure, editability, a11y, cross-screen coherence | Design Arena, Text/WebDev Arena, UI-Bench |
| Interactivity / function | does it work | does it look good; is it editable | Interaction2Code, WebIGBench, I-WebGenBench, VISTA, App-Bench |
| **Editability / structure** | can you edit the result afterwards | prompt-driven aesthetic quality | **ReDesign / Figma Edit Replay**, DesignAsCode, ComUIBench, SPRITE |

The fourth silo is new — roughly six months old.

The two axes we care most about, **prompt→editable-design-document** and **cross-screen coherence**, fall between the silos. ReDesign is image→structure. UI-Bench is prompt→rendered-site. The intersection has no benchmark in it.

### 6.1 The one in our modality

**CANVAS** — Daeheon Jeong, Seoyeon Byun, Kihoon Son, Dae Hyun Kim, Juho Kim. arXiv:2511.20737 (v1 2025-11-25, v2 2025-11-27). **598 tasks drawn from 3.3K mobile UI designs across 30 functional categories.** Models operate real design software (Figma/Sketch) through **50 predefined tool operations** — creation, deletion, layout adjustment, styling, content modification — relayed via **Model Context Protocol**.

Two task types: **design replication** (reproduce a whole screen) and **design modification** (change a specific part of an existing screen).

Four metrics at three levels of visual perception: **SSIM** (feature), **saliency similarity** via UEyes (attention/pattern), **BLIP caption similarity** (object/semantic), plus **component-wise similarity** (position, colour, text content, match rate).

| Model | Replication SSIM | Modification SSIM |
|---|---|---|
| Gemini-2.5-Pro | **0.774** | 0.867 |
| GPT-4.1 | 0.767 | **0.890** |
| GPT-4o | 0.739 | 0.843 |
| Gemini-2.5-Flash | 0.736 | 0.874 |
| Claude-3.5-Sonnet | 0.725 | 0.816 |

- URLs: https://arxiv.org/abs/2511.20737 · https://arxiv.org/html/2511.20737v2

**What it does not measure**, per the paper: layer-structure naming, explicit editability, hierarchical soundness. "It focuses on visual output similarity rather than design file quality or maintainability." It is also **reference-based** — both tasks compare against a ground-truth design — so it measures *fidelity to a target*, not design quality from an open prompt. Model list is dated (pre-GPT-5, pre-Claude-4/5, pre-Gemini-3).

### 6.2 The editability benchmark

**Figma Edit Replay Benchmark** (inside ReDesign, ECCV 2026) — 909 files, 14,796 edits, six edit types, SSIM-on-post-edit-render plus OCR text recall. Described in §4.1. Closest thing that exists to measuring whether generated structure survives being edited. Does not measure naming, grouping, or auto-layout.

### 6.3 Accessibility benchmark

**RealUIReq-300** (300 real-world UI requests curated from public web pages) with **UIReq-6.8K** for training, from A11YN (arXiv:2510.13914). Metric: **Inaccessibility Rate** from an accessibility testing engine, severity-weighted. This is a *deterministic* metric — no judge model — which makes it the most trustworthy quality signal in this section.

### 6.3a Prompt-driven design quality: UI-Bench (the only one, and it is stale)

**[M] UI-Bench** — Sam Jung, Agustin Garcinuno, Spencer Mateega (AfterQuery). arXiv:2508.20410, **2025-08-28** (final 2025-09-03). **4,047 blinded expert pairwise matches**, TrueSkill μ, 10 tools × 30 prompts = 300 sites, judged on "visual excellence."

Leaderboard (fetched 2026-08-08; **no update date shown on the page**): Orchids 30.08 · Figma Make 27.46 · Lovable 27.14 · Anything 25.46 · Bolt 24.44 · Magic Patterns 24.23 · Same.new 23.57 · Base44 (Wix) 23.47 · **v0 22.24** · Replit 20.95.

- URLs: https://arxiv.org/abs/2508.20410 · https://uibench.ai/leaderboard
- **This is the closest published thing to "design quality from a prompt," and it ranks TOOLS, not models, on 30 public prompts, and appears not to have been re-run in ~11 months.** So no 2026 tool or model is covered.
- Its central finding is the most useful part: *the same models produce wildly different designs depending on orchestration, template libraries and asset curation.* Harness over model.
- **Gameable by construction:** public 30-prompt set, tool-level ranking → a vendor can tune templates against it.
- Does not measure editability, layer structure, accessibility, cross-screen coherence, or function.

### 6.3b Cross-screen coherence: one partial instance

**[M] ComUICoder / ComUIBench** — Jingyu Xiao, Jiantong Qin, Shuoqi Li, Man Ho Lam, Yuxuan Wan, Jen-tse Huang, Yintong Huo, Michael R. Lyu (CUHK). arXiv:2602.19276, **2026-02-22**. A **multi-page** complex-webpage benchmark **with component annotations**, measuring code-fragmentation reduction, reuse across repetitive components, and **UI consistency**.

- URL: https://arxiv.org/abs/2602.19276
- **The closest published thing to a cross-screen coherence metric** — but it measures consistency of *code components*, not of a design system, and it is reference-based. Still, the metric idea (does the same visual element resolve to the same reusable component across pages?) transfers to a design tree almost unchanged, and is exactly what Muzli's "button A and button B share appearance but not identity" complaint (§3.2) describes.

### 6.3c Flow-level evaluation now exists

**[M] FlowEval: Reference-Based Evaluation of Generated User Interfaces** — Jason Wu, Priyan Vaithilingam, Eldon Schoop, Jeffrey Nichols, Titus Barik (**Apple**), **July 2026**. Measures **navigation-trace similarity using dynamic time warping** against a reference site, and reports strong correlation with expert judgment.
- URL: https://machinelearning.apple.com/research/floweval-ui-evaluation
- The first flow-level (rather than screen-level) evaluation method I found. Still **reference-based** — it needs a target site — so it measures fidelity to a known flow, not whether an invented flow is good. But the DTW-over-navigation-traces idea is the closest existing instrument to cross-screen coherence, and it is only weeks old at time of writing.

### 6.3d Learned design-quality scorers

**[M] UIClip: A Data-driven Model for Assessing User Interface Design** — Jason Wu, Yi-Hao Peng, Amanda Xin Yue Li, Amanda Swearngin, Jeffrey Bigham, Jeffrey Nichols. **UIST 2024**, arXiv:2404.12500.

- Trained on **JitterWeb** (~2.3M screenshots from 300k pages, synthetically degraded by jitter functions on **colour, font size, layout, contrast**) plus **BetterApp** (1,200 professional-designer pair rankings).
- Agreement with designers: **75.12%** on synthetic pairs, **73.88%** on human-rated pairs.
- Demonstrated downstream uses: **ranking multiple LLM-generated UIs**, generating design tips, quality-aware example retrieval.

- URLs: https://arxiv.org/pdf/2404.12500 · https://uimodeling.github.io/uiclip/
- **Still the standard two years on — I found no 2026 successor.** Screenshot-only; no structure, no prompt conditioning.
- **The JitterWeb recipe is the transferable part: synthesize the defects you can name, then train a critic on them.** On a design tree we control the perturbations *exactly* — we can jitter spacing off-scale, break a type ramp, drop contrast, misalign a group, duplicate a component instead of reusing it, and generate labelled training data for a critic that is grounded in defects we defined rather than in a VLM's opinion. Given how badly VLM judges perform (§2.5) and how badly free-form AI critique performs (§3.0d), this looks like the most defensible route to an automated critic.

**[M] UICrit** (UIST 2024) is the companion critique dataset, splitting design quality into aesthetics and usability.

**[M] UXBench** — Wenjie Wang, Yue Huang, Zipeng Ling, Han Bao et al. arXiv:2606.16262, **2026-06-15**. Measures the **actionability** of LLM-generated UX critique: local-first runnable web fixtures across 10 product-surface families, coverage-gated browser exploration (the model must collect interaction evidence before reporting), and — the key idea — **report quality is defined as whether a fixed downstream repair agent can improve the interface using the critique ("repair-lift"), validated against humans.** 8 frontier models; "distinct rubric-level repair signatures"; leadership trades across surface categories; the field is unsaturated.
- URL: https://arxiv.org/abs/2606.16262
- **"Repair-lift" is the best metric design I encountered in this review.** It sidesteps the entire judge-reliability problem: you never ask whether the critique is *correct*, only whether acting on it *improves the artifact*. That is measurable end-to-end and it is exactly how we should evaluate any critic we build.

### 6.4 Reference-following / rationale-fidelity benchmark

**Design Theater** (arXiv:2607.22928, 2026-07-24) — 24 tasks × 5 tools = 120 interfaces, scoring whether stated rationale and prompt-embedded UX principles are actually implemented. This is the only benchmark I found that evaluates **direction→realization fidelity**, which is precisely our architecture's risk surface. Small, new, single-group, no leaderboard.

### 6.5 What the benchmark landscape fails to measure

Consolidating across all of the above:

- **Design quality from an open prompt.** CANVAS, ReDesign, and Design2Code-family benchmarks are all reference-based (a target screenshot or design exists). Almost nothing measures "given this brief, is this a good design," because that needs human raters or an unreliable VLM judge (§2.5).
- **Cross-screen coherence.** I found no benchmark evaluating a *set* of screens for shared design language, component identity, or IA consistency. Every benchmark scores one screen at a time. Given that practitioners name cross-screen incoherence as a top failure (§3.2), this is a striking hole — and it is exactly the axis our "one design-language contract per direction" claim lives on. **We cannot validate that claim against any public benchmark.**
- **Layer naming and semantic grouping.** Unmeasured everywhere, including in the editability benchmark.
- **Auto-layout / constraint correctness.** CANVAS observes auto-layout failures qualitatively; nothing scores them.
- **Distinctiveness.** No design benchmark measures it. FID actively penalizes it.
- **Missing states** (empty/loading/error). Not in any benchmark I found.

### 6.6 Judge reliability, as a benchmark-trust question

Every benchmark above that scores *quality* rather than *similarity* leans on a VLM judge, and §2.5 establishes that judges are 32–34% exact-agreement with humans in adjacent domains, that cross-VLM ICC inside a UI paper was **0.021**, and that good judge scores do not imply good best-of-N selection. Practical rule: **trust the deterministic metrics (SSIM on renders, OCR recall, WCAG violation counts, schema validity, node counts) and treat VLM-scored leaderboards as directional only.**

---

## 7. Model choice

### 7.1 The strongest evidence says a small aligned model beats a frontier general model

**[M] Apple / CHI '26** (arXiv:2509.16779): **Qwen3-Coder 30B fine-tuned on sketch feedback — 1242 Elo, 80% win rate — vs GPT-5 at 1121 Elo, 67%.** The untuned Qwen3-Coder 30B tied GPT-5 exactly (1121, 66%), so the entire gain is attributable to the design-data alignment, not the base model. Judges: 6 HCI experts (research-team members — the main weakness of this result).

**[M] UI2Code^N** (arXiv:2511.08195): a **9B** open model reported SOTA on UI drafting, polishing and editing, "even outperforming larger models," via continual pre-training + SFT + RL with visual feedback (RVPO). Magnitudes unverified by me.

**[M] UI-UG: A Unified MLLM for UI Understanding and Generation** — Hao Yang, Weijie Qiu, Ru Zhang, Zhou Fang, Ruichao Mao, Xiaoyu Lin, Maji Huang, Zhaosong Huang, Teng Guo, Shuoyang Liu, Hai Rao. arXiv:2509.24361, 2025-09-29/30. Uses an **"LLM-friendly domain-specific language"** rather than raw code, trained with SFT + **GRPO** (understanding) and **DPO** (generation). Claims SOTA on understanding "outperforming both larger general-purpose MLLMs and similarly-sized UI-specialized models," and generation comparable to larger models at "a fraction of the computational cost." **No numbers in the abstract** — the paper does not state model size or benchmark figures where I could read them. Weak as evidence, but it is a third independent instance of the same pattern, and notably it also chose a **DSL over code**, like us.

**Pattern across all three: for structured UI/design output, domain alignment beat scale.** That is unusually consistent for three independent groups, and it is the opposite of the general-purpose-frontier-model default. Caveat: all three compare against *general* frontier models on *design* tasks; none compares against a frontier model that has itself been given a strong schema, registry and validator. Given that the schema was worth −3.1 points in GameUIAgent (§2.1), a well-scaffolded frontier model may close much of this gap, and no published experiment isolates that.

### 7.1a Structured output: schema validity is easy, semantic correctness is not

Consolidating §2.1's counterweight into a model-choice conclusion, because it *is* one:

| Finding | Source | Number |
|---|---|---|
| Hard constraints buy validity and cost accuracy in small models | The Constraint Tax (2605.26128) | validity 61.5→100%, accuracy 19.7→11.0%, wrong-valid 49.5→88.9% |
| Frontier models fail **completely** past a schema-breadth threshold | ExtractBench (2602.12247) | **0% valid at 369 fields, all of GPT-5/5.2, Gemini-3 Flash/Pro, Claude 4.5 Opus/Sonnet** |
| Even the best model is only ~80% semantically right at 100% schema validity | OrderBench (2607.18261), 2,400 calls | 100% schema validity, ~80% semantic success; weaker models show double-digit schema-valid *unsafe acceptances* |
| Generation is harder than conversion; renderable harder than text-only | StructEval (2505.20139, latest 2026-04-02), 18 formats, 44 task types | o1-mini averages **75.58**; open-source ~10 points behind |
| Format restriction degrades reasoning | Let Me Speak Freely? (2408.02442) | not overturned by any 2026 paper I found |
| A sampling parameter can destroy it independent of the model | arXiv:2607.09791 | repetition penalty θ=1.3 → JSON validity **97% → 23%** across 200 schemas |
| Schema handling is not portable across providers | TSCG (2605.04107) | Phi-4 14B **0% → 84.4%** at 20 tools; Opus 4.7 / GPT-5.2 / Sonnet 4 have "distinct operator-response profiles" |

**The operational conclusion: report four metrics separately — schema validity, semantic correctness, executable/renderable correctness, and wrong-but-valid rate.** A single "it parsed" number will mislead us badly, and the field has now demonstrated that in several domains.

### 7.2 General leaderboards — narrow metrics, and none of them scores our task

**[M, but narrow] CANVAS** (§6.1) is the only design-tool-operation ranking I verified from the primary source: Gemini-2.5-Pro best at replication (0.774 SSIM), GPT-4.1 best at modification (0.890). Metric is render similarity to a reference. Models are from 2025. **Open-source models were excluded for high multi-turn tool-invocation failure rates** — worth noting if we plan to drive a tool API with an open model.

**[M, via third-party mirror — see §8.2] Design Arena, "Website" category, snapshot 2026-08-07**, 89 models. Bradley-Terry on **crowd pairwise preference of a single rendered website**; anonymized models, 4 sampled per session, ~200 pairwise comparisons minimum for inclusion (<50 filtered as preliminary):

Kimi K3 **1379** · Claude Opus 5 1343 · GLM-5.2 1339 · Claude Fable 5 1328 · Gemini 3.6 Flash 1323 · Grok 4.5 1323 · Claude Opus 4.7 1319 · Claude Sonnet 4.6 1309 · Gemini 3.1 Pro 1275 · DeepSeek V4 Pro 1259 · **GPT-5.5 1280 (rank 24)** · GPT-5.4 1243.

- Methodology: https://www.designarena.ai/about · standings via mirror https://benchlm.ai/benchmarks/designArenaWebsite
- **I could not load the primary leaderboard** (JS-rendered; `/api/leaderboard` returns 405), so these are mirror figures without per-model vote counts.

**[M] App-Bench** (AfterQuery), snapshot **2026-08-03**: binary functional rubrics, best-of-3 one-shot, 6 full-stack projects — Orchids 76.80% · Claude Code (Opus 4.5) 67.50% · v0 64.90%. **Function only, zero design signal.**

**Three honest reads on all of this:**

1. **Anthropic Opus-class models and Chinese open-weight frontier models (Kimi K3, GLM-5.2, Qwen3.x Max) dominate design-preference arenas**, with Anthropic occupying much of the top 20.
2. **OpenAI underperforms specifically on design-preference metrics relative to its general-intelligence standing** — GPT-5.5 at rank 24 on Design Arena Website while GPT-5.6 sits top-5 on Artificial Analysis' general index. And yet **Figma shipped GPT-5.6 in Figma Make on 2026-07-09**, citing "accurate first results and fast iterations" (vendor claim, no data). Either Figma optimized for latency and iteration rather than one-shot aesthetics, or arena taste diverges from real design workflow. **You cannot tell which from public data.**
3. **Harness beats model, repeatedly and by larger margins than model choice.** UI-Bench's core finding is that *the same models produce wildly different designs* depending on orchestration, template libraries and asset curation. App-Bench: a tool (Orchids, 76.8%) beat Claude Code on Opus 4.5 (67.5%). A skill file moved accessibility **+74 pp**. Registry-based context moved compliance to **95.08%**. Piecewise decomposition moved structural success **+40 pp**. **Every scaffolding intervention in this document has a larger effect than any model swap.**

**And the decisive point for us: there is no leaderboard for our task.** Every ranking above scores rendered HTML or React. Zero score prompt→structured-design-tree. If we want to know which model is best at emitting our tree, we have to measure it ourselves.

**[M, third-party judgement worth noting] BenchLM — an aggregator of these leaderboards — marks every UI/design leaderboard "display-only" and excludes them from its aggregate ranking.** A third-party aggregator declining to trust them is a useful signal about how much weight they carry.

**[V/weak] GenDesigns, "We Tested 5 LLMs for UI Generation"** — published 2026-03-15, page updated 2026-08-08. 10 prompts × 5 models × 3 runs = 150 generations; 3-person panel (designer, developer, PM) scoring visual quality 25%, layout logic 25%, code quality 20%, component accuracy 15%, consistency 15%; HTML+Tailwind at 390px. Results: Claude 4 Opus 8.4, GPT-4o 8.2, Gemini 2.5 Pro 7.8, DeepSeek V3 7.4, Llama 4 7.0.
- URL: https://gendesigns.ai/blog/llm-ui-generation-benchmark-2026
- **Discount heavily.** GenDesigns sells a competing AI design tool and states its product wraps these models to improve outputs — a direct conflict. The model roster is oddly dated for a March 2026 test (GPT-4o, Claude 4 Opus), which suggests the "updated August 2026" page was not re-run. Their own stated caveat is the most useful line in it: **"prompt quality matters more than model choice."**

**Design Arena** (designarena.ai) describes itself as "the largest crowdsourced benchmark for AI-generated design," with real-user pairwise preference across web/game/mobile dev and design tasks (SVG, slides, logos), capturing agent traces, tool calls, re-prompts, failures and retries. I could **not** retrieve current standings, vote counts, or methodology detail from the leaderboard page. **WebDev Arena** (LMArena) has moved to arena.ai/code and I could not extract its current leaderboard either. Both are human-pairwise-preference on *code-producing* tasks, so even with numbers they would not measure design-tree output.

### 7.3 Long structured output

**Breadth is measured, and it is a cliff.** ExtractBench (§2.0): **0% valid output at a 369-field schema across GPT-5, GPT-5.2, Gemini-3 Flash/Pro, Claude 4.5 Opus/Sonnet.** StructEval (arXiv:2505.20139, latest version **2026-04-02**, 18 formats, 44 task types) adds two relevant findings: **o1-mini averages only 75.58**, open-source models ~10 points behind, and **generation is harder than conversion while renderable content is harder than text-only structure.** A structural analogue from another domain shows the same shape: *When Close Enough Is Not Enough: Autoregressive Drift in Quantum Circuit Synthesis* (arXiv:2607.12780, 2026-07-14) — exact structural equivalence **88% at ≤9 gates → near zero beyond 26**.

**Depth is not measured.** Nothing I found measures quality or validity as a function of *depth* or *node count* in a nested design tree. ExtractBench measures flat breadth; the drift paper measures sequence length.

**What the field does instead is decompose, and now with numbers behind it.** GameUIAgent caps its Design Spec JSON at a **6,000-token budget per call**; IBM's piecewise pipeline moved structural success **31.5–82.8% → 74.1–97.8%** (§2.0); ReDesign verifies per expansion step; ComUICoder segments then merges. Every editable-tree system I found decomposes; none generates a whole document in one pass. See §9.

---

## 8. Who is doing this, and what is actually known about how

### 8.0 Six things that happened since May 2026 that change the picture

| Event | Date | Why it matters |
|---|---|---|
| **Figma acquired Orchids — the #1-ranked tool on the only public design benchmark — and sunset it** | announced 2026-07-07, offline 2026-07-18 | Figma bought the measured leader outright. No technical detail published about what carries over. |
| **Motiff is dead** — global shutdown forced by a Figma IP settlement | announced 2026-04-24, offline 2026-06-23, data deleted 2026-10-31 | **The most technically advanced editable-design-tree generator was killed by litigation, not product failure.** See §8.2 — its docs are the most useful artifact in this whole review. |
| **Claude Design** launched (2026-04-17, Opus 4.7) then had a major overhaul | 2026-06-17 | Shipped **the only in-loop design-system validation/auto-correct pass in any product.** |
| **Config 2026** — Code Layers, Motion, Shaders, Generative Plugins, Weave, Figma Agent; First Draft retired *into* the agent on 2026-05-20 | 2026-06-23/25 | Figma's answer is agent-on-canvas plus bidirectional code↔layer conversion. |
| **Replit Design** launched | 2026-07-29 | Multi-model, and **conditioned on Mobbin's 600,000+ screen library** — retrieval-grounded design conditioning in a shipping product. |
| **Cursor / Anysphere acquired by SpaceX**, $60B all-stock | announced 2026-06-16 | Category-defining capital event in adjacent AI coding. |

Context that reframes all of it: **Figma's share price fell below $20 by June 2026, market cap under $10B**, and Mike Krieger resigned from Figma's board in April 2026 after reports that Claude Opus 4.7 would ship design capabilities competing with Figma's core product. [P — compiled from Wikipedia/Figma IR, Aug 2026]

**Also worth knowing: Galileo AI no longer exists as a product.** It was acquired by Google in early 2025 and became **Google Stitch**. Galileo originally output HTML/CSS/assets exportable to Figma — **not** a native design tree, contrary to the many 2026 listicles still claiming "editable Figma frames" for it. Several AI-tool directories still list Creatie, Motiff and Galileo as live 2026 products with recent traffic stats. **Directories are unreliable for company status.** Creatie went offline 2025-08-04 and its domain is now listed for sale.

### 8.1 The classification that matters: what is the artifact?

**Class A — native editable design tree (frames, auto-layout, components).** Only four credible entries, and one is dead: **Figma agent**, **Motiff** (dead), **Anima Buddy** (unverified), **Miro Prototypes** (fidelity unproven). Plus **Uizard** (Miro, dormant since Jun 2024, and its tree is trapped — no Figma export at all) and **Visily**.

**Class B — code as the artifact, with a visual surface over it.** Everyone else of note: v0, Lovable, Figma Make, Claude Design, Google Stitch, Replit, Bolt, Magic Patterns, Subframe, Onlook, Tempo, Framer (Workshop), Builder.io, Locofy, Readdy.

**Class C — library-constrained assembly.** Relume, TeleportHQ.

**Class D — raster tools that acquired layer structure.** Canva.

**Class E — substrate, not generator.** Penpot: ships a genuine editable design tree that agents write into via MCP, and **deliberately has no prompt-to-design feature at all.**

**The honest summary: nobody has solved native editable-tree generation.** The one company that came closest was killed by a lawsuit.

### 8.2 Motiff is the most instructive artifact in this review — read its docs, not its marketing

**[VE]** Motiff produced native editable layers with **auto-layout by default** on preset design systems, and — uniquely — **documented its export fidelity precisely**:

- **`.fig` file export retains instances and preserves styles and colour variables.** Caveats: main components inaccessible until reconnected via library management; preserved styles/variables read-only.
- **The *plugin* "Copy Layers to Figma" path detaches instances, styles and variables entirely.**

- URL: https://motiff.com/help/others/385547512936960

**That two-path distinction is the Rosetta Stone for evaluating every "exports to Figma" claim in this category.** Banani, Flowstep and Readdy all describe *copy-paste*. On these priors, most long-tail "editable Figma export" claims are the lossy path. It is directly measurable if we get accounts.

**Motiff's engineering blog is directly relevant to our renderer** (2024-06-24, genuinely technical): the document is a **key-value database** — every element a `NodeId` plus property keys, with all editing reducing to Create/Update/Remove and ordered "Systems" recomputing derived properties. **They abandoned Skia** — "Skia forces a reranking of rendering instructions," instructions accumulate before execution, making timing uncontrollable — and shipped a **custom WebGL renderer at 2.27× the Skia implementation's performance**, supporting **up to one million layers per page** via per-property-type memory layouts.
- URL: https://medium.com/motiff/performance-magic-behind-motiff-527d902d6847
- Note this cuts *against* our own Rust/Skia direction and deserves reading on its merits rather than dismissal. Counterweight: **Penpot converged the other way in 2026** — release 2.16.0 (2026-06-11) added WebGL rendering as a preference and 2.17.0 (2026-07-22) renders the prototype viewer with a **WASM (Skia) engine.** Two serious teams, opposite conclusions.
- Motiff's separate **AI Layout** feature infers auto-layout from free-positioned layers using a model "trained on extensive layout data," deliberately preserving original spacing on the theory that designers position intentionally. [V] **This is the only product-level auto-layout *inference* claim I found, and it is unmeasured.**

**Motiff also demonstrates the field's evaluation problem perfectly.** Its `/research` page describes an elaborate apparatus — 6+ modalities, 50+ industries, 7+ workflows, criteria (component rationality, style variety/harmony, aesthetic appeal, creativity), continuous automated scoring plus daily human review — and publishes **zero results, no baselines, no paper.** (Beware third-party sites quoting precise-looking "94% / 90% / 86% / 92%" figures for Motiff — those are invented editorial scores with no method.)

### 8.3 Per-product: what is known about the pipeline

**v0 (Vercel) — by far the best-documented pipeline in the industry. [VE]** From *How we made v0 an effective coding agent* (2026-01-07):

- **Dynamic system prompt** — intent detection via embeddings + keyword matching injects target-SDK knowledge from "hand-curated directories with code samples designed for LLM consumption," deliberately instead of web search because search results go stale.
- **LLM Suspense** — streaming-time transformation: blob URLs swapped for short tokens; **every lucide-react icon name embedded in a vector DB** so icon mismatches are corrected "within 100 milliseconds" with **no additional model call.**
- **Autofixers** — post-generation AST work (wrapping `useQuery` in `QueryClientProvider`, completing package.json, repairing JSX/TS), deterministic fixes plus "a small, fast, fine-tuned model," completing "in under 250 milliseconds."
- Stated outcome: base LLMs error "as often as 10% of the time" in isolation; the composite pipeline gives "a double-digit increase in success rates."
- Composite model family (2025-06-01): `v0-1.5-md` on Claude Sonnet 3.7, `v0-1.5-lg` on Claude Sonnet 4, and **`vercel-autofixer-01` trained with Fireworks AI using reinforcement fine-tuning.** Reported error-free generation: v0-1.5-md 93.87%, Claude 4 Opus 78.43% — method not disclosed, so treat the numbers as [V].

- URL: https://vercel.com/blog/how-we-made-v0-an-effective-coding-agent
- **And here is the punchline: v0 is UI-Bench rank 9 of 10 (22.24, 41.2% win rate) [M], and Design Theater TFS 0.74, 4th of 5 [M].** The best-engineered reliability pipeline in the category ranks near-last on human design preference. **Correctness engineering and design quality are close to orthogonal.** That is the single most important product-level lesson in this section.

**Claude Design (Anthropic) — the only shipping product with an in-loop design-system critique. [VE]** Launched 2026-04-17 on Opus 4.7; output is **HTML** (no `.fig` export, no native Figma import/export). Onboarding "automatically builds a design system by reading your codebase and design files," persisted as **`DESIGN.md`** per project. Refinement via inline comments, direct text edits, draw-on-top annotation, and **"adjustment knobs/sliders Claude generates on the fly."**

The 2026-06-17 overhaul added: design-system imports from a GitHub repo or design files, and critically — **"Claude builds with those components, checks its output against the design system, and auto-corrects before the user ever sees the result."** Plus code round-trips with Claude Code.

- URLs: https://www.anthropic.com/news/claude-design-anthropic-labs · https://venturebeat.com/technology/anthropic-ships-major-claude-design-overhaul-with-design-system-imports-code-round-trips-and-a-fix-for-its-token-burning-problem
- **[P] Community critique independently corroborates the homogeneity measurement:** outputs "converge on identical aesthetics — teal accents, blinking status dots, three-column grids, generic serifs," mitigated by brand-specific `DESIGN.md` files and a community "Anti-Slop Kit." Also heavy token burn (one designer reported 50% of a weekly Pro allowance consumed by a single design system). Honest read from the same source: "strong for non-designers and marketing collateral; risky for teams relying on design as strategic input."
- URL: https://github.com/rohitg00/awesome-claude-design

**Figma agent — the strongest live Class A case. [VE]** Real editable Figma layers; can "generate and remix designs, automate busywork, and get design feedback" on canvas; **"Connect any library available in the design file to the chat to generate results that match your team's components, styles, and variables,"** with `@`-referencing of components/variables/styles. Edits existing layers (layout, instance edits, text/image replacement, bulk content).
- **Explicit gaps, all listed "coming soon": vector editing/drawing, icon creation, component slots, prototyping/interactions.** Asset export and dataviz unsupported. Beta, credit-limited.
- Historically First Draft "uses off-the-shelf AI models, including OpenAI's GPT-4 and Amazon Titan, to select and arrange components from Figma's proprietary design systems" [P] — **component assembly from a library, not geometry synthesis.** **No model is named in any current Figma doc I reached.**
- URL: https://help.figma.com/hc/en-us/articles/37998629035799-Work-with-the-Figma-agent-in-design-files

**Figma Make — code, with a layer conversion pass.** Figma's own docs settle the artifact question: "you can copy a **snapshot** of a preview **as layers** and then paste those layers into Figma Design." Pipeline conditioning is **`Guidelines.md`** — a persistent auto-created instruction file covering coding standards (flexbox/grid over absolute positioning), design-system rules, and a self-authoring mode that "analyze[s] your npm packages and library styles." A notable caveat in Figma's own doc: **"More context isn't always better. It can confuse the LLM."** Advanced docs describe an ad-hoc **`plan.md`** planning convention. Models: Claude Sonnet 4 originally, **GPT-5.6 added 2026-07-09.**
- **UI-Bench rank 2 (27.46, 57.1%) [M]** — highest-ranked tool still shipping.

**Magic Patterns — an explicit, user-editable planning stage in a shipping product. [VE]** From the changelog, **`/Plan` mode (2026-05-06)**: *"The agent asks a few clarifying questions, then drafts a structured plan you can edit directly in the preview. When you're happy with it, click Build to hand the plan to the agent."* Improved 2026-06-09. Plus a Design System Agent (2026-06-10), `.fig` import for ingesting a design system (2026-07-22), and a visible context gauge. **No self-critique loop.** Model timeline is the most transparent public log anywhere: Claude Sonnet 4 → Opus 4.6 → 4.7 → 4.8 → **Fable 5** (2026-06-09) → Sonnet 5 → GPT-5.6 → **Claude Opus 5 (2026-07-24), "similar design capabilities to Fable 5, but at half the price."**
- **This is the closest thing to our direction-before-realization architecture shipping commercially, and it is explicitly a *human-editable* plan.**
- [P] Best independent result: imported a Nintendo-2001-style design system and the tool "expanded this into a connected 4-screen app" holding visual consistency across all screens. Negatives from the same review: an AI edit consumed "as much as if recreating the whole 4 screens" — bad iteration economics.

**Relume — library-constrained generation, the only product that removes free-form synthesis. [VE]** Three stages: **sitemap → wireframe → style guide**, exported to Figma (layered/componentized), Webflow, React/HTML, and natively to Claude Design (2026-05-06). The AI does not synthesize layout; it **selects, orders and populates components from a curated library of 1,000–1,500 hand-built, community-voted Webflow components** and writes copy. New components land on **Component Day, the first Monday of each month, chosen by community vote.** Vendor framing: "You're in control, not the AI." Bootstrapped, ~32 people, zero external investment.
- Architecturally this is the closest thing to a solver in the market: constrain the search space to known-good components and let the model do selection and ordering only.

**Subframe — a layer tree whose nodes *are* components, with no free canvas. [VE/P]** "Everything operates within the auto-layout system. Elements live inside stacks" — **no free-canvas mode at all.** Core claim is **deterministic, non-AI code generation**: "clean front-end code without the use of AI," where "the same input produces the same code every time," with AI sitting above it to generate pages/themes/variants. Hard limits: 1280px canvas maximum, one-directional sync, React/Tailwind only.

**Builder.io / Visual Copilot — the most specific published design→code pipeline, and it does layout-hierarchy *inference*. [VE]** Three stages: (1) **a purpose-built model trained from scratch on over 2 million data points** converts Figma's *flat* design structure into a **code hierarchy** — explicitly not dependent on the designer having used auto-layout correctly; (2) **Mitosis**, their open-source compiler, compiles to the target framework; (3) a fine-tuned LLM final pass adapts to framework/styling preferences. Plus Component Mapping binding output to existing code components.
- URL: https://www.builder.io/blog/figma-to-code-visual-copilot
- **The stage-1 model is the only published attempt at inferring layout hierarchy from flat geometry at scale.** No model names, no evaluation numbers, ever. **No significant 2026 release found** — notable for a company that shipped fast previously.

**Replit — the clearest planning-architecture change, plus retrieval-grounded design conditioning. [VE]** Agent 3 required an explicit plan-mode gate; **Agent 4 (2026-03-19) runs planning and building simultaneously**, executing parallel tasks in isolated environments through a shared Kanban board. Agent 3 added **live-browser self-testing** (~$0.20/session, up to 200 min autonomous) — a genuine self-review loop, functional not aesthetic. **Deliberate design/code model split: Design Mode ran on Gemini 3 because it "understands layout, color, typography, and visual hierarchy, not just code,"** while the coding agent used Claude. **Replit Design (2026-07-29)** is multi-model (Claude, GPT-5, Gemini, Kimi, GLM) and **conditioned on Mobbin's 600,000+ screen UI/UX reference library.**
- **UI-Bench rank 10 of 10 (20.95, 38.9%) [M]** — last place, despite the most elaborate agent architecture. Again: engineering ≠ design quality.

**Anima Buddy — the boldest live claim, entirely unverified. [V]** Buddy "builds directly on the canvas, using the same primitives you'd use yourself" and can **apply auto-layout, use components, apply variables and set up variants — as actual Figma objects, not images or code.** If true, the only shipping product generating a real editable tree with layout semantics. **No independent verification exists. This is the single most consequential unverified claim in this section.** Conditioning: import your Figma components, variables and tokens ("It knows *your* Figma"). Models: "Claude, GPT, and Gemini," bring-your-own-key. IBM Ventures invested 2026-02-05.

**Google Stitch (= Galileo AI).** Stitch 2.0 (March 2026): multi-screen generation up to 5 interconnected screens, infinite canvas, voice input, Gemini 3.0 Pro/Flash picker, and uniquely **outputs design-system tokens alongside UI** — reportedly adopting the same **`DESIGN.md`** convention as Claude Design. **Not editable in-tool:** "you can't select individual elements and modify them like you would in Figma." Whether the Figma paste yields structured auto-layout is **undetermined — no source tested it.**

**Canva — the incumbent that named the flat-output problem and shipped a fix. [P ×2]** Canva Create (2026-04-17) shipped **"Layered Object Intelligence,"** addressing that "AI-generated designs were previously flat, merged files," so now "outputs are layered and independently editable." Two independent (though partner-adjacent) sources converge on this. **Neither tested layer structure rigorously — no evidence about grouping, constraints, or anything auto-layout-like.** Also **Magic Layers** (Mar 2026) decomposes a flat PNG into editable layers in 8–15 s. **Canva Code 2.0** (2026-07-14) adds visual editing and HTML import from ChatGPT/Claude/Lovable/Bolt; whether "visual editing" operates on native Canva elements or a code artifact is **explicitly unresolved** in the coverage.

**Penpot — ships the tree, generates nothing, and publishes limitations instead of benchmarks. [VE]** Its MCP server "reads data, modifies elements, and **creates new structures directly on your workspace**" via the Plugins API; "design is expressed as code," so agent output "translates directly into visual elements." A four-step loop: prompt → agent reads the file for context → LLM generates → agent translates back into editable Penpot elements. **"AI" appears in none of its release notes** — the AI story is entirely MCP plumbing.
- Almost uniquely, Penpot publishes **what does not work**: output verification is essential because models "get things (confidently!) wrong"; results **lack repeatability across runs**; IP-infringement risk from training data; high token and energy cost; sensitive-data exposure.
- URL: https://penpot.app/blog/ai-workflows-intro-penpot-mcp/

**Also of note:** **Framer** Wireframer produces native Framer editable layers (Stacks ≈ auto-layout, Components, Variables, breakpoints) with **no code export**, and in 2026 opened a **bring-your-own-LLM / external-agent beta** so Claude Code, Cursor and Codex drive the Framer canvas directly. [P] Reported Wireframer failures are exactly what an unsolved layout pipeline looks like: "mobile-layout breakage (oversized headlines bleeding off-screen on small viewports), nested links that break navigation." · **Lovable** is UI-Bench rank 3 (27.14, 54.8%) [M], the best-performing pure code generator, at ~$500M ARR and reportedly in talks at $13.2B. · **Bolt** UI-Bench rank 5, Design Theater TFS 0.84 (2nd of 5); WebContainer gives it an execute-observe-iterate loop; **Skills** (2026-07-22) is its only published conditioning mechanism. · **Tempo** reportedly has "multiple AI agents collaborate on a plan, providing user flow diagrams, screen breakdowns, and an architecture outline before any component is written" [P, uncorroborated] — the most design-process-shaped pipeline described anywhere, and the thinnest-documented product in the survey.

### 8.4 Design Theater, by tool — the numbers behind §3.0

The Design Theater study covered ChatGPT, Claude, Firebase Studio, v0 and Bolt. Full breakdown:

**Thinking Fidelity Score** (does the stated rationale appear in the artifact?) mean **0.75**. By tier: structural 0.79, styling 0.81, **functional 0.66**. By tool: **Claude 0.87, Bolt 0.84, ChatGPT 0.80, v0 0.74, Firebase Studio 0.53.**

**Principle Adherence Score** mean **0.54**; **four of five tools scored ≤0.06 on functional tasks.**

**Design Homogeneity Index** 0.119–0.211 across tools, with **Claude and v0 the most similar pair.**

Conclusion in the authors' words: rationales describe tailored, audience-specific choices while artifacts converge on familiar defaults — "generative UI risks making repeated conventions appear unique."

### 8.5 Cross-cutting observations

1. **"Exports to Figma" is the most abused claim in the category.** Test every one against Motiff's two-path standard (§8.2).
2. **Design-system conditioning is where the competition actually is**, in four flavours: token/component ingestion (Magic Patterns, Anima, Figma agent, Figma Make's `Guidelines.md`, Claude Design's `DESIGN.md`), codebase-derived context (Builder.io, Onlook, Polymet), **retrieval-grounded reference** (Replit Design on Mobbin's 600k screens; AI Prototyper's 32-primitive RAG library), and **hard library constraint** (Relume, Subframe).
3. **Almost nobody ships an in-loop critique pass — and the research has already built the missing pieces.** Product exceptions: Claude Design's design-system check-and-auto-correct (the only *aesthetic/system* critique shipping), Replit Agent 3's live-browser self-testing (functional), Bolt's WebContainer loop (functional), v0's autofixers (correctness). Meanwhile the 2026 research has UI2Code^N's RVPO visual loop, a 4B UI-principle-violation critic at 84% micro-F1 offered explicitly as a reward signal, and persona-panel judging at r = 0.922 (§2.5a). **The gap between published research capability and shipped product capability is unusually wide here.**
4. **Nobody publishes real evaluation, and the numbers that exist point the other way from marketing.** Every vendor time-saving figure in this section (50–80%, 10×–100×, "98% less errors", "91% reduction in errors") is unmethodologized. The measured counterweights for AI-assisted development generally: realistic pipeline gains **10–15%**; experienced developers measured **19% slower**; AI-generated code shows **1.7× more issues and 8× more duplicated blocks**; CSS bloat **20–40%**. [M via third party]
5. **The strategic consensus of 2026 is "your agent, our canvas."** Between February and July 2026, MCP or agent-skill integrations shipped from Penpot, Figma, Anima, Relume, Subframe, Magic Patterns, Locofy, Canva, Framer and Miro. **Penpot is the purest version: no prompt-to-design at all, only the substrate.** That is a genuine product fork requiring a decision, not a detail.
6. **Models are being specialized by role, and design is being separated from code.** Replit ran Gemini 3 for Design Mode and Claude for coding, explicitly because Gemini "understands layout, color, typography, and visual hierarchy, not just code." Onlook splits a reasoning model from dedicated **fast-apply** models (Morph, Relace). v0 splits a frontier base model from an RFT-trained autofixer at 8,130 chars/sec. Motiff routed per step between Claude Sonnet 4.5 and Gemini 3 Pro. **This is the strongest practitioner signal for a multi-model, role-specialized pipeline.**
7. **Practitioner survey baseline** — *AI in Design Report 2026* (Designer Fund + Foundation Capital, with Anthropic; surveyed Q1 2026, published 2026-08-05): 91% of designers use AI weekly (54% in 2025), average **7 tools per designer** (was 3). The paradox worth internalizing: **80% say reliable high-quality output is what makes a tool stick; 62% cite inconsistent output as their biggest challenge.** [P — sample size rendered as "0" on the page, which weakens it.] Notably the report **does not mention Motiff, Uizard, Penpot, Canva, Polymet or Banani at all** — the practitioner mainstream moved to code agents.

---

## 9. What I could not find out — honest gap list

### 9.1 Gaps in the field — nobody has published this

1. ~~An ablation isolating "plan the direction first."~~ **Corrected during research — this exists.** MM-WebAgent (+0.24, +57% relative), DesignAsCode's Semantic Planner (Layout 63.67 → 52.78), LaTCoder (TreeBLEU +66.67%) and PrototypeFlow (−4.7 FID) all ablate a planning stage. **What remains genuinely missing is narrower: an ablation of a *design-thesis / IA / hierarchy-principles* plan as distinct from a *layout-structure* plan.** Every ablation above plans **structure** (section hierarchy, element specs, blocks). None plans *direction* in the sense of art direction or information architecture rationale. Our claim about structure is now well-supported; our claim about direction is not.
2. **Any benchmark for prompt→editable-design-document.** ReDesign is image→structure; UI-Bench is prompt→rendered-site. The intersection is empty.
3. **Any benchmark for cross-screen coherence of a design system.** ComUIBench does it for code components; FlowEval does navigation traces against a reference. Neither asks whether N screens share one design language. Our central "one contract per direction" claim **cannot be validated against anything public.**
4. **Any measurement of design-tree editability in the sense a designer means it** — layer-name semantic quality, grouping-depth appropriateness, auto-layout correctness (would a resize behave?), component-instance dedup rate, token coverage. Explicitly out of scope even in ReDesign. Every number that exists is an edit-replay or code-side proxy.
5. **Any measured accuracy for auto-layout inference** — not Figma's "Suggest auto layout," not any plugin. And no paper derives auto-layout constraints from *intended semantics* rather than carrying them from retrieved primitives. Given CANVAS names auto-layout propagation as a top-three model failure and Figma names auto layout as the only channel for structural intent, this is the most conspicuous hole in the field.
6. ~~LLM + layout solver hybrids.~~ **Corrected during research — partially exists.** LACE (ICLR 2024, 2D, inference-time constrained optimization, ~5× alignment), LayoutVLM (CVPR 2025, 3D, solver removal collapses in-boundary 94.9 → 14.1), CLG-LO (2021, 2D latent-space constrained optimization), and the 2026 verifier-DSL work all count. **What is still genuinely absent: an LLM + Cassowary / integer-programming hybrid for a 2D UI design tree** — "LLM emits Cassowary constraints, Cassowary realizes them." My initial arXiv query for layout constraint solvers returned nothing newer than **arXiv:1401.1752 / 1401.1031, both 2014-01-06**, because the modern work lives under "layout generation" and "constrained optimization" vocabulary rather than "constraint solver." A design tool that already owns a constraint-capable layout engine is unusually well placed here, and on LACE's and LayoutVLM's numbers this looks unexploited rather than disproven.

6a. **An ablation of grammar-constrained decoding vs prompted JSON for a design tree specifically.** GameUIAgent measured *prompted* JSON validity by model (DeepSeek V3 98.0%, Gemini 88%, GPT-4o-mini 56%) but never applied a grammar. JSONSchemaBench's +3pp is on reasoning benchmarks, not layout. **The reconciliation I offer in §2.8 is an inference across two literatures, not a measured result in our domain.**

6b. **Token-constrained decoding for design tokens.** Restricting the decoder's colour / spacing / type vocabulary to a token set appears **entirely unmeasured.** An arXiv abstract search for "design tokens" returned one result (Brickify, arXiv:2502.21219) and it is a direct-manipulation interaction paradigm, not constrained generation.

6c. **An isolated ablation of *component-library* retrieval** (as opposed to *exemplar-layout* retrieval). AI Prototyper — the closest system to ours — has strong numbers but only against novices working manually, with no decomposition-off or RAG-off condition. Portal UX Agent says it ran a free-form baseline and publishes no numbers for it. So "retrieval from *your* design system improves quality" is architecture-plausible, **not measured.** The strong retrieval evidence (RALF, LayoutPrompter) is for exemplar layouts, which is a different thing.

6d. **Design2Code's self-revision-prompting ablation** (Chenglei Si, Yanzhe Zhang, Ryan Li, Zhengyuan Yang, Ruibo Liu, Diyi Yang; NAACL 2025, arXiv:2403.03163) is the best-known single test of "show the model its own render and ask it to revise," and **its numbers could not be retrieved** — HTML 404, ar5iv conversion error, figures only inside images. A real hole in the §2.4 evidence.
7. **Style/reference conditioning for distinctiveness in UI, measured.** One secondhand MDPI result (brand references prevent defaulting to generic) is the entire evidence base. The rest of the diversity literature is text/ideation.
8. **Negative prompting for UI/design, measured.** Nothing — and the homogenization-attractor result actively predicts it will be partially defeated.
9. **DPP / diverse beam search applied to UI or design trees.** Nothing. Determinantal beam search is 2021 and text-only.
10. **Whether designers rate style-conditioned output as *better* or merely *different*.** TASTE and DesignSense supply the instrument; nobody has run the experiment.
11. **Reconciliation of the quality/diversity tension.** Preference post-training raises design quality (Apple) and is precisely where diversity collapses (Karouzos et al.); design-system grounding raises consistency and explicitly narrows the distribution (Silva et al.). Nobody has studied both at once for design. **This is the most interesting open research question in the area for a tool like ours.**
12. **Depth-indexed structured-output degradation.** ExtractBench measures flat *breadth* (0% at 369 fields); the quantum-circuit analogue measures *length*. **Nothing measures quality or validity as a function of depth or node count in a nested design tree.**

12a. **Best-of-N literature for UI/design.** DesignSense (+3.6%) and LayoutPrompter's ranker (mIoU +0.062) are the only reranking numbers for 2D layout. An arXiv abstract search for "best-of-n" plus interface/layout/design returned 462 papers, essentially all maths/code/speech/video. **Diversity-then-pick in particular is unmeasured for design.**

12b. **"Let Me Speak Freely" has not been re-run on 2026 models**, and it is the pre-2026 result I would most want refreshed: it was measured on GPT-3.5 / Claude-3-Haiku / LLaMA-3-8B, and Gemini-1.5-Flash already showed only −0.1pp, hinting the penalty is model-generation-dependent. By contrast the VLM-judgement weakness *has* been re-measured on 2026 models (FlowEval with Claude Opus 4.5 at ρ=0.71; GameUIAgent cross-VLM ICC 0.021) and it persists.
13. **Whether a well-scaffolded frontier model matches a fine-tuned small model.** Every small-model-wins result (Apple, UI2Code^N, UI-UG, IBM) compares against *unscaffolded* frontier models. Given schema was worth −3.1 points and a skill file was worth +74 pp, this comparison is not idle.
14. **Any quantitative audit of "AI slop" aesthetics.** Nobody has measured palette, typeface or hero-layout distributions across generator output. The purple-gradient / shadcn-sameness claim is **100% practitioner assertion.** The most-cited number (">50% of Show HN launches carry identical fingerprints") is secondhand via Superdesign citing a "Developers Digest teardown" and **I could not locate the primary source — do not use it.**
15. **Any independent structural audit of any vendor "editable layers" claim.** Zero, for any tool.
16. **Measured audits of spacing-scale irregularity, off-grid values, responsive breakage, or icon-family inconsistency.** Practitioner checklists list them all; nobody counts them.
17. **Hallucinated *content* in generated UIs.** Unmeasured. TASTE carries hallucination flags for graphic design; MeasuringU measured hallucination in AI *critique* (27%); nothing measures fabricated copy or data in generated interfaces.
18. **Fixes for four loudly-reported failures:** responsive breakage across viewports, fabricated content, multi-screen flow incoherence (measurement now exists, no fix), auto-layout breakage propagating through a hierarchy.

### 9.2 Gaps in my own research — retrievable, I just could not get them

19. **Exact per-strategy details of the CHI '26 design-system compliance study** (Cha, Jo, Shin, Seo, SeoulTech). I have registry-based **95.08%** and context-based **84%** (5.5 min, fastest) and the ordering; I do **not** have the instruction-based figure, the model roster, sample size, which design system, or how compliance was operationalized. ACM DL 403s and there is no preprint. **This is the citation I would most want firmed up — it is the measured backbone of §1b.**
20. **UI2Code^N's per-benchmark numbers.** PDF exceeded fetch limits; abstract omits tables.
21. **Current verified standings for Design Arena and Text/WebDev Arena.** Design Arena's leaderboard is JS-rendered and its API returns 405, so §7 numbers come from a third-party mirror. `arena.ai/leaderboard/webdev` returns "Leaderboard Not Found."
22. **Whether UI-Bench has been re-run since Sep 2025.** No update date on the page. If not, the only expert-judged prompt→design benchmark covers **no 2026 tool or model.**
23. **Per-heuristic violation counts** in *Looks Good, But Is It Usable?*; full statistics for *Co-Constructed or Constrained?* and *Decoupling of Usefulness and Novelty*; the MDPI RAG brand-consistency numbers; the CHI 2026 semantic-accessibility PDF (C2PA-wrapped, unparseable). All ACM/MDPI 403s or parse failures.
24. **Bridging Gulfs' artifact-quality numbers** (I have the five perceived-experience dimensions; there is no artifact-quality measure to get).
25. **AlignUI's effect sizes** (arXiv:2601.17614) — 720 preferences from 50 users, 72-user evaluation, no numbers in the abstract.
26. **A11y LLM Eval's model roster and repo** — reported inconsistently across the page and search snippets; the referenced GitHub repo 404s. The pass-rate deltas (12/60/86%) were consistent across readings.
27. **Whether Design Arena or UI-Bench are actually gamed.** No published audit either way. I can identify structural gameability (public 30-prompt set, low vote floors) but have no evidence of manipulation.

### 9.3 Methodological limits of this document

- **The session's web-search budget (200 calls) was exhausted early.** The bulk of this research is arXiv-API queries and direct page fetches. Non-academic 2026 sources are therefore under-sampled relative to papers, and the paper sweep itself is not exhaustive — arXiv rate-limited several queries.
- **Several load-bearing figures come from small studies:** GameUIAgent (50 cases, one VLM judge, cross-VLM ICC 0.021), Apple (6 judges, research-team members), AI Prototyper (N=11, self-evaluated, time-boxed manual baseline), Bridging Gulfs (N=14), DesignPref (20 designers, α=0.25 by construction).
- **Anything VLM-judged should be read as directional only**, per §2.5. The large deltas (schema −3.1, registry 95.08%, decomposition +40 pp) probably survive; the small ones (few-shot −0.1) certainly do not.
- **Three arguments rest on pre-2026 work that may be superseded:** UISGPT (2024) is the only formal design-smell taxonomy including iconography; UIClip (UIST 2024) is the only learned design-quality scorer with published human agreement; EGFE (ICSE 2024) and determinantal beam search (2021) are the newest work in their niches. DesignRepair's 89.3% recall was measured on v0-era output and should not be assumed to hold on 2026 generators.
- **Numeric-extraction reliability.** Figures here were obtained by fetching paper HTML and having a summarizing model read the tables. Where a value appeared consistently across two independent fetches (LayoutPrompter's 0.429/3.233; SheetDesigner's ablation; GameUIAgent's Table II) confidence is good. **Single-fetch tables — particularly MM-WebAgent's ablation column and DesignAsCode's Table 3 — should be spot-checked against the PDFs before anything is built on them**, since those two carry a lot of weight in §1a.
- **Almost no substantive practitioner reporting exists.** Figma Make's launch post and Builder.io's Visual Copilot posts are marketing with zero numbers, and Builder.io discusses no failure modes at all. Vercel's two engineering posts are the only vendor writing with figures, and those figures are compile/lint error-free rates rather than design quality — while DesignRepair independently measured v0's output at 9.8 design violations per project. **Nobody generating native design trees commercially has published a quality methodology.**
- **Two 2026 papers most bullish on visual feedback (VFLM arXiv:2603.22187, GVR-Coder arXiv:2607.28073) yielded no extractable numbers** — broken HTML builds and oversized PDFs. Their claims are recorded as claims.
- Where a figure came from a search snippet rather than a page I fetched and read myself, I have said so inline.

