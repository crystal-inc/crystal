# Can an AI model judge visual interface design well enough to select between candidates?

**Research date:** 2026-08-08
**Question:** our generator will produce several design candidates per prompt. Can a model decide which one the user sees?
**Prior under test:** `R-JUDGE-LIMIT` — "on a multi-dimensional designer-annotated graphic-design set, off-the-shelf multimodal judges and dedicated scorers fail to reach majority agreement with the designer panel, while a small head trained directly on designer annotations substantially narrows the gap."

**Currency.** The assistant's training data ends around May 2026; everything below was retrieved on 2026-08-08. The core design-specific evidence is dated **Sept 2025 – Aug 2026**, i.e. largely *after* the cutoff. Where the newest evidence on a sub-question predates 2026, that is flagged inline. Sub-questions where the newest evidence is 2013–2015 are flagged loudly, because there are several.

**Claim labels:** **(a)** measured result · **(b)** practitioner report · **(c)** vendor claim.

---

## 0. Answer first

**`R-JUDGE-LIMIT` still holds. It has gone from one benchmark's finding to a broadly replicated result, and the 2026 evidence is both stronger and more specific about the failure than the evidence that produced it.**

It was not an artifact of 2025-era models or of one weak benchmark. Eight independent 2026 measurements across UI, web, graphic layout, slides, posters and fine art land in the same place. The headline numbers:

| Study | Date | Task | Best model | Human baseline |
|---|---|---|---|---|
| Visual Aesthetic Benchmark | May 2026 | pick best + worst from matched candidate sets | **26.5%** (best of 20 MLLMs + 6 reward models) | **68.9%** experts |
| AeSlides | Apr 2026 | slide layout quality vs annotators | **GPT-5.2: QWK 0.19, ρ 0.22** | ICC ≈ 0.70 |
| DesignPref | Nov 2025 | which UI design is better | **GPT-4: 57.70%** | **62.4%** designer-designer |
| DesignSense | Feb 2026 | 4-class layout preference | "**fail catastrophically**" | — |
| WiserUI-Bench | Jun 2026 | which A/B variant won | **GPT-5.1: 37.04% order-consistent** (25% chance) | — |
| WebDevJudge | Oct 2025 / Mar 2026 | pairwise web-app quality | **66.06–70.34%** | **84.56–84.82%**, IAA 89.7% |
| AesEval-Bench | Mar 2026 | is this design aesthetically OK (binary) | **GPT-5: 72.5%** (50% chance); flaw localization **IoU 0.199** | — |
| PosterReward | Feb 2026 (CVPR) | poster preference | general-MLLM baseline **40–53%** | — |
| TASTE | May 2026 | designer-panel majority, 9 criteria | **0.499–0.543** (50% chance) | **0.741** single-rater ceiling |

**The three things the new evidence adds, which change how the decision should be made:**

**1. The failure is specifically about *close* candidates.** MLLM-as-a-UI-Judge (Oct 2025) is the cleanest measurement: **90–93% pairwise accuracy when two UIs differ a lot, ~50% — chance — on close comparisons.** The 2026 psychophysics result says the same thing in perceptual terms: "human-VLM agreement is increased with perceptual separability… VLMs are more reliable when stimulus differences are clearly expressed." Judges can tell broken from fine. They cannot tell good from better. **Selecting among several candidates from one generator on one prompt is, by construction, the close-candidate regime — the one measured at chance.**

**2. The target is only weakly inter-subjective, so there may be no correct answer to select.** 20 professional designers agree on which UI is better at **Krippendorff's α = 0.248** (62.4% pairwise). Pooling their preferences produces a model that beats no individual designer (57.45% pooled vs 60.16% personalized on 1/20th the data). A ranking cannot be more reliable than the quantity it ranks toward.

**3. Aesthetic alignment actively destroys the ability to recognize deliberate distinctiveness.** This answers our specific worry with numbers. Asked to pick the image matching an explicitly *unconventional* aesthetic instruction, the aesthetically-aligned reward model **HPSv3 scores 38.1% — chance — while unaligned BLIP-L scores 96.5%** (F1 0.541 vs 0.972). Munch's *The Scream* scores HPSv3 = 5.23; generic AI "high-aesthetic" output scores 10–15.

**And the natural fallback is closed off.** "Then train our own judge on user picks" fails at the source: ranking feedback on UI designs was measured at **49.2% agreement — chance** — and training a UI generator on rankings made it **worse than its own untrained baseline** (Elo ~900 vs ~950).

**Recommendation on the fork: automated selection must not be in the product path as a quality ordering.** Deterministic gates plus human choice. A model may *filter* (drop candidates failing near-objective checks) and we may *arrange* candidates by computed diversity, but nothing may claim "this one is best" and nothing may silently hide a candidate on aesthetic grounds. Detail in §8, falsification conditions in §8.3.

**One correction to how the prior is stated:** TASTE tested **no closed frontier judge** — six open-weight VLMs and three T2I scorers only. TASTE alone never licensed a claim about frontier models. That claim is licensed now, by DesignPref, DesignSense, AeSlides, VAB and WebDevJudge, which did test them. The prior was right for a reason it had not yet measured.

---

## 1. Direct evidence: models judging visual design

### 1.1 The anchor behind `R-JUDGE-LIMIT`, verified

**TASTE: A Designer-Annotated Multi-Dimensional Preference Dataset for AI-Generated Graphic Design** — Haonan Zhu, Elad Hirsch, Alexandria Minetti, Allison Nulty, Purvanshi Mehta. arXiv:2605.20731, v1 **2026-05-20**, v2 2026-06-02. https://arxiv.org/abs/2605.20731 — **(a)**

Stimuli: rendered graphic-design images (logos, posters, flyers, social graphics, print) from FLUX.2 max, GPT Image 1.5, Nano Banana 2, Seedream 5.0 Lite. Protocol: 6 pairwise comparisons per prompt → 4-way ranking via Bradley-Terry.

Scale: **10 professional designers** in two disjoint cohorts of 5; 9 criteria; 80 prompts/criterion; 1,600 ratings/criterion; **9,600 ratings; ~38,400 pairwise comparisons.**

Designer-designer agreement — the ceiling that matters:

| Criterion | Median Kendall τ | Mean pairwise τ | Mean p_max |
|---|---|---|---|
| Descriptions Typography | +0.200 | +0.224 | 0.767 |
| Spatial Accuracy | +0.200 | +0.182 | 0.750 |
| Descriptions Preference | +0.133 | +0.163 | 0.745 |
| UI+Ad Preference | +0.133 | +0.159 | 0.744 |
| Mood and Tone | +0.133 | +0.147 | 0.737 |
| Color Accuracy | +0.133 | +0.144 | 0.741 |
| Visual Hierarchy | +0.133 | +0.128 | 0.734 |
| Aesthetics Typography | +0.133 | +0.119 | 0.733 |
| Color Harmony | +0.067 | +0.103 | 0.723 |

**Single-rater leave-one-out ceiling: 0.741** (range 0.723–0.767).

Judge agreement with the 5-designer majority (chance = 0.50):

| System | Macro agreement |
|---|---|
| HPSv2.1 (T2I scorer) | 0.543 |
| Qwen3-VL-8B-Instruct | 0.539 |
| Qwen3-VL-32B-Instruct | 0.536 |
| Qwen3-VL-4B-Instruct | 0.530 |
| Gemma-3-27B-it | 0.528 |
| InternVL3.5-14B | 0.525 |
| PickScore-v1 | 0.522 |
| Kimi-VL-A3B-Instruct | 0.509 |
| LAION-Aesthetic-V2 | 0.499 |
| **Trained MLP head on TASTE** | **0.611** (5-0 unanimous 0.653; 4-1 0.600; 3-2 0.602) |

Worst cell: LAION-Aesthetic-V2 on descriptions-typography, **0.411 — below chance.** Best: HPSv2.1 on mood/tone, 0.590.

Position bias: **rate correlates with conditional accuracy at Spearman ρ = +0.94 (p = 0.005)** — conservative models default to slot A more. Prompt-paraphrase sensitivity across 8 paraphrases/criterion: accuracy SD **0.054–0.065**.

**Limitations, stated because they matter for how far the prior reaches:** no closed frontier judge tested, and the paper does not justify the omission; 5 raters/prompt; disjoint 80-prompt batches prevent within-rater cross-criterion comparison; single-platform recruitment; accessibility, brand consistency and audience-appropriateness absent from the criteria.

### 1.2 The decisive UI-specific result

**DesignPref: Capturing Personal Preferences in Visual Design Generation** — Yi-Hao Peng, Jeffrey P. Bigham (CMU), Jason Wu (Apple). arXiv:2511.20513, **2025-11-25**. https://arxiv.org/html/2511.20513v1 — **(a)**

**12,000 pairwise UI design comparisons, 20 professional designers** (min. 1 year industry experience), 4-point scale.

| Metric | Binary | Four-way |
|---|---|---|
| Krippendorff's α | **0.248** | 0.104 |
| Mean pairwise agreement | **62.4%** | 38.6% |

| Judge | Binary accuracy |
|---|---|
| GPT-4 | 57.70% |
| Qwen3-VL-235B-Thinking | 55.36% |
| Qwen3-VL-30B-Thinking | 54.82% |
| Gemini-2.5-Pro | 53.65% |
| CLIP B/32 | 46.68% (below chance) |
| **Personalized UIClip, 360 examples/designer** | **60.16%** |
| Pooled model, ~7,200 aggregated examples | 57.45% |

Two load-bearing findings. **The human ceiling here is 62.4%, not ~90%** — frontier judges at 53–58% sit in a regime where the target itself is barely above coin-flip. And **personalization beat aggregation at 1/20th the data.** Designer disagreement traced to genuinely divergent positions: information density, light vs dark themes, decorative imagery vs utility focus, task-first vs feature-first structure. These are not noise to average away; pooling them produces a model of nobody.

Note also: the two *Thinking* judges did not beat non-thinking GPT-4. Reasoning did not help.

### 1.3 The largest measured gap: comparative aesthetic judgment

**Visual Aesthetic Benchmark: Can Frontier Models Judge Beauty?** — Yichen Feng, Yuetai Li, Chunjiang Liu, Yuanyuan Chen, Fengqing Jiang, Yue Huang, Hang Hua, Zhengqing Yuan, Kaiyuan Zheng, Luyao Niu, Bhaskar Ramasubramanian, Basel Alomair, Xiangliang Zhang, Misha Sra, Zichen Chen, Radha Poovendran, Zhangchen Xu. arXiv:2605.12684, **2026-05-12**. https://arxiv.org/abs/2605.12684 — **(a)**

**400 tasks, 1,195 images** (fine art, photography, illustration), **10 expert judges per task.** Design: comparative selection over **subject-matter-matched candidate sets** — deliberately instead of scalar scoring, because the authors found direct ranking gave "substantially higher inter-annotator agreement on best/worst labels" than score-derived rankings.

- **Best of 20 frontier MLLMs + 6 dedicated visual-quality reward models: 26.5%** (identify both best and worst across three random permutations).
- **Human experts: 68.9%.**
- Fine-tuning a 35B model on **2,000 expert examples** ≈ a 397B open-weight model's performance.
- Verdict: "a clear and measurable gap between current multimodal models and expert aesthetic judgment."

Two things to take from this beyond the gap. The **matched-candidate-set design is exactly our situation** — several plausible options for the same brief — and it is where the gap is widest. And the authors independently discovered §3.1's lesson: they abandoned scalar scoring because the *instrument* was the problem before the judge was.

### 1.4 Layout specifically: slides and graphic layout

**AeSlides: Incentivizing Aesthetic Layout in LLM-Based Slide Generation via Verifiable Rewards** — Yiming Pan, Chengwei Hu, Xuancheng Huang, Can Huang, Mingming Zhao, Yuean Bi, Xiaohan Zhang, Aohan Zeng, Linmei Hu (Beijing Institute of Technology / Zhipu AI). arXiv:2604.22840, **2026-04-21**. https://arxiv.org/html/2604.22840v1 — **(a)**

Judge: **GPT-5.2.** Annotators: people with prior slide-design experience.

- **Quadratic Weighted Kappa ≈ 0.19; Spearman ≈ 0.22.**
- **Human-human baseline: ~70% of score differences within 1 point; ICC(3,1) ≈ 0.70** — so humans *are* reliable here and the judge is not.
- Two named pathologies: **regression to the mean** ("GPT-5.2 assigns conservative scores to a wide range of slides," so scores lack discriminative power as a metric and lack intra-group variance as an RL reward), and **self-preference** ("assigns overly high scores to its own generations despite clear defects such as distorted aspect ratios and element collisions").
- "Human evaluators consistently identified aesthetic problems that GPT-5.2 failed to perceive."
- ⚠ n slides / n annotators not stated in the retrieved text.

**This is the single most decision-relevant paper for anyone considering a frontier VLM as a layout-quality reward signal**, because it is a 2026 frontier model, on layout, with a human reliability baseline, and it fails on both axes we would depend on (discrimination and freedom from self-preference).

**DesignSense: A Human Preference Dataset and Reward Modeling Framework for Graphic Layout Generation** — Gopal, Jain, Mathur, Nikitha SR, Patnaik, Yarram, Hemani, Krishnamurthy, Sarkar (Adobe). arXiv:2602.23438, **2026-02-26**. https://arxiv.org/abs/2602.23438 — **(a)**

**DesignSense-10k: 10,235 human-annotated layout preference pairs**, 4-class (left / right / both good / both bad) explicitly to capture ambiguity. Verbatim:

> "Existing preference datasets and reward models trained on text-to-image generation **do not generalize to layout evaluation**, where the spatial arrangement of identical elements determines quality."

> "Frontier VLMs remain unreliable overall and **fail catastrophically on the full four-class task**."

Their specialist: **+54.6% Macro F1** over the strongest proprietary baseline. Downstream: RL with the judge → **~+3% generator win rate**; **inference-time scaling (generate multiple candidates, select best) → +3.6%.**

**That +3.6% is the honest ceiling for automated candidate selection today** — a purpose-built, in-domain, human-annotated reward model used exactly the way we want to use one.

### 1.5 Graphic design: can a model even spot an injected defect?

**Can Vision–Language Models Assess Graphic Design Aesthetics? A Benchmark, Evaluation, and Dataset Perspective (AesEval-Bench)** — Arctanx An, Shizhao Sun, Danqing Huang, Mingxi Cheng, Yan Gao, Ji Li, Yu Qiao, Jiang Bian (Peking University / Microsoft Research Asia). arXiv:2603.01083, **2026-03-01**. https://arxiv.org/html/2603.01083 — **(a)**

1,500 Crello professional designs, each given 1–3 **controlled perturbations** (element repositioning, font swaps, colour changes) → ~4,500 QA pairs, labels by human majority. 12 indicators across Layout / Color / Font / Graphics.

Task 1 — binary "is this aesthetically pleasing?" (chance 0.50):

| Model | Accuracy |
|---|---|
| **GPT-5** | **0.7252** |
| GPT-o3 | 0.7105 |
| GPT-4o | 0.7031 |
| Qwen-VL-72B | 0.6724 |
| GPT-o1 | 0.6705 |
| Gemini-2.5-Pro | 0.6368 |

Task 2 — pick the flawed region from 4 (chance 0.25): GPT-5 0.6989, GPT-4o 0.6745.
Task 3 — **localize the flaw (bbox IoU): GPT-5 0.1993, GPT-4o 0.1712, GPT-o3 0.1418 — all below 0.20.**

**Reasoning models give "no clear advantage"** — o1/o3 do not beat GPT-4o/GPT-5. Fine-tuning Qwen-VL-7B: +5.97% judgment, **+17.17% IoU**.

Read plainly: the best 2026 model detects a **deliberately injected** aesthetic defect ~72% of the time against a 50% floor, and can barely point at it. If it cannot reliably find a defect someone *put there on purpose*, it cannot adjudicate between two designs neither of which has one.

**PosterReward: Unlocking Accurate Evaluation for High-Quality Graphic Design Generation** — Jianyu Lai, Sixiang Chen, Jialin Gao, Hengyu Shi, Zhongying Liu, Fuxiang Zhai, Junfeng Luo, Xiaoming Wei, Lujia Wang, Lei Zhu. **CVPR 2026**, arXiv:2603.29855, **2026-02-23**. https://arxiv.org/abs/2603.29855 — **(a)** 70k poster preference pairs. Reports lifting accuracy **from a 40–53% baseline to 86%** with a cascaded reward model. **A 40–53% general-MLLM baseline on binary poster preference is chance-to-marginal** — the sharpest single indictment of general MLLMs as design-quality judges I found.

**SVGEval** — Yiming Wang, Ye Chen, Hanqi Chen, Bingbing Ni. **ECCV 2026**, arXiv:2608.01977, **2026-08-03**. https://arxiv.org/abs/2608.01977 — **(a)** "Models perform relatively well on semantic alignment and aesthetics, yet **struggle on geometry- and layout-related judgments.**" No coefficients in the abstract. Notable only as the newest source in this document (5 days old) saying the same thing about layout.

### 1.6 Design-adjacent, with a proper human ceiling

**WebDevJudge: Evaluating (M)LLMs as Critiques for Web Development Quality** — Chunyang Li, Yilun Zheng, Xinting Huang, Tianqing Fang, Jiahao Xu, Lihui Chen, Yangqiu Song, Han Hu (Tencent AI Lab / HKUST / NTU). arXiv:2510.18560, v1 **2025-10-21**, v2 **2026-03-02**, **ICLR 2026 Oral**. https://arxiv.org/abs/2510.18560 — **(a)**

**654 instances** (filtered from 1,713 candidates out of 10,501), **1,308 web implementations**, 269 A-wins / 276 B-wins / 109 ties.

| Measure | Value |
|---|---|
| Expert inter-annotator agreement | **89.7%** (94.0% excl. ties) |
| Human pairwise ceiling | **84.56–84.82%** |
| Best judge, pairwise | **66.06%** (v1, Claude-4-Sonnet) → **70.34%** (v2, GPT-4.1); Claude-4-Sonnet 70.18% |
| Gap | **~14–19 pp** |

⚠ The best-judge figure differs between paper versions (66.06% in v1, 70.34% in v2). I retrieved both; I could not determine whether v2 added models, changed the protocol, or corrected an error. Treat the gap as **14–19 pp**, not a point estimate.

Note the contrast with DesignPref: here experts agree at 89.7% and the ceiling is ~85%, because the task has functional ground truth. **The judge is still 14–19 pp short even when the ground truth is solid.**

Authors' conclusion: a "significant gap between LLM judges and human experts" from "fundamental model limitations, including failures in recognizing functional equivalence, verifying task feasibility, and mitigating bias." They present the work as a challenge to the LLM-as-judge paradigm, not a validation of it. Also measured: **positional bias persists despite explicit debiasing instructions**; agentic/interactive judging made things *worse* (intention rubrics 39.45%, static 51.07%, dynamic 55.66%, combined 60.55% vs 66.06% vanilla) from "error accumulation across planning and execution."

**Screenshot vs source — contradicts the obvious design:**

| Judge | Image only | Code only | Both |
|---|---|---|---|
| Claude-4-Sonnet | 57.34% | 64.83% | **66.06%** |
| GPT-4o | 59.48% | 63.46% | **64.37%** |
| Gemini-2.5-Pro | 59.17% | 60.55% | **62.23%** |
| Qwen-2.5-VL-72B | 57.19% | 62.39% | **63.61%** |

**Showing the judge only a rendered screenshot costs 3–9 pp versus only the code.** Our instinct would be "render it and show the judge a picture"; that is measurably the weakest input.

### 1.7 "Pick the better UI" with behavioural ground truth

**Do MLLMs Capture How Interfaces Guide User Behavior? (WiserUI-Bench)** — Jaehyun Jeon, Min Soo Kim, Jang Han Yoon, Sumin Shim, Yejin Choi, Hanbin Kim, Dae Hyun Kim, Youngjae Yu (Yonsei / SNU). arXiv:2505.05026, v5 **2026-06-04**. https://arxiv.org/html/2505.05026v5 · dataset https://huggingface.co/datasets/jeochris/WiserUI-Bench — **(a)**

**300 real UI pairs** from industry A/B tests (VWO, GoodUI, ABTest.design) with empirically validated winners; 684 expert interpretations; 11 page types, 13 domains. Two metrics: Average Accuracy (AA) and **Consistent Accuracy (CA)** — correct *and* same answer under both orders; random baseline 25%.

| Model | AA | CA |
|---|---|---|
| GPT-5.1 | 60.19% / 58.50%* | **37.04% / 33.33%*** |
| GPT-4o | 60.11% | 30.11% |
| InternVL-2.5-38B | 59.95% | 37.04% |
| Qwen2.5-VL-32B | 58.84% | 34.26% |
| Claude 4.5 Sonnet | 58.33% / 56.83%* | 29.17% / 32.33%* |
| Claude 3.5 Sonnet | 57.87% | 28.24% |
| o1 | 56.46% | **11.56%** |
| Qwen3-VL-8B | 55.09% | 21.30% |
| Qwen3-VL-30B | 54.08% | 17.69% |
| LLaVA-NeXT-7B | 46.60% | 8.16% |

*Two readings of the v5 tables gave slightly different figures for GPT-5.1 and Claude 4.5 Sonnet; both are shown. The pattern is identical either way.

**Read the columns together.** GPT-5.1 looks skilled at ~60% AA. Its order-consistent-and-correct rate is 33–37% against a 25% baseline. **Roughly half of the apparent skill is a position artifact.** o1 at 11.56% CA is *below* the random consistency baseline — it is answering by position. Models favoured the second image.

Also measured: **"Container and Layout Structure modifications show the most challenging category, with sharply reduced CA across most models"** — layout is specifically the weak spot. Selection skill and interpretation skill are dissociable. Multi-agent debate improved CA materially (GPT-4o 30.11% → 39.00%; Claude 24.22% → 30.00%), excessive rounds regressed. No human baseline reported.

### 1.8 Where model judgment of UIs *does* correlate — and the coarse/fine split

**MLLM as a UI Judge: Benchmarking Multimodal LLMs for Predicting Human Perception of User Interfaces** — Reuben A. Luera, Ryan Rossi, Franck Dernoncourt, Samyadeep Basu, Sungchul Kim, Subhojyoti Mukherjee, Puneet Mathur, Ruiyi Zhang, Jihyung Kil, Nedim Lipka, Seunghyun Yoon, Jiuxiang Gu, Zichao Wang, Cindy Xiong Bearfield, Branislav Kveton (Adobe Research et al.). arXiv:2510.08783, **2025-10-09**. https://arxiv.org/abs/2510.08783 — **(a)**

**30 UI screenshots** (24 professional, from reallygoodemails.com), 3 domains; **500 MTurk raters**, **9,296 usable responses** (filtered from ~15,000); 9 factors on a 7-point scale. Models: GPT-4o, Claude 3.5 Sonnet, Llama-3.2-11B-Vision-Instruct.

Per-factor Pearson r against human mean ratings:

| Factor | Claude 3.5 Sonnet | GPT-4o | Llama-3.2-11B |
|---|---|---|---|
| Interesting | **0.85** | 0.63 | 0.61 |
| Aesthetic Pleasure | **0.62** | 0.21 | 0.51 |
| Memorable | 0.59 | 0.41 | 0.47 |
| Trust | 0.10 | 0.21 | 0.40 |
| Ease of Use | **−0.05** | 0.19 | 0.23 |

**And the finding that reframes everything:**

- **Pairwise preference overall: Claude 59.98%, GPT-4o 59.60%, Llama 52.96%** (chance 50%).
- **When the human score gap ≥ 2 points: Claude ~90%, GPT-4o ~93%.**
- **On close comparisons: ~50% — chance.**
- Per-factor pairwise: "Interesting" Claude 78.49%; **"Ease of Use" Claude 47.01% — below chance.**
- **Exact-score accuracy only 35–38%**; ±1 accuracy 72–77%; mean absolute difference 0.35 on the 7-point scale.
- Scores are "often closer to each other than those of humans" — compressed variance. Systematic **over**estimation of Ease of Use, **under**estimation of Aesthetic Pleasure, Interest, Comfort.
- **No human inter-rater reliability reported** — there is no human-human baseline in this paper.

⚠ A pooled-across-factors correlation of ~0.69–0.73 also circulates for this paper. Pooling across factors inflates the coefficient via between-factor mean differences; the per-factor table above is the honest version. A third-party summary reports much more pessimistic aesthetic sub-dimension figures (MAE ~0.755, r 0.177–0.408) which I could not confirm in the v1 text — **treat those as unverified.**

**Caveats on the favourable number (Claude r = 0.62 on aesthetic pleasure):** n = 30 items, so the 95% CI is roughly [0.32, 0.81] — the study cannot distinguish good from mediocre. The target is the *mean of 500 crowdworkers*, which averages away rater noise; correlating with a smoothed crowd mean is far easier than picking between two candidates for one designer. And the raters are MTurk crowdworkers, not designers, which is where DesignPref shows the disagreement lives.

**Structural pattern, twice confirmed:** models do relatively better on *"which is more appealing at a glance"* and worse on *"which works better."* Ease of Use at r = −0.05 / 47% pairwise, and WiserUI's behavioural CA near baseline, are the same finding. **Any product framing of a judge as "better for your users" is the least supported framing available.**

### 1.9 Absolute scores are the wrong instrument

**VLM Judges Can Rank but Cannot Score: Task-Dependent Uncertainty in Multimodal Evaluation** — Divake Kumar, Sina Tayebati, Devashri Naik, Ranganath Krishnan, Amit Ranjan Trivedi (UIC / Intel Labs). arXiv:2604.25235, v2 **2026-04**. https://arxiv.org/abs/2604.25235 — **(a)**

Conformal prediction over 14 visual task categories, 3 VLM judges. **Prediction intervals cover ~40% of the score range for aesthetics and natural images, expanding to ~70% for charts.** Reports **SOTA VLM judges at 32–34% exact agreement with human 5-point ratings.** Names the phenomenon **"ranking–scoring decoupling"**: high ranking correlation coexisting with wide, uninformative absolute-score intervals. 4.5× interval narrowing on clean multi-annotator datasets — so much apparent judge noise is *label* noise. Sample sizes and human-human baselines not specified.

### 1.10 The one strongly positive design-aesthetics result, and why to distrust it

**Can Multimodal LLMs Model Expert Ratings in Mobile UI Usability Evaluation?** — Mahmoud Khalil, Umair Rehman (Western University). **HCII 2026**, published **2026-07-05**. https://link.springer.com/chapter/10.1007/978-3-032-30549-7_12 — **(a)**

1,000 expert-annotated mobile UI screens (the UICrit dataset); GPT-5, Claude 4 Sonnet, Gemini 2.5 Pro, Qwen-3 VL; Brennan–Prediger kappa + Wilcoxon.

- On **Aesthetics and Design Quality**: GPT-5, Claude 4 Sonnet and Qwen-3 VL reach **κ_BP ≥ 0.81** ("almost perfect") zero-shot, median rating difference ≈ 0.
- **But Gemini 2.5 Pro scores < 0.42 on identical stimuli** — a 0.4-kappa spread across frontier models on the same data is itself evidence of fragility.
- Functional dimensions fail: systematic overestimation of Usability / Learnability / Efficiency, median difference **+1.00 to +3.00 points, p < 0.001.**
- **Few-shot prompting made it worse** (κ_BP −0.01 to −0.27).
- **No expert-expert agreement baseline reported.**

**Why the κ_BP ≥ 0.81 does not overturn anything.** Brennan–Prediger corrects for chance assuming uniform marginals. On a rating distribution as concentrated as UICrit's, a judge that predicts near the mode scores very high κ_BP while having **near-zero discriminative power**. That is exactly the pathology AeSlides measures directly (QWK 0.19 with explicit regression-to-the-mean). The two results are not contradictory; they are the same judge behaviour measured with a forgiving statistic and an unforgiving one. **Do not read κ_BP ≥ 0.81 as "GPT-5 can rank designs."**

### 1.11 Adjacent results, for calibration

- **PerceptUI: LLM Agents as Human-Aligned Synthetic Users for UI/UX Evaluation** — Nicolas Bougie, Xiaotong Ye, Gian Maria Marconi, Narimasa Watanabe (Woven by Toyota). arXiv:2606.05697, **2026-06-04**. https://arxiv.org/html/2606.05697v1 — **(a).** Student Qwen-VL distilled from GPT-5.5. **Off-the-shelf GPT-5 correlates ρ = 0.429 (UI rating) / 0.477 (UX perception) with human ratings; the fine-tuned specialist reaches 0.658 / 0.703.** MAE 1.22 → 0.88 and 1.12 → 0.71. WiserUI CA 36.20% → 44.30%. **Negative:** human designer critiques still score **0.75 vs PerceptUI's 0.54** on critique quality; image-only evaluation yields only modest gains. Human eval: 120 UI–persona–question instances × 3 annotators; UXcar cohort n = 500. **The ρ ≈ 0.43–0.48 figure for off-the-shelf GPT-5 is the number to quote when someone says "just use a frontier model."**
- **FlowEval: Reference-based Evaluation of Generated User Interfaces** — Jason Wu (Purdue), Priyan Vaithilingam, Eldon Schoop, Jeffrey Nichols, Titus Barik (Apple). arXiv:2605.04165, **2026-05-05**. https://arxiv.org/html/2605.04165v1 — **(a).** 429 rated pairs, 2 HCI-PhD experts. **Claude Opus 4.5 as MLLM judge: Spearman ρ = 0.71, κ = 0.44, 71.1% agreement.** A computed metric (Word Mover's Distance over interaction traces) beat it: **ρ = 0.96, κ = 0.46, 73.0%.** DTW ρ = 0.25; eBLEU ρ = 0.39. On a *functional* property with a reference to diff against, a computed metric outperformed a frontier judge.
- **WebVR: Benchmarking Multimodal LLMs for WebPage Recreation from Videos via Human-Aligned Visual Rubrics** — arXiv:2603.13391, **2026-03-11**. https://arxiv.org/abs/2603.13391 — **(a).** 175 webpages, 19 models. Judge-human alignment with visual rubrics: code-only 59.3% → 76.7%; video-only 66.7% → 79.3%; **code+video 64.0% → 86.7%** (n = 50, 5 UI/UX experts). Kimi-K2.5 reached 96% at best. This is *fidelity to a reference*, not open-ended quality, and n = 50.
- **VisJudge-Bench: Aesthetics and Quality Assessment of Visualizations** — Yupeng Xie, Zhiyang Zhang, Yifan Wu et al. (HKUST). arXiv:2510.22373 v3, **2025-10-25**. https://arxiv.org/abs/2510.22373 — **(a).** 3,090 expert-annotated samples, 32 chart types. **GPT-5: MAE 0.553, correlation 0.428. VisJudge-7B specialist: MAE 0.421 (−23.9%), correlation 0.687 (+60.5%).**
- **A3: Towards Advertising Aesthetic Assessment** — Kaiyuan Ji, Yixuan Gao, Lu Sun, Yushuo Zheng, Zijian Chen, Jianbo Zhang, Xiangyang Zhu, Yuan Tian, Zicheng Zhang, Guangtao Zhai (Shanghai AI Lab / SJTU / ECNU / XJTU). arXiv:2603.24037, **2026-03-25**. https://arxiv.org/html/2603.24037v1 — **(a).** 30K ad images → 120K instruction-response pairs, 5-reviewer expert panels, annotation QC threshold **SRCC > 0.85**. 20+ models incl. Claude Opus 4.1, GPT-5, Gemini 2.5 Pro. **Best off-the-shelf: Claude Opus 4.1, SRCC/PLCC 0.772/0.749** (aesthetic attribute) — **the highest off-the-shelf correlation I found anywhere in this literature.** Their fine-tuned A3-Align: 0.880/0.880. **Negative:** promotional-icon *localization* mAP — best open-source 0.172, best closed-source 0.283. Same split as AesEval-Bench: classify better than localize.
- **UI-Bench: A Benchmark for Evaluating Design Capabilities of AI Text-to-App Tools** — Sam Jung, Agustin Garcinuno, Spencer Mateega. arXiv:2508.20410, **2025-08-28** (v3 2025-09-05). https://arxiv.org/abs/2508.20410 · https://uibench.ai/leaderboard — **(a).** 10 tools, 30 prompts, 300 sites, **4,000+ blinded pairwise expert judgments** (n = 4,047 on the live leaderboard), TrueSkill with calibrated CIs. **The judges are human experts.** Current leaderboard: Orchids 30.08 (67.5% win rate), Figma Make 27.46 (57.1%), Lovable 27.14 (54.8%), Anything 25.46, Bolt 24.44, Magic Patterns 24.23, Same.new 23.57, Base44 by Wix 23.47, v0 22.24, Replit 20.95. No as-of date shown; no judge-reliability statement. **The leading public benchmark for exactly our question chose humans over any automated metric** — an implicit verdict.
- **Design2Code** — Chenglei Si et al., NAACL 2025. arXiv:2403.03163, **Mar 2024** (rev. Feb 2025). — **(a).** 484 real webpages. **The metric-validation result matters:** block-match, position, colour and CLIP similarity correlate positively with human judgment, coefficients spanning **0.3461–0.7605**, while **text similarity correlates negatively / non-significantly** — humans weight high-level visual effect and layout over exact text fidelity. This is the canonical demonstration that pixel/DOM-fidelity metrics are not design-quality metrics. ⚠ The per-metric breakdown came from a secondary summary (arXiv HTML 404s); verify before citing individual figures. No inter-annotator agreement reported. Separately: on 100 examples with 5 annotators, GPT-4V outputs were judged able to replace the original page in **49%** of cases and better than the original in **64%**.
- **UICrit** — Peitong Duan, Chin-yi Chen, Gang Li, Bjoern Hartmann, Yang Li (Google + UC Berkeley), UIST 2024. arXiv:2407.08850 — **(a).** **983 mobile UIs, 3,059 critiques + quality ratings, 7 experienced designers.** Few-shot + visual prompting from it gave a **55% relative gain** in LLM-generated UI feedback. No correlation coefficient against designer ratings disclosed. This is the dataset underlying §1.10.
- **UIClip** — Jason Wu, Yi-Hao Peng, Amanda Li, Amanda Swearngin, Jeffrey P. Bigham, Jeffrey Nichols (Apple + CMU), UIST 2024. arXiv:2404.12500 — **(a).** Small CLIP-based specialist; "highest agreement with ground-truth rankings" produced by **12 human designers**, beating general baselines. Exact coefficients not in the abstract. The 2024 precedent for the 2026 pattern, and the backbone DesignPref personalizes.
- **Q-Bench-Portrait** — arXiv:2601.18346, **2026-01**. — **(a).** 2,765 triplets, **25 models**; "competence gaps relative to human judgments" on technical distortion, AI artifacts and **aesthetic** dimensions. Confirms the gap persists in 2026 on a different visual domain.
- **Vision-Language Models vs Human: Perceptual Image Quality Assessment** — Imran Mehmood, Imad Ali Shah, Ming Ronnier Luo, Brian Deegan. arXiv:2603.24578, **2026-03-25**. https://arxiv.org/abs/2603.24578 — **(a).** Six 2026 VLMs (Claude Opus 4.6, Gemini 3.1 Pro, GPT-5.2, Grok 4.1, InternVL 3.5-38B, Qwen VL3) against psychophysical data on contrast, colourfulness, overall preference. **Colourfulness alignment up to ρ = 0.93; contrast markedly worse**, with an explicit trade-off. Two further findings to design around: **"the most self consistent models are not necessarily the most human aligned,"** and **"human-VLM agreement is increased with perceptual separability, indicating VLMs are more reliable when stimulus differences are clearly expressed."**

### 1.12 What §1 licenses

`R-JUDGE-LIMIT` generalizes. TASTE's open-weight finding (0.499–0.543 vs a 0.741 ceiling) is reproduced with frontier closed models on UI (DesignPref 53.65–57.70% vs 62.4%), on layout (AeSlides QWK 0.19 vs ICC 0.70; DesignSense "fail catastrophically"), on graphic design (AesEval-Bench 72.5% on injected defects, IoU 0.199; PosterReward 40–53% baseline), on aesthetics generally (VAB 26.5% vs 68.9%), and on web artifacts (WebDevJudge 66–70% vs ~85%). It is contradicted nowhere I could find, once the one apparent counterexample (κ_BP ≥ 0.81, §1.10) is read against its own statistic.

The consistent shape is **coarse discrimination works, fine discrimination does not**: ~90–93% on far-apart UI pairs, ~50% on close ones (§1.8). Every benchmark built on near-peer candidates reports near-chance; every benchmark built on wide quality spreads reports high correlation.

---

## 2. LLM-as-judge pathologies for visual judging

Most known text pathologies reproduce. Two are large: **position bias** and **the judge not actually looking at the image.**

### 2.1 Position / order bias — the largest documented effect

- **WiserUI-Bench** (§1.7, Jun 2026) — **(a).** The AA/CA split *is* the measurement. GPT-5.1 ~60% AA → 33–37% CA; o1 56.46% → 11.56% (below the 25% consistency floor). ~Half of frontier apparent accuracy on "pick the better UI" is position artifact.
- **MJ-Bench: Is Your Multimodal Reward Model Really a Good Judge for Text-to-Image Generation?** — Zhaorun Chen et al. arXiv:2407.04842, **2024-07-05**. https://arxiv.org/abs/2407.04842 — **(a).** `InternVL-chat-v1-5`: **75.8% when the preferred image is shown first, 34.8% when reversed — a 41.0 pp swing**, ending below chance. 20 judges (6 scorers, 10 open VLMs, 4 closed).
- **WebDevJudge** (§1.6) — **(a).** Frontier judges are comparatively well-behaved on two-way comparisons: swap-consistency Claude-4-Sonnet 89.6% direct / 87.9% Likert; GPT-4.1 83.3% / 85.2%; DeepSeek-V3 84.1% / 83.5%; aggregate delta between orders 0.9–1.38 pp. **But positional bias persists despite explicit debiasing instructions.**
- **MLLM-as-a-Judge** — Dongping Chen et al., ICML 2024 Oral. arXiv:2402.04788. https://mllm-judge.github.io/ — **(a).** Batch ranking: LLaVA reproduced the in-context ordering "ABCD" in **88.2%** of cases, dropping to 53.3% with multiple examples.
- **Judging to Improve: A De-biased VLM-as-3D-Judge Protocol** — Ali Asaria, Tony Salomone, Deep Gandhi (Transformer Lab). arXiv:2606.20364, **Jun 2026**. https://arxiv.org/html/2606.20364v1 — **(b) practitioner report with measurements, n = 8, authors call it "directional, not precise."** Presenting **7 rendered views collapsed the judge into pure positional answering — "100% order flips."** Two-image comparison restored signal. Flip rate tracked real quality gap: **26% flips across distinct generators vs 0.94 flip rate on identical samples.** Authors explicit that "'reliable' here means cross-model consistency, not validated agreement with human raters."
- **TASTE** (§1.1) — **(a).** Position-bias rate vs conditional accuracy ρ = +0.94, p = 0.005.

**Consequence:** panel size is a first-order lever. Two items ≈ 84–90% swap-consistent on frontier models; seven items ≈ 0% consistent. Any judging must be strictly two-at-a-time, both orders, inconsistent verdicts discarded — and **measured in CA terms, never AA**, or we overestimate by ~2×.

### 2.2 The judge often is not looking at the image

Three independent 2026 papers converge. Best-supported pathology in the corpus, and invisible in a naive eval.

- **When Vision-Language Models Judge Without Seeing: Exposing Informativeness Bias** — Xiaohan Zou, Roshan Sridhar, Mohammadtaher Safarzadeh, Dan Roth. arXiv:2604.17768, **Apr 2026**, ACL 2026 Main. https://arxiv.org/abs/2604.17768 — **(a).** VLM judges "pay limited attention to the image" and favour the more informative answer **even when they recognize it conflicts with the image content.** Their reference-anchored fix (BIRCH) reduces the bias **up to 17%**, gains **up to 9.8%.**
- **MM-JudgeBias: A Benchmark for Evaluating Compositional Biases in MLLM-as-a-Judge** — Sua Lee, Sanghee Park, Jinbae Im (NAVER AI). arXiv:2604.18164, **Apr 2026**, ACL 2026 Main. https://arxiv.org/abs/2604.18164 — **(a).** **1,800+ curated samples from 29 source benchmarks; 26 SOTA MLLMs.** Judges "fail to reliably integrate key visual or textual cues… exhibiting instability under semantically irrelevant perturbations," with "systematic **modality neglect**." Nine bias types including **unnecessary-image bias** (scores rise when an *irrelevant* image is added) and image-order bias. Per-model tables not extractable from the PDF.
- **Mitigating Perceptual Judgment Bias in Multimodal LLM-as-a-Judge via Perceptual Perturbation and Reward Modeling** — Seojeong Park, Jiho Choi, Junyong Kang, Seonho Lee, Jaeyo Shin, Hyunjung Shim. arXiv:2606.02578, **2026-06-01**. https://arxiv.org/html/2606.02578v1 — **(a).** "When visual evidence conflicts with textual cues, MLLM judges tend to reward plausible narratives over perceptually correct answers." Error decomposition: Qwen2.5-VL-7B 30.5% total error = 14.0% insufficient perception + **16.4% response anchoring**; Flex-Judge-VL-7B 23.5% = 9.4% + **14.1%**. **Response anchoring is the larger bucket in both.** Perturbing only perceptual content while holding reasoning constant drops performance **>10%.** Their fix: +11% batch-level on Qwen3-VL-4B-Thinking, +15% single-score on Flex-Judge-7B (76.6% → 85.7%), from 3,000 preference pairs.

**Consequence:** if a judge sees the prompt or spec next to the render, a substantial minority of its verdict comes from the text. **Any judge we evaluate must be run with a blind ablation** — image withheld, everything else identical — and the blind-vs-sighted gap reported. Small gap = not doing vision.

### 2.3 Self-preference and family preference

**MLLM-as-a-Judge Exhibits Model Preference Bias** — Shuitsu Koyama, Yuiga Wada, Daichi Yashima, Komei Sugiura. arXiv:2604.11589, **2026-04-14**. https://arxiv.org/abs/2604.11589 — **(a).** *Philautia* score Φ (double-standardized diagonal of generator × evaluator matrix; 0 = none). **54,000 captions from 12 MLLMs × 12 evaluators × 2 settings = 1,296,000 scores** over 4,500 nocaps images.

**All 12 judges scored Φ > 0.** Reference-based: InternVL2.5-8B 3.02 (worst), Gemini-2.5-Pro 2.64, LLaVA-1.5-13B 2.36, DeepSeek-VL2 2.00, Eagle2-9B 1.52, Gemma3-4B-IT 1.37, Phi-3.5-Vision 1.26, LLaVA-OneVision-7B 1.19, GPT-4o 0.55, Qwen2.5-VL-7B 0.49 (best). **Removing the reference makes it worse:** DeepSeek-VL2 1.33 → 2.00; Qwen2.5-VL 0.49 → 1.12. Family-level: Qwen-based judges favoured Qwen-family generators in **9 of 12 off-diagonal cells.** Their ensemble drives Φ to **0.15** while holding τb = 56.4.

**And in the design domain directly:** AeSlides (§1.4) measured **GPT-5.2 assigning overly high scores to its own generations despite clear defects such as distorted aspect ratios and element collisions** — **(a)**, on layout, in 2026.

Text-only foundation: **LLM Evaluators Recognize and Favor Their Own Generations** — Panickssery, Bowman, Feng, NeurIPS 2024 — establishes the self-recognition → self-preference link. Two 2026 text-only extensions add machinery (arXiv:2604.22891 HSPP-Ratio; arXiv:2604.06996, notable because **self-preference survives rubric-based evaluation**) — **(a), text-only, numbers unverified by me.**

**Consequence for us:** if our generator and our judge share a model or family, the judge prefers our own output. Since one model generates all candidates, the intra-set effect partly cancels — but any comparison against a competitor's design, or any A/B where arms use different generators, is contaminated.

### 2.4 Calibration and dynamic range — do not ship a 1–10 design score

- **AeSlides** (§1.4) — **(a).** Named **regression to the mean**: conservative scores across a wide range, so scores "lack discriminative power as a metric and lack intra-group variance as an RL reward." This is the same behaviour that inflates κ_BP in §1.10.
- **VLM Judges Can Rank but Cannot Score** (§1.9) — **(a).** 32–34% exact agreement with human 5-point ratings; aesthetics prediction intervals span ~40% of the scale.
- **MLLM-as-a-Judge** — **(a).** Pointwise Pearson r: **GPT-4V 0.454** (best), Qwen-VL-Max 0.311, Gemini 0.262, LLaVA-1.5-13b 0.247, CogVLM 0.107. 14 datasets, ~300 pairs each, 11 MLLMs. Scores "tightly clustered around 4."
- **MJ-Bench** — **(a).** Open-source VLMs cannot use numeric scales: best numeric (`[0,10]`) **37.6%**; best 5-point Likert **35.6%.** Closed-source hold ~60%+ across both, so this is largely a small/open-model pathology. Authors: judges "provide more accurate and stable feedback in natural language (Likert-scale) than numerical scales."
- **MLLM as a UI Judge** (§1.8) — **(a).** Exact-score accuracy 35–38%; compressed variance; systematic per-factor over/under-estimation.
- **WebDevJudge** — **(a).** In *pointwise* grading a **binary rubric substantially outperforms a 5-point Likert.** In *pairwise*, direct / Likert / rubric are comparable.
- **HCII 2026** (§1.10) — **(a).** Systematic overestimation of usability dimensions by **+1 to +3 points, p < 0.001.**

**Gap:** no source does proper calibration analysis (ECE, reliability diagrams, judge-vs-human score histograms) on 1–10 *design* scores. What is established: scores clump mid-scale; numeric scales are worse than verbal/binary for smaller models; pointwise correlates far worse than pairwise; exact-score agreement is 32–38%. Enough to rule out a numeric design score as a decision signal; not enough to quantify the miscalibration.

### 2.5 Verbosity / density analogue — a real gap

Text analogue measured: **MLLM-as-a-Judge** found semantically expanding an answer without adding correctness **raised scores by +0.6 to +0.75 points** for both GPT-4V and Gemini — **(a)**. Informativeness bias (§2.2) points the same way: more content scores higher.

**I found no study measuring the design analogue** — whether a visual judge prefers a denser or more elaborate layout over a cleaner one of equal quality. This is the pathology I would most expect in a design judge and have the least citable evidence for. Flagged as untested risk, not finding.

### 2.6 Irrelevant surface features

- MM-JudgeBias (§2.2) is the umbrella: "instability under semantically irrelevant perturbations"; adding an *unnecessary* image can raise scores — **(a)**.
- **CharXiv** (§4.2) — **(a).** "A simple stress test with slightly different charts or questions can deteriorate performance by up to **34.5%**." Direct evidence that irrelevant surface variation moves visual-reasoning output a lot.
- **Rendering style changes the verdict.** Transformer Lab (§2.1): Gaussian-splat renders masked geometric defects and drove the judge to ~50/50 on pairs with obvious flaws; mesh normal-map montages restored discrimination — **(b), n = 8.** Direct analogue: *how we screenshot a candidate* is a confound.
- **Explicit null:** **no measured study** on JPEG artifacts, watermarks, cropping, aspect ratio, or screenshot chrome (browser bars, device frames) as confounds in multimodal *judging*. Searches on those terms return the watermark-robustness literature. Untested-but-plausible. A resolution-robustness claim (`Res-Bench`) surfaced only on an aggregator page (https://www.emergentmind.com/topics/res-bench); arXiv id, authors, date and numbers unverifiable — **do not cite.**

---

## 3. What makes visual judging work better

Ranked by strength of evidence *for visual tasks specifically*.

### 3.1 Pairwise, not pointwise — strongest and most replicated

**MLLM-as-a-Judge**, same models and data across three paradigms — **(a):**

| Paradigm | GPT-4V | Gemini | LLaVA-1.6-34b |
|---|---|---|---|
| Pair comparison, agreement with ties | **0.696** | 0.616 | 0.493 |
| Pair comparison, without ties | **0.804** | 0.717 | 0.607 |
| Scoring, Pearson r | 0.454 | 0.262 | 0.247 |
| Batch ranking, normalized Levenshtein | 0.318 | 0.287 | 0.449 |

Human-agreement by paradigm: pair comparison GPT-4V 79.3% / Gemini 72%; scoring 70% / 67.7%; batch ranking 69% / 47%.

**WebDevJudge** replicates on real web artifacts — **(a):** pairwise beats pointwise by **~8.0 pp on average** (best pairwise 66.06% vs best single-answer grading 60.86%).

**VAB** (§1.3) — **(a):** the authors chose comparative selection *because* direct ranking gave substantially higher inter-annotator agreement than score-derived ranking.

**VLM Judges Can Rank but Cannot Score** (§1.9) formalizes the mechanism. **UI2Code^N: UI-to-Code Generation as Interactive Visual Optimization** — arXiv:2511.08195, **2025-11-11** (v4 Jun 2026) — corroborates from the generation side, introducing Relative Visual Policy Optimization explicitly motivated by "**the noise of absolute visual evaluators**," optimizing relative rankings among rendered candidates — **(a), design domain.**

### 3.2 Rubrics — large where the judge is unanchored, ~nothing on top of a clean A-vs-B

**WebVR** (§1.11) is the largest "make it better" effect — **(a)**, n = 50, 5 UI/UX experts:

| Judge input | No rubric | With visual rubric | Δ |
|---|---|---|---|
| Code only | 59.3% | 76.7% | **+17.4 pp** |
| Video only | 66.7% | 79.3% | **+12.6 pp** |
| Code + video | 64.0% | 86.7% | **+22.7 pp** |

**WebDevJudge is the counterweight** — **(a):** in *pairwise* mode "direct judgment, Likert scale, and rubric show comparable results — guidance provides only marginal benefits in relative assessment." And **agentic rubric workflows actively hurt: intention rubrics 39.45%, static 51.07%, dynamic 55.66%, combined 60.55%, versus vanilla 66.06%** — from "error accumulation across planning and execution."

Also **HCII 2026** (§1.10): **few-shot prompting made agreement worse** (κ_BP −0.01 to −0.27) — **(a).**

**Reconciliation:** rubrics buy the most where the judge has no anchor (absolute grading, cross-modal fidelity). Near-nothing on top of a well-posed two-way comparison. **Do not build an agentic or dynamic rubric pipeline** — measured as a 6–27 pp regression across two studies.

**K-Sort Eval: Efficient Preference Evaluation for Visual Generation via Corrected VLM-as-a-Judge** — Zhikai Li, Jiatong Li, Xuewen Liu, Wangbo Zhao, Pan Du, Kaicheng Zhou, Qingyi Gu, Yang You, Zhen Dong, Kurt Keutzer. arXiv:2602.09411, **2026-02-10**. https://arxiv.org/html/2602.09411v1 — **(a).** Corrections: order swapping, rule augmentation (voting criteria), Bayesian posterior correction, K-wise (K=4) comparisons. Ablation on FLUX.1-dev rank error: **without rule augmentation ±4 ranks; without posterior correction ±2; without swapping, minor.** Judges GPT-4o (images) / Qwen-VL-Max (video); 500 T2I + 300 T2V instances. **Scope limit that matters:** K-Sort Eval ranks *models* aggregated over 500 instances, not individual candidates. Aggregate ranking averages out per-item noise; instance-level selection does not. Its success is not evidence for per-candidate selection.

**PPT-Eval: A Benchmark for Computer-Use Agents on PowerPoint Tasks** — Gandhi, Suryanarayanan, Anwar, Shaik, Desai, Nguyen, Raza, Chowdhary, Neubig. **ICML 2026**, arXiv:2606.31154, **2026-06-30**. https://arxiv.org/abs/2606.31154 — **(a).** 120 tasks / 12 files, **Kendall τ-b = 0.77 with human judgments** — but the rubric grades *task completion*, not layout beauty. Cite for "rubric-grounded checklist judging correlates well"; **not** for aesthetics.

### 3.3 Reference/anchor conditioning — measured, cheap, and it also cuts self-preference

- arXiv:2604.11589 (§2.3): removing the reference **increases** self-preference — Φ 1.33 → 2.00 and 0.49 → 1.12. Reference conditioning roughly halves it — **(a)**.
- BIRCH (§2.2): **−17% informativeness bias, +9.8% performance** — **(a)**.
- FlowEval (§1.11): the reference-based computed metric (ρ = 0.96) beat the frontier judge (ρ = 0.71) — **(a)**. No ablation isolating reference-conditioning alone.
- Transformer Lab (§2.1): **reference-free judging "rewarded clean-but-wrong outputs"** — invisible in ranking evaluation, surfacing only once the judge became an optimization target — **(b)**. The sharpest warning in the corpus for using a visual judge to *select*.
- **GVT** (§5.5) is the extreme case: given a mockup to diff against, deterministic checking reaches 99.4% precision where humans reach ~60%.

### 3.4 Chain-of-thought / reasoning judges — evidence is negative or null

- **AesEval-Bench** (§1.5) — **(a):** "reasoning models give no clear advantage" — o1/o3 do not beat GPT-4o/GPT-5 on graphic-design aesthetic judgment.
- **DesignPref** (§1.2) — **(a):** the two Qwen3-VL-*Thinking* judges scored 55.36% and 54.82%, no better than non-thinking GPT-4 at 57.70%.
- **Lost in Time** (§4.3) — **(a):** GPT-o1's reasoning transfers to calendar arithmetic (80%) but **not** to reading clock-hand angles (4.84%). Reasoning does not fix perception.
- **WebDevJudge** — **(a):** agentic multi-step reasoning regressed ~6–27 pp vs single-pass.
- **WiserUI-Bench** — **(a):** multi-agent debate *did* improve consistency (GPT-4o CA 30.11% → 39.00%), excessive rounds regressed. The one positive.
- **How Well Does GPT-4o Understand Vision?** (§4.4) — **(a):** reasoning models (o3) improve *specifically* on geometric tasks. A second qualified positive.

**No clean CoT-vs-no-CoT ablation for visual design judging exists.** The two positives are on *geometry/consistency*, not aesthetics; the three negatives are on aesthetics. Directionally: reasoning helps where there is a computable answer and does not help where there isn't.

### 3.5 Ensembles / panels — real for bias, unreliable for accuracy

**For bias: measured.** The Pomms ensemble cuts self-preference Φ from the 0.49–3.02 single-judge range to **0.15** while holding τb = 56.4 — **(a), multimodal.**

**For accuracy: the direct evidence is negative.** **Nine Judges, Two Effective Votes: Correlated Errors Undermine LLM Evaluation Panels** — Guneet Kohli. arXiv:2605.29800, **2026-05-29**. https://arxiv.org/pdf/2605.29800 — **(a), TEXT-ONLY (cs.CL); the multimodal analogue is untested.**
- **9 judges from 7 model families yield only 2.18 effective independent votes** (95% CI [2.07, 2.31]); independence ratio 24.2%.
- Mean pairwise error correlation **φ = 0.391** (SD 0.111, range 0.161–0.603). Worst pair Claude Sonnet × Gemini 2.5 Pro φ = 0.603; best Gemini 2.5 Pro × Llama 4 Scout φ = 0.161.
- **The panel loses to the best single judge on 2 of 3 datasets:** MNLI 72.0% vs 71.8% (+0.2 pp); **SNLI 77.7% vs 84.2% (−6.5 pp); AlphaNLI 88.7% vs 91.2% (−2.5 pp).**
- Condorcet gap on MNLI **22.0 pp** (permutation p < 10⁻⁴).
- **Human annotators achieve n_eff = 4.0–5.8 vs LLM judges' 2.2–2.5.**
- 1,000 items/dataset (ChaosNLI, 100 human annotations each) + RewardBench 1,000 items.

Vendor counterweight: Cohere's **PoLL** claim that a panel of smaller models is "7× cheaper, less biased, potentially more accurate" than GPT-4-as-judge, relayed by eval vendors (https://arize.com/llm-as-a-jury/, https://www.comet.com/site/blog/llm-juries-for-evaluation/) — **(c).** Nine Judges is the direct measured rebuttal to the accuracy half.

**Net:** panels for neutralizing self-preference and measuring cross-model consistency, not for buying accuracy — and prefer maximally *dissimilar* models, since φ 0.161–0.603 is roughly a 4× swing in effective independence.

### 3.6 Trained reward models vs prompted frontier judges — the most replicated 2026 finding

**A small task-specialized model beats frontier general MLLMs on design judgment, every time, by a wide margin.** Nine independent results:

| Study | Date | Specialist | Frontier baseline | Metric |
|---|---|---|---|---|
| VisJudge-Bench | Oct 2025 | VisJudge-7B **0.687** | GPT-5 **0.428** | correlation w/ human |
| A3 | Mar 2026 | A3-Align **0.880** | Claude Opus 4.1 **0.772** | SRCC |
| PerceptUI | Jun 2026 | **0.658 / 0.703** | GPT-5 **0.429 / 0.477** | Spearman ρ |
| DesignSense | Feb 2026 | **+54.6%** Macro F1 | strongest proprietary | 4-class layout pref. |
| PosterReward | Feb 2026 | **86%** | **40–53%** | poster preference acc. |
| TASTE | May 2026 | MLP head **0.611** | 0.499–0.543 (ceiling 0.741) | designer agreement |
| AesEval-Bench | Mar 2026 | Qwen-VL-7B FT **+5.97% / +17.17% IoU** | GPT-5 | judgment / localization |
| VAB | May 2026 | 35B FT on **2,000 examples** ≈ 397B model | — | best/worst selection |
| DesignPref | Nov 2025 | personalized **60.16%** (360 ex/designer) | GPT-4 57.70%; pooled 57.45% | binary UI preference |
| UIClip | 2024 | highest agreement w/ 12 designers | general baselines | UI quality ranking |

Also **MJ-Bench** — **(a):** it depends on the axis. "Smaller scoring models excel at alignment and quality feedback; VLMs provide superior safety and bias assessment." Alignment: Gemini Ultra 67.2%, GPT-4-vision 66.1%. Artifact/quality: GPT-4o 97.6% (w/o tie). Bias: GPT-4-vision 79.0%.

**Cheap supervision on the specific judgment you care about is worth more than model scale.** That is the most actionable positive result in this literature — and note that even the best specialist (DesignSense) only converts into **+3.6%** user-facing selection lift.

**Out-of-domain collapse, quantified.** **HPSv3: Towards Wide-Spectrum Human Preference Score** — MizzenAI / CUHK MMLab / KCL / SJTU, ICCV 2025. arXiv:2508.03789 — **(a).** Trained on **1.08M text-image pairs / 1.17M pairwise annotations**; human inter-annotator convergence 76.5% (9–19 annotators/sample).

| Model | ImageReward test | PickScore test | HPDv2 test | HPDv3 test |
|---|---|---|---|---|
| HPSv3 | 66.8% | 72.8% | **85.4%** | 76.9% |
| HPSv2 | 65.7% | 63.8% | **83.3%** | 65.3% |
| PickScore | 61.6% | **70.5%** | 79.8% | 65.6% |
| ImageReward | **65.1%** | 61.1% | 74.0% | 58.6% |

Every model drops 10–20 points off its home benchmark; ImageReward 74.0% → 58.6%, near the ~57% floor. Spearman against human model rankings: HPSv3 0.94 > HPSv2 0.87 > PickScore 0.81 > ImageReward 0.77 > CLIP 0.30.

**And the human ceiling in this literature is low.** PickScore's Table 1b (**Pick-a-Pic**, Kirstain et al., arXiv:2305.01569, May 2023; 583,747 train examples, 37,523 prompts, 4,375 users) — **(a):**

| Random | Aesthetics | CLIP-H | ImageReward | HPS | **Human Expert** | **PickScore** |
|---|---|---|---|---|---|---|
| 56.8% | 56.8% | 60.8% | 61.1% | 66.7% | **68.0%** | **70.5%** |

PickScore is nominally "superhuman" — against a **68.0%** human expert baseline over a 56.8% random floor. Any "superhuman visual reward model" claim needs that context.

With DesignSense's explicit statement that T2I preference models do not transfer to layout: **assume ~zero usable transfer from photographic T2I reward models to UI/graphic design.**

### 3.7 Rendered screenshot vs source — screenshot is the weakest input

**WebDevJudge** (§1.6): image-only costs 3–9 pp vs code-only and 3–9 pp vs both — **(a).** Residual gap attributed to failures "recognizing functional equivalence" and "verifying task feasibility," which a static image cannot show. **PerceptUI** (§1.11): "image-only evaluation yields only modest gains" — **(a).** **WebVR** (§1.11): with rubrics, video-only (79.3%) > code-only (76.7%), code+video (86.7%) wins — **(a).**

All three agree: **a still screenshot is the weakest available input.** Motion/interaction beats a still; code+render beats either alone.

### 3.8 Best-of-N with a visual verifier — small lift, real hacking

- **DesignSense** (§1.4): in-domain judge, generate-multiple-and-select → **+3.6%** — **(a).** The number to plan against.
- **HPSv3 / CoHP** — **(a):** iterative best-of-N (4 rounds; diminishing returns after 4). Human evaluation on 100 samples: CoHP steered by HPSv3 beat CoHP steered by ImageReward with an **87% win rate.** This measures verifier vs verifier with the scheme fixed — verifier quality dominates. It is not a clean "reranking vs no reranking" human A/B.
- **Inference-Time Scaling for Diffusion Models beyond Denoising Steps** — Nanye Ma, Shangyuan Tong, Hexiang Hu, … Tommi Jaakkola, Saining Xie (Google + MIT + NYU). arXiv:2501.09732, **2025-01-16** — **(a), and the best verifier-hacking evidence.** DrawBench with FLUX.1-dev, random search: Aesthetic score **5.79 → 6.38 (~+10%)** while **CLIPScore simultaneously fell 0.71 → 0.69.** Authors: searching with Aesthetic and CLIP verifiers "overfit to their inherent biases, negatively impacting each other." On T2I-CompBench, **ImageReward alone beat the verifier ensemble on every compositional category** (colour 0.8303 vs 0.8204; complex composition 0.3810 vs 0.3754). Search budget 1,920–3,840 NFEs on top of 30 denoising NFEs — two orders of magnitude more compute than generation. **No human evaluation**; the headline improvement is verifier-measured, with Gemini-1.5-Flash as an "LLM Grader" proxy.

**Explicit gap:** **no study measuring human-judged quality lift from best-of-N reranking of UI/design candidates with a visual verifier**, other than DesignSense's +3.6%. Everything else is T2I or verifier-metric-only.

---

## 4. What models cannot see

### 4.1 Geometric primitives — the foundational result

**Vision language models are blind: Failing to translate detailed visual features into words** — Pooyan Rahmanzadehgervi, Logan Bolton, Mohammad Reza Taesiri, Anh Totti Nguyen. arXiv:2407.06581, **2024-07-09** (rev. 2025-03-27), ACCV 2024. https://arxiv.org/abs/2407.06581 — **(a).** BlindTest: 7 tasks, 4,584 images.

| Task | Images | GPT-4o | Gemini-1.5 Pro | Sonnet-3 | Sonnet-3.5 | Chance |
|---|---|---|---|---|---|---|
| Line intersections | 1,800 | 41.61 | 66.94 | 43.41 | **75.36** | 33.33 |
| Two circles overlap? | 672 | 72.67 | 92.78 | 84.52 | 91.66 | 50.00 |
| Which letter is circled | 1,248 | 70.18 | 92.81 | 73.34 | 89.22 | 5.77 |
| Count Olympic-style rings | 120 | 42.50 | 87.08 | 31.66 | 44.16 | 20.00 |
| Count nested squares | 120 | 55.83 | 80.00 | 65.00 | 92.08 | 25.00 |
| Count grid rows/columns | 444 | 39.58 | 39.39 | 36.17 | 74.26 | 25.00 |
| Follow single-coloured paths | 180 | 47.89 | 41.60 | 23.24 | 55.53 | 33.33 |
| **Mean** | | **48.47** | **65.00** | **45.89** | **74.94** | **24.00** |

Human expected: **100%.** **Note the shape:** models are near-perfect when shapes are **well-separated** and collapse when they **overlap or nearly touch** — precisely the regime of a 2px misalignment or a tight spacing decision. Linear probing showed the vision encoder *has* the information; the language model fails to read it out.

⚠ **This is 2024. I found no 2026 replication with frontier models.** It is plausible GPT-5.x / Claude 4.x–5 / Gemini 3.x have materially improved. Treat the numbers as 2024-era and the direction as unconfirmed for 2026 — though §4.3's ClockBench suggests the *class* of failure persists.

**The mechanism has a name: prior override, not noise.** **Vision Language Models are Biased** — arXiv:2505.23941, **2025-05-30**, ICML AI4MATH 2025 workshop. https://arxiv.org/abs/2505.23941 — **(a).** SOTA VLMs score **100%** counting on canonical subjects (Adidas 3 stripes, dog 4 legs) and **~17%** on counterfactuals: **animal legs 2.12%**, **car logos 0.44%**, flag stripes 4.52%, abstract grids/board games 2.26%. **The model reports what the thing usually looks like, not what this image shows.** For a design critic this is the failure mode that matters most: it will describe the *typical* card/nav/hero rather than the one in front of it.

### 4.2 Low-level perception benchmarks

| Benchmark | Finding | Numbers | Date |
|---|---|---|---|
| **BLINK** (arXiv:2404.12390, ECCV 2024) — 14 classic CV tasks → 3,807 MCQs incl. relative depth, visual correspondence, multi-view | "MLLMs can see but not perceive" | **Humans 95.70%; GPT-4V 51.26%; Gemini 45.72%** — only 13.17 / 7.63 pp above chance. Specialist CV models beat them outright. | Apr 2024 |
| **MMVP** / *Eyes Wide Shut?* (arXiv:2401.06209, CVPR 2024) — 150 CLIP-blind pairs, 300 questions, 9 patterns incl. **positional/relational context**, **colour & appearance** | Systematic, not random | **Human 95.7%; GPT-4V ~38.7%; Gemini ~35%; LLaVA-1.5 ~5.5%.** InstructBLIP, Bard, Mini-GPT4 **below 25% chance.** Scaling CLIP does not fix most patterns. | Jan 2024 |
| **CharXiv** (arXiv:2406.18521, NeurIPS 2024) — 2,323 real arXiv charts | Reasoning gap + brittleness | **Human 80.5%; GPT-4o 47.1%; best open-source 29.2%.** Stress test with slightly different charts/questions deteriorates performance **up to 34.5%.** | Jun 2024 |
| **Q-Bench** (arXiv:2309.14181, ICLR 2024) + **Q-Bench+** (arXiv:2402.07116) — clarity, lighting, colour, noise | "preliminary but **unstable** low-level visual skills" | 2,990 single images + 1,999 pairs. Only GPT-4V did better *pairwise* than single-image — matching human behaviour. | Sep 2023 / Feb 2024 |
| **MuirBench** (arXiv:2406.09411) — 11,264 images, 2,600 MCQs, 12 tasks, 10 multi-image relation types | Cross-image consistency is weak | **GPT-4o 68.0%; Gemini Pro 49.3%; all open-source <33.3%** (chance) | Jun 2024 |
| **Q-Bench-Portrait** (arXiv:2601.18346) — 2,765 triplets, 25 models | Gap persists in 2026 | "competence gaps relative to human judgments" on distortion, AI artifacts, **aesthetics** | **Jan 2026** |

All **(a).** **MuirBench is the cross-screen-consistency proxy:** 68% for the best model on *explicit* multi-image relational questions is the honest upper bound on "does this screen match that screen."

### 4.3 Reading precise values off a rendering — clocks as the clean probe

Clock-reading is the purest test of precise angular/positional readout: exact ground truth, trivial for humans.

**Lost in Time: Clock and Calendar Reasoning in Multimodal Language Models** — Rohit Saxena, Aryo Pradipta Gema, Pasquale Minervini. arXiv:2502.05092, **2025-02-07**, ICLR 2025 workshop. https://arxiv.org/abs/2502.05092 — **(a).** ClockQA: 62 analogue clocks. CalendarQA: 60 questions.

| Model | Clock exact-match % | Clock MAE (sec) | Hour err | Min err | Calendar acc % |
|---|---|---|---|---|---|
| Llama 3.2-Vision | 3.23 | 10,826 | 3.02 | 13.08 | 11.67 |
| Qwen2-VL-7B | **0.0** | 11,168 | 3.06 | 13.16 | 18.33 |
| MiniCPM-V-2.6 | 3.23 | 11,079 | 3.06 | 10.73 | 20.0 |
| Gemini-2.0 | **22.58** (best) | 6,494 | 1.82 | 6.4 | 31.67 |
| GPT-4o | 8.06 | 8,268 | 2.29 | 11.97 | 43.33 |
| Claude-3.5-Sonnet | 6.45 | 7,964 | 2.13 | 12.32 | 46.67 |
| GPT-o1 | 4.84 | 7,954 | 2.21 | 8.19 | **80.0** |

Best clock reading: **22.58% exact match, mean error ~1.8 hours.** Reasoning (o1) transfers to *calendar arithmetic* (80%) but **not** to reading hand angles (4.84%).

**And the freshest datapoint in this document: [ClockBench](https://clockbench.ai/)** — 180 clocks / 36 faces / 720 questions, **human baseline 90.7%.** Current frontier leaderboard: **GPT-5.6 Sol Max 66.7%, Claude Opus 5 Max 60.7%, GPT-5.4 High 50.6%, GPT-5.5 High 46.1%, Qwen 3-VL 235B 39.4%. (a)** On a task requiring exact readout of angular position, **the best 2026 frontier model is 24 points below a human**, and mid-tier frontier models are at coin-flip.

### 4.4 Pixel precision — the architecture is the cause

**How Well Does GPT-4o Understand Vision?** — Ramachandran, Garjani, Bachmann, Atanov, Kar & Zamir. arXiv:2507.01955, **2025-07-02**, rev. **2026-05-01**, ICLR 2026. https://arxiv.org/pdf/2507.01955 — **(a).** GPT-4o, o1-mini, o3, Gemini 1.5 Pro, Gemini 2.0 Flash, Claude 3.5 Sonnet, Qwen2-VL, Llama 3.2 on segmentation, detection, classification, depth and surface-normal prediction. Capable generalists, **materially behind specialist vision models**; **notably stronger on semantic than geometric tasks**; reasoning models (o3) improve *specifically* on geometric tasks. Models with native image generation show hallucinated objects and input-output misalignment.

**Reasoning with Pixel-level Precision (QVLM / SQuID)** — Massih & Cosatto. arXiv:2601.13401, **2026-01-19**. https://arxiv.org/abs/2601.13401 — **(a).** States the mechanism plainly:

> "**Vision encoders compress images through patch embeddings, reducing spatial indexing and losing the precise pixel-level tracking** required for accurate counting."

On SQuID (2,000 quantitative-measurement QA pairs): **standard VLM baseline 28.1% → 42.0%** when the model is allowed to *emit code that operates on pixel masks* instead of reasoning over compressed embeddings (**+13.9 pp**, using GPT-5). Corroborating: *Towards Pixel-Level VLM Perception via Simple Points Prediction* (arXiv:2601.19228, **2026-01-27**) — latent capacity exists but requires reformulating output as explicit coordinate sequences plus IoU-reward RL. **(a)**

**This is the most important mechanistic finding in the document.** There is an architectural reason a VLM cannot see a 2px offset: patch embedding destroys positional resolution before the language model gets it. And the measured fix is **giving the model exact numbers to compute over** (+13.9 pp), not prompting harder or using a bigger model. That is an argument for a deterministic geometry layer — which, since we own the scene graph, we already have.

### 4.5 Contrast, colour, typography — thin evidence, and that is itself the finding

- **Contrast.** **Vision-Language Models vs Human** (§1.11, Mar 2026) — **(a):** six 2026 frontier VLMs, **colourfulness alignment up to ρ = 0.93, contrast markedly worse**, with an explicit trade-off; most VLMs weight colourfulness above contrast when judging overall preference. Corroborating and negative: Q-Bench's "unstable" low-level colour/lighting perception; MMVP's "colour and appearance" as one of nine systematic failure patterns; and the W3C QualWeb ACT implementation report attributing its partial-consistency specifically to "rules requiring visual analysis, such as focus visibility and **text contrast detection**." **No benchmark measures whether a VLM can compute a contrast ratio. Treat VLM contrast estimation as unvalidated.** One relevant paper exists (*Color Perception in Vision-Language Models*, Springer 10.1007/978-3-032-21582-6_20) with no retrievable accuracy figures.

 This matters twice over: contrast is the **single most common real accessibility failure on the web** (§5.1), it is **exactly computable**, and it is the perceptual dimension where 2026 VLMs measurably underperform. **Contrast belongs in the deterministic gate, never in the judge.**

- **Typography.** *VLM4Font* (arXiv:2503.23768, Mar 2025) investigates font identification — **(a)**, no extractable numbers. A live practitioner benchmark (https://maxhalford.github.io/llm-font-recognition/, Sept 2025) scores GPT-4o-mini and Gemini-2.5-flash top-1..top-5 on forum images — **(b)**. An ICML 2026 workshop benchmark measures exact-match detection of "font, weight, size, color" (genaicreativity.org/icml2026; PDF unparseable). **No published kerning, x-height, line-length, or font-pairing evaluation exists at all.** TASTE's typography criteria (judges at 0.411–0.543) are suggestive but are whole-image preference, not a targeted probe. And GVT's per-type deterministic results degraded specifically on **font-style and font-colour** violations — the subtle typographic cases are where even pixel-diffing softens.

- **Spatial arrangement.** DesignSense (§1.4): layout quality is where T2I reward models fail to transfer and frontier VLMs "fail catastrophically." WiserUI-Bench (§1.7): "Container and Layout Structure modifications show the most challenging category." SVGEval (§1.5): "struggle on geometry- and layout-related judgments." Perceptual perturbation (§2.2): altering colour, count or spatial relations drops judge performance >10%.

- **Perceptual separability** (§1.11) — **(a):** "human-VLM agreement is increased with perceptual separability… VLMs are more reliable when stimulus differences are clearly expressed." **The closest direct measurement of our specific risk.** Candidates from one generator on one prompt are, by construction, the low-separability regime.

- **Explicit gaps:** no study measuring VLM sensitivity to sub-pixel or few-pixel spacing offsets; **no research at all on optical vs mathematical alignment** (see §5.6 — the concept has no measured perceptual literature behind it, in models *or* humans); no cross-screen-consistency judging benchmark beyond MuirBench's general 68% ceiling.

### 4.6 The generic-over-distinctive worry — answered, with numbers

**Position: Universal Aesthetic Alignment Narrows Artistic Expression** — Guo, Qian, Hasan & Du. arXiv:2512.11883, **2025-12-09**, rev. **2026-05-12**. https://arxiv.org/abs/2512.11883 — **(a).** 300 COCO base prompts extended along 2–4 aesthetic dimensions; **11 generative models** across 4 families (Flux, SDXL, SD3.5M, Nano Banana); **7 reward models** (PickScore, ImageReward, HPSv2.1, MPS, HPSv3, CLIP-L, BLIP-L).

- **Aesthetically-aligned HPSv3: 38.1% accuracy — near chance — at picking the image matching an explicitly unconventional prompt. Unaligned BLIP-L: 96.5%.** F1 **0.541 vs 0.972.**
- DanceFlux produced wide-spectrum-aesthetic outputs "the same or worse" than default **~64% of the time**, despite explicit instruction.
- **Munch's *The Scream*: HPSv3 = 5.23. Generic AI "high-aesthetic" images: 10–15.**

**This is the finding to hold onto.** Aesthetic alignment does not merely add a preference for the conventional — it **destroys the model's ability to follow an explicit instruction toward the unconventional**, dropping it from 96.5% to chance. A model tuned to like good-looking things becomes unable to tell you whether your deliberately austere layout is what you asked for.

**The mechanism has a name.** **Verbalized Sampling: How to Mitigate Mode Collapse and Unlock LLM Diversity** — Zhang, Yu, Chong, Sicilia, Tomz, Manning & Shi. arXiv:2510.01171, **2025-10-01**. https://arxiv.org/abs/2510.01171 — **(a).** Root cause: **"typicality bias in preference data, whereby annotators systematically favor familiar text"** — mode collapse is inherited from human raters preferring the prototypical, then amplified by RLHF. Prompting the model to verbalize a distribution recovers **1.6–2.1× diversity** in creative writing at no cost to factuality or safety, and **more capable models benefit more.**

**Kirk et al., Understanding the Effects of RLHF on LLM Generalisation and Diversity** — arXiv:2310.06452, ICLR 2024 — **(a):** "RLHF significantly reduces output diversity compared to SFT across a variety of measures"; **Best-of-N sampling preserves similar-or-higher across-input diversity.** ⚠ Magnitudes not extractable from the abstract.

**Homogenization of AI-assisted creative output:**

| Study | Finding | Numbers | Date |
|---|---|---|---|
| **Doshi & Hauser**, *Generative AI enhances individual creativity but reduces the collective diversity of novel content*, **Science Advances 10(28)**, [10.1126/sciadv.adn5290](https://www.science.org/doi/10.1126/sciadv.adn5290) | Individual up, collective down | **300 writers** (no AI / 1 AI idea / up to 5), **600 evaluators.** Most-AI-access: **+8.1% novelty, +9% usefulness.** Low-baseline-creativity writers with 5 ideas: **+10.7% novelty, +11.5% usefulness, +26.6% better written, −15.2% boring** — erasing the gap to high-creativity writers. **But: +10.7% similarity between stories with even ONE AI idea.** | Jul 2024 |
| **Anderson, Shah & Kreminski**, *Homogenization Effects of LLMs on Human Creative Ideation*, C&C 2024, arXiv:2402.01536 | Semantic convergence across users | "different users tended to produce **less semantically distinct ideas** with ChatGPT than with an alternative creativity-support tool"; users "felt **less responsible**" for them | 2024 |
| **Zhou & Lee**, *Generative AI, Human Creativity, and Art*, PNAS Nexus / SSRN 4594824 | Novelty collapse at scale | "**consistent reduction in both peak and average visual novelty**" | 2023–24 |
| **Graham, Sharmin, Whelan-Shamy et al.**, *Measuring Aesthetic Homogenization in Text-to-Image AI: Diversity Collapse in DALL-E 3 and Imagen 4*, [Zenodo 21119307](https://zenodo.org/records/21119307) v2.0 | Reproducible methodology, 21 authors | Three distributional measures — effective support radius, diversity index, effective dimension — in CLIP and DINOv2 spaces; experiments isolating **preference training vs standard denoising.** ⚠ numbers not on the landing page | **2026-07-02** |
| **Azad & Baten**, *Ex Ante Evaluation of AI-Induced Idea Diversity Collapse*, arXiv:2605.06540 | Predictive thresholds | Theoretical: critical-threshold conditions under which adoption tips into homogenization. **Not an empirical study** | **2026-05-08** |
| *ChatGPT and brainstorming idea diversity*, **Nature Human Behaviour** 2025, [s41562-025-02173-x](https://www.nature.com/articles/s41562-025-02173-x) | Diversity decrease | — | 2025 |

All **(a)** except Azad & Baten (theoretical). **I found no study reporting diversity *preserved* under AI assistance.** The only mitigations with numbers are Best-of-N (Kirk et al.) and Verbalized Sampling (1.6–2.1×).

**And the most directly relevant study to our candidate-grid UX:** **The Effects of Generative AI on Design Fixation and Divergent Thinking** — Wadinambiarachchi, Kelly, Pareek, Zhou, Velloso (Univ. of Melbourne + RMIT). arXiv:2403.11164, **2024-03-17**, CHI 2024. https://arxiv.org/html/2403.11164v1 — **(a).**

**N = 60** (20 per condition, gender-balanced), 20-minute sketching task, all groups shown one example with 14 salient features. Conditions: baseline / Google Images / Midjourney V4 (4 images per prompt). GenAI group issued 117 prompts (mean 5.85/participant) ≈ 468 AI images viewed.

| Measure | GenAI vs baseline | Image search vs baseline |
|---|---|---|
| **Design fixation** | **+0.32**, 89% CI [0.11, 0.55], **BF = 124** (extreme) | +0.27, CI [0.05, 0.49], BF = 42.5 |
| **Variety** (design-space coverage) | **−0.29**, CI [−0.74, 0.17], BF = 5.93 | −0.40, CI [−0.87, −0.07], BF = 11.38 |
| **Originality** | **−0.03**, CI [−0.06, −0.01], **BF = 35** | −0.01, BF = 3.9 (anecdotal) |
| **Fluency** (sketch count) | −0.21, 76% posterior negative | −0.49, 98% posterior negative |

**ρ = 0.56** between the fixation scores of the AI images seen and of the participant's subsequent sketches. 44% of AI images were humanoid robots conceptually similar to the seeded example; 44% of prompts copied words from the brief.

**Two consequences.** (i) Showing AI candidates **increases** fixation and **decreases** variety and originality versus no support at all — an argument about *when* to show candidates (after intent forms), not how many. (ii) A judge trained on pooled preference is a homogenizing force by construction — DesignPref showed pooling 20 designers produces a model beating none of them. Optimizing selection toward a pooled target is the mechanism by which distinctiveness is lost, and it is a design choice we can decline.

---

## 5. Deterministic alternatives: how far a no-model gate gets you

### 5.1 The real-world baseline

**WebAIM Million, February 2026** — https://webaim.org/projects/million/ — **(a) annual census**, WAVE against the rendered DOM, **1,000,000 home pages.**

| Metric | Feb 2026 | Feb 2025 | Feb 2024 |
|---|---|---|---|
| Pages with detectable WCAG 2 A/AA failures | **95.9%** | 94.8% | — |
| Avg errors/page | **56.1 (+10.1%)** | 51.0 (−10.3%) | 56.8 |
| Total detected errors | 56,114,377 | 50,960,288 | — |
| Avg elements/page | 1,437 (+22.5%) | 1,257 | 1,173 |

Top six failures = **96% of all detected errors**: **low-contrast text 83.9%** (34 instances/page), missing alt 53.1%, missing form labels 51%, empty links 46.3%, empty buttons 30.6%, missing document language 13.5%.

Two extras worth carrying: pages **with** ARIA averaged **59.1** errors vs **42** without ("the more ARIA attributes present, the more detected errors could be expected"); and the 2025 improvement **reversed in 2026**, tracking a 22.5% jump in page complexity.

WebAIM's caveat: "**Absence of detected errors does not indicate that a page is accessible or conformant.**"

**For a design tool:** of the top six, exactly **one** (contrast) is checkable from a design document with no markup. The expensive ones — focus order (2.4.3), semantic relationships (1.3.1), keyboard (2.1.1) — sit below the detection floor entirely.

### 5.2 How much of WCAG is machine-testable

**The ceiling is structural, not a tooling gap.** ACT Rules Format 1.1 became a **W3C Recommendation on 2026-02-05** (https://www.w3.org/TR/act-rules-format/) and states that when every rule passes, "the accessibility requirement could be satisfied **or further testing is needed**." W3C's *About ACT Rules*: rules check "specific accessibility requirement … rather than testing success criterion 1.3.1 'Info and Relationships' in its entirety," and "ACT Rules are informative — not required for determining conformance." **WCAG-EM 2.0** (W3C Group Note, **2026-07-23**): "**most accessibility checks are not fully automatable**." All **(a), normative.**

Rule distribution shows automation clustering where it is trivial and vanishing where it is not (≈89 W3C-reviewed rules; ≈124 in the Community Group list, 1,132 test cases):

| Guideline | Rules | Distinct SC |
|---|---|---|
| 4.1 Compatible | 15 | 2 |
| 1.3 Adaptable | 14 | 6 |
| 1.1 Text Alternatives | 9 | 1 |
| 1.4 Distinguishable | 8 | 13 |
| 3.3 Input Assistance | **1** | 9 |
| 2.3 Seizures | **0** | 3 |

Coverage numbers, newest first:

| Metric | Value | Date | Source | Label |
|---|---|---|---|---|
| WCAG SC covered by any automated tool | **≈1/6 (~17%)**; median unique violated SC ≤ 2 per tool | **Sept 2025** | Fischer, Lundell & Gamalielsson, *Univ. Access Inf. Soc.* 24(4):3615–3637, [10.1007/s10209-025-01263-x](http://www.diva-portal.org/smash/record.jsf?pid=diva2%3A1999126) | (a) |
| "Traditional tools evaluate at most 50% of compliance criteria" | ≤ 50% | 2026 | *Information & Software Technology*, [S0950584926002041](https://www.sciencedirect.com/science/article/pii/S0950584926002041) — ⚠ paywalled, snippet only | (a) |
| Coverage ≤ 50% of SC; completeness 14–38%; correctness 66–71% | "1 of 2 SC not even analysed; of those analysed only 4 in 10 caught" | 2013 | Vigo, Brown & Conway, W4A '13, [10.1145/2461121.2461124](https://ro.ecu.edu.au/ecuworks2013/236/) | (a) |
| Coverage max 32.4%; completeness 10–59%; correctness avg 70.7%; **inter-tool reliability 1.56–18.32%** | 8 tools | Sept 2017 | Abduganiev, *IJITCS* 9(9), [mecs-press](https://www.mecs-press.org/ijitcs/ijitcs-v9-n9/v9n9-3.html) | (a) |

**The "~30%" figure is measured, but measures something else.** Its real source is the **UK Government Digital Service accessibility tool audit** (Mehmet Duran, **2017-02-24**, results updated 2018-04-13) — a synthetic page with **142–143 injected barriers across 19 categories**, 10→13 tools. https://alphagov.github.io/accessibility-tool-audit/ · https://accessibility.blog.gov.uk/2017/02/24/what-we-found-when-we-tested-tools-on-the-worlds-least-accessible-webpage/ — **(a)**
- Best single tool (SortSite) **40%** definite / 50% incl. needs-review; axe **29%**; WAVE 30%; Google ADT 17%.
- **Union of all 10 tools: 71%. 29% of barriers (42/143) caught by no tool at all.**

That is injected-barrier *recall on one synthetic page*, not SC coverage, and is routinely cited as if it were the latter.

**The vendor number, and why I am downgrading it from my own first draft.** Deque, **2021-03-10**: axe-core finds **57.38%** of issues — 2,000+ audits, 13,000+ page-states, ~300,000 issues, WCAG 2.0/2.1 A+AA. https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/ — **(c) vendor claim with disclosed methodology.** Three problems:
1. It **changes the denominator to issue volume**, and Deque concedes SC-based measurement yields **20–30%** (16 of 50 WCAG 2.1 AA criteria, ~32%).
2. **11.69% of that 57.38% is WCAG 4.1.1 Parsing — a criterion removed from WCAG 2.2 as obsolete.** ~12 pp of the headline rests on a deleted criterion.
3. Deque's devtools page separately claims "up to 80%" with no methodology; [axe-core#4415](https://github.com/dequelabs/axe-core/issues/4415) (Apr 2024) flags the contradiction, unanswered.

Notably, **Level Access's Feb 2026 WCAG-coverage guide gives no percentage at all** — **(b)**. The industry has quietly stopped quantifying.

**Best current estimate for planning: ~17–32% of WCAG success criteria are machine-checkable, covering perhaps 40–57% of real issue volume, with the single largest slice (contrast) being pure arithmetic.**

### 5.3 False positives and false negatives

**The most important 2026 number.** Oyelayo et al. (Concordia), *LLM Based Web Accessibility Repair: An Empirical Study of Detection, Remediation, and Cost*, **2026-05-26**, arXiv:2605.27716. https://arxiv.org/html/2605.27716 — **(a).** 662 HTML pages (331 violation / 331 corrected).

| | axe-core (rule-based) | LLM agent |
|---|---|---|
| F1 (binary detection) | ≈0.65 | ≈0.65 |
| Recall | > 0.93 | > 0.93 |
| **Precision** | **≈0.50** | ≈0.50 |
| Semantic violations F1 | 0.83 (rule-based more reliable, 71% agreement) | — |
| Syntactic detection | 45% | 91% |
| **Layout violations** | **40%** (category **F1 0.48**) | 57% |

Two things fall out. **axe-core's real-world precision is ~0.50**, not the advertised "zero false positives" — that guarantee is achieved by *construction* (ambiguity routed to `incomplete`), trading FP for FN. And **layout is the worst category for both approaches (F1 0.48)** — the exact category a design tool cares about.

Repair side: syntactic validity ≥ 99.7%, compliance improved in 80.2% of instances, but **full resolution only 23.7–25.7%**, and **~30% of patches introduced structural regressions** — "LLMs consistently fail when tasked with enforcing global, document-wide constraints."

**W3C ACT implementation reports** (self-reported, W3C-hosted; Alfa & QualWeb reports dated **Jul 2026**) — **(a):** best-in-class engines are "consistent" on only **25–33 of ≈89** published rules. axe-core 4.10.2: 40 implemented, 28 consistent, 12 partial. **Google Lighthouse is absent from the list entirely** — no published ACT conformance data for the most widely deployed a11y checker in existence. QualWeb attributes its partial results specifically to "rules requiring visual analysis, such as focus visibility and text contrast detection."

**The Alfa-vs-axe accuracy benchmark does not exist publicly** — Siteimprove's rules page lists 117 rules with zero accuracy, FP, or comparison figures.

⚠ **Staleness:** the newest hard precision/FP numbers for general a11y tooling were 2013/2017 until the May 2026 Concordia study. Nobody has published a coverage/completeness/correctness triple on modern axe 4.x / Alfa / Lighthouse.

### 5.4 Contrast maths is contested — and APCA has no validation study

**The critique — (b) advocacy, credible.** Andrew Somers, *The Realities And Myths Of Contrast And Color*, **Smashing Magazine, 2022-09-06**. WCAG 2 maths "do not predict contrast in accordance with human perception, especially with dark color pairs … **less than useful for dark mode**"; fails on light text over saturated colours; **ignores spatial frequency** ("contrast is driven more by spatial frequency than by the difference or ratio between two colors" — so font weight and size dominate, and 4.5:1 is blind to both); origins trace to 1980s standards. APCA docs add: "4.5:1 can be functionally unreadable when a colour is near black," and claim some of the "86% of sites failing" figure reflects incorrect maths rather than real inaccessibility.

**The negative finding: I could not locate any empirical validation study of APCA.** Across `git.apcacontrast.com`, `/documentation/WhyAPCA` and `Myndex/SAPC-APCA` there are **no sample sizes, no methodology, no quantitative results, and no failure table.** APCA cites Bailey & Lovie-Kitchin and Legge on contrast-sensitivity thresholds and claims "decades of peer-reviewed science," but the public evidentiary basis is argument, not measurement. **Label (c)/advocacy, not (a).** The normative artifact is also stale: the ARC Public Beta Draft is dated **2023-03-12**, is explicitly non-W3C, still has "Placeholder" reference entries, and **states no Lc conformance thresholds.**

**WCAG 3 status, 2026 — and this corrects my own first draft. (a) primary.** [WCAG 3.0 Working Draft, **2026-03-03**](https://www.w3.org/TR/wcag-3.0/): 12 guidelines; **APCA is not mentioned anywhere**; there is **no text-contrast requirement with a specified algorithm.** The three contrast requirements present (focus indicator, pointer, graphical object) are all at "Developing" status and all still phrased as WCAG-2-style "minimum contrast ratio test." WAI confirms WCAG 3 "is not expected to be a completed W3C Standard for a few more years," and **Bronze/Silver/Gold is gone** from the current conformance description. Third-party pages claiming "174 Outcomes" and Bronze/Silver/Gold are unreliable.

**Independent vision science agrees WCAG 2 is wrong — and reaches for CAM16, not APCA. (a) peer-reviewed.** Limpisathian & Cox, *Evolving CAM16-UCS for Modular Accessible Perceptibility*, **IEEE VIS 2025, 2025-11-01**, [10.1109/vis60296.2025.00082](https://api.openalex.org/works/doi:10.1109/vis60296.2025.00082): "Standards like the WCAG2 contrast ratio … are **increasingly misapplied as oversimplified and misunderstood shortcuts**." Their MAP model augments **CAM16-UCS** with CAM16 CCz to model **simultaneous contrast**. APCA is not discussed. **The criticism of WCAG 2 is credible and converging; APCA's claim to be the successor is not.**

Adjacent and useful: Lalitha, *Perceptually-Minimal Color Optimization for Web Accessibility*, arXiv, **2025-12-04** — automated hue-preserving repair resolves **77.22%** of contrast violations with **88.51%** of corrections imperceptible — **(a).** And Laryshkin & Zelenova, **2026-04-14** — glass-morphism / "liquid glass" UI makes contrast a *dynamic* property, so it "complicates compliance" and stops being statically checkable — **(a).** Directly relevant to our glass-morphism ui-kit.

**Practical consequence:** a contrast gate is deterministic but its threshold is a contested normative choice, especially for dark mode and especially behind translucency. Ship the number, cite the standard version, do not present it as ground truth about readability.

### 5.5 Rendered-layout defects — the strongest numbers in §5

The pattern is consistent and important: **give a checker a reference to diff against and it beats humans; ask it to judge quality in the abstract and it has nothing to say.**

| Tool | Metric | Value | Scale | Date |
|---|---|---|---|---|
| **GVT** (Moran et al., ICSE 2018, [arXiv:1802.04732](https://ar5iv.labs.arxiv.org/abs/1802.04732)) | detection precision / classification precision / recall | **99.4% / 98.4% / 96.5%** | 200 injected violations, 100 screens, 8 Play apps; 22 s/screen-pair | Feb 2018 |
| **GVT vs humans, same task** | precision / recall | **~60% / ~50%** | **10 Android devs, 5+ yrs exp** | 2018 |
| GVT industrial deployment | users | 1,000+ designers/devs at Huawei | — | 2018 (b) |
| **UIS-Hunter** ("Don't Do That!", ICSE 2021) | precision / recall vs Material Design guidelines | **0.81 / 0.90** | **60,756 UIs across 9,286 apps** | 2021 |
| **OwlEye** ([arXiv:2009.01417](https://arxiv.org/abs/2009.01417), ASE 2020) | precision / recall / localization accuracy | **85% / 84% / 90%** | 4,470 hand-labelled buggy screenshots | Sep 2020 |
| **Nighthawk** ([arXiv:2205.13945](https://arxiv.org/abs/2205.13945), TSE) | detection P/R; **localization AP/AR** | 0.84 / 0.84; **0.59 / 0.60** | auto-generated training data | May 2022 |
| **MotorEase** ([arXiv:2403.13690](https://arxiv.org/abs/2403.13690), ICSE 2024) | accuracy / FP rate — touch-target size, icon spacing, expanding sections, persistent elements | **~90% / < 9%** | 555 annotated violations, 1,599 screens, 70 apps | Mar 2024 |

All **(a).**

**Read GVT carefully — it is the key structural finding.** 99.4% precision is achievable only because GVT diffs an implementation *against a mockup*. Humans doing the identical task hit ~60%/50%. **Deterministic checking is superhuman at conformance-to-a-reference and mute about whether the reference is any good.** Caveats: GVT's numbers come from *synthetically injected* violations, and per-type performance degraded specifically on **font-style and font-colour** violations "due to insufficient perturbation magnitude."

Nighthawk's split is the second shape: **detection 0.84 but localization AP only 0.59.** Knowing something is wrong is much cheaper than knowing where — the same asymmetry as AesEval-Bench's IoU 0.199 and A3's mAP 0.283.

OwlEye/Nighthawk are trained CNNs, not rules, so they belong in "cheap specialized detector." **In our own product these defects are cheaper still: we own the scene graph, so text overflow, clipping, occlusion and off-canvas geometry are exact queries on our own data, not inferences from a bitmap.** OwlEye's 85/84 is what you get when you must look at a picture.

**Visual regression testing:** no measured study of pixel-diff bug-catch fraction or flake rate found. Vendor claims exist (Applitools "99.9999% accuracy") with no reachable methodology — **(c), unsubstantiated.**

### 5.6 Computational aesthetics metrics

⚠ **All of this predates 2026. Newest validated metric study: 2020. Core numbers: 2013–2015.**

| Study | Metrics | Explained variance | N | Date |
|---|---|---|---|---|
| **Reinecke et al., CHI 2013** — *Predicting Users' First Impressions of Website Aesthetics…* [10.1145/2470654.2481281](https://dl.acm.org/doi/10.1145/2470654.2481281) | computed colourfulness; computed visual complexity | colourfulness model **R² = .78**; complexity model **R² = .65**; combined with demographics → **~50% of variance in appeal** rated after **500 ms** | **450 websites, 548 raters** | Apr 2013 |
| **Miniukovich & De Angeli, AVI 2014** — *Quantification of Interface Visual Complexity* [10.1145/2598153.2598173](https://dl.acm.org/doi/10.1145/2598153.2598173) | complexity metric suite | **51% of aesthetics ratings, 50% of complexity ratings** | **140 webpage screenshots** | Jun 2014 |
| **Miniukovich & De Angeli, CHI 2015** — *Computation of Interface Aesthetics* [10.1145/2702123.2702575](https://dl.acm.org/doi/abs/10.1145/2702123.2702575) | **8 metrics** incl. visual clutter, colour range, symmetry | **up to 49%** of webpage aesthetics variance; **up to 32%** of iPhone-app aesthetics, and only *with* app genre as a covariate | **62 webpages, 53 iPhone apps** | Apr 2015 |
| **Purchase, Hamer, Jamieson** — *Investigating objective measures of web page aesthetics and usability* [eprints.gla.ac.uk/54578](https://eprints.gla.ac.uk/54578/) | Ngo-style layout metrics | "aesthetic appeal (**but not perceived usability**) was captured by a metric that considered the placement of all objects"; **image placement** the strong predictor | — | 2011 |
| **Ngo, Teo & Byrne** — *Modelling interface aesthetics* — the canonical **14 measures** (balance, equilibrium, symmetry, sequence, cohesion, unity, proportion, simplicity, density, regularity, economy, homogeneity, rhythm, order & complexity) | — | **No study I could find validates the 14 measures individually against human ratings with reported coefficients.** Later work re-validates *suites*, not Ngo's originals | — | 2000–03 |

All **(a).**

**The honest read: the ceiling is ~50% of variance in first-impression aesthetic ratings**, achieved by exactly two dimensions — **visual complexity and colourfulness** — on desktop web screenshots, in 2013–2015, at 500 ms exposure. Mobile-app aesthetics falls to **32%, and only with genre as a covariate.** The Ngo alignment/balance/symmetry family — which is what a "layout lint" would naturally implement — has **no published per-measure validation against human judgment.**

And note what R² ≈ 0.50 *is*: a population-level prediction of average first-impression ratings, not a per-artifact verdict. It cannot tell you whether *this* screen is good.

**Optical vs mathematical alignment: no research exists.** Every source treating optical alignment as a principle asserts it without citation. **This is craft knowledge with no measured perceptual literature behind it** — neither rule-checkable today nor model-verifiable against a ground truth.

**Spacing-scale conformance and design-token linting: no academic evaluation at all.** Closest measured proxies are UIS-Hunter (guideline conformance, 0.81/0.90) and MotorEase's icon-spacing check (~90% / < 9% FP).

### 5.7 "A deterministic gate catches X% of what humans flag"

No study frames it that way. Three usable proxies:

1. **Layout category F1 = 0.48** for both axe-core and an LLM agent against human-labelled violations (Concordia, **May 2026**) — the closest direct measurement. **(a)**
2. **Union of 10 tools = 71%; 29% caught by none** on injected barriers (GDS 2017). **(a)**
3. **UI-Bench** (§1.11): its authors chose **expert pairwise comparison over any automated metric** for design quality — an implicit verdict that no deterministic gate was adequate for *ordering*. **(a)**

### 5.8 What a deterministic gate can and cannot catch

**Can, with near-perfect reliability, because we own the scene graph and the rendered output:**
- contrast ratios per text run — the highest-volume real failure in the world (83.9% of pages)
- touch-target and hit-area minimum sizes (MotorEase ~90% / < 9% FP even from screenshots; exact for us)
- text overflow, clipping, truncation, off-canvas geometry, element occlusion/overlap
- spacing-scale and type-scale conformance — does every gap and size come from the declared scale
- alignment *arithmetic*: shared edges, centres, grid conformance (whether a difference exists — not whether it is correct)
- design-token conformance: are all colours, radii, shadows drawn from the system
- structural validity: nesting legality, orphaned nodes, illegal parenting
- responsive integrity: does the layout survive declared breakpoints without overflow
- machine-checkable WCAG A/AA criteria — ~17–32% of criteria, ~40–57% of real issue volume
- cross-screen consistency as *identity checks*: same component, same token, same spacing across screens
- near-duplicate / diversity detection among candidates (perceptual hashing, layout-tree distance) — no judgment required
- conformance to a *given reference*: GVT's 99.4% precision / 96.5% recall, versus ~60%/50% for experienced humans

**Cannot, at all:**
- whether the design is good
- whether the hierarchy communicates the *intended* priority
- whether the typographic pairing works
- whether the visual tone matches the brief
- whether a deliberate asymmetry is confident or clumsy
- whether an optical adjustment is the *right* adjustment (no measured perceptual literature exists on either side)
- whether the copy and the layout agree
- the ~68–83% of WCAG criteria needing judgment, and every usability question
- contrast behind translucency, where the property is dynamic

**The gate is a floor, not an ordering.** Near-certain about "this candidate is broken"; silent about which of two unbroken candidates is better. That maps exactly onto the product decision: a filter, never a ranker.

---

## 6. Human-in-the-loop: what shipping products do

**Method caveat:** this section is weaker-sourced than §1–5 by nature. Product behaviour is mostly observable rather than published, and searching for it surfaces heavy SEO content I have refused to treat as evidence. Two specific fabrications encountered and excluded: a **"Figma AI Grid"** feature (referenced by multiple 2026 blog posts; absent from Config 2026 announcements, which covered Code Layers, Figma Motion, Shader Effects, Generative Plugins, Weave and an enhanced AI agent) and **Google Stitch's "up to 50 design variations"** (SEO-only; stitch.withgoogle.com returned no substantive content, Google's announcement URL 404s). Neither is cited below.

### 6.1 The structural pattern

**Image generators show ~4 candidates. UI/code generators show 1. Nobody claims quality ordering.**

| Product | Candidates | Ranked / auto-picked? | Label |
|---|---|---|---|
| Midjourney | 4 (2×2 grid, U1–U4 / V1–V4) | No — user picks | (b) |
| Adobe Firefly text-to-image | 4 default, grid | No | (c) |
| DALL·E | **4 → 2 → 1** over time | No | (b) |
| Vercel v0 (2023 launch) | 3 (v0-0, v0-1, v0-2) | No | (b), see caveat |
| Vercel v0 (current) | 1 app, versions over time | No | inference from product UX |
| Figma First Draft | 1 design | No | (a) vendor blog |
| Lovable, Bolt.new, Claude Artifacts, ChatGPT canvas, Onlook, Tempo, Readdy | 1, iterate via versions | No | inference from product UX |
| Magic Patterns, Subframe, Polymet | "multiple" — user prompts for N | No | (c), no fixed N documented |

**Figma First Draft** (https://www.figma.com/blog/figma-ai-first-draft/, **2024-09-24**) — **(a) primary vendor source.** The AI "selects, arranges, and customizes design system components based on these inputs, creating **a** starting point for designs." Singular. The post says nothing about candidate counts or ranking. What users choose among is **four component libraries** and theme thumbnails — choice over *input configuration*, not over *generated candidates*. That this is deliberate is my inference from silence.

**The DALL·E collapse** is the most informative single data point — **(b), no official rationale found.** OpenAI's product went 4 → 2 → 1 images per prompt during late 2023, documented by users at the time (https://community.openai.com/t/has-anyone-noticed-now-only-1-image-generated-per-prompt/500313, https://www.reddit.com/r/ChatGPTPro/comments/17hszuu/dalle_3_model_only_generates_2_images_now_down/). The obvious reading — candidate count is a hedge against per-sample variance, spent down as quality rises — is **my inference, not a documented claim.**

**v0's 3 variations** — practitioner guides describe three labelled variations per prompt, but the launch post (https://vercel.com/blog/announcing-v0-generative-ui, 2023-10-11) only says "Select an iteration and keep editing in v0" and states no count. **I could not find primary documentation of the count or the change.** 2026 guides asserting 3-is-current are likely describing stale behaviour.

### 6.2 Where multi-candidate comparison *is* the product

- **WebDev Arena** (LMArena), launched **Dec 2024**: 2 models generate web apps, community votes, Bradley-Terry. **80,000+ votes.** https://arena.ai/blog/webdev-arena — **(a)** on vote volume, **(c)** on meaningfulness: the blog contains **no validation of the resulting scores against any external quality measure.** The ranking is defined entirely by the votes.
- **Design Arena** — https://www.designarena.ai/leaderboard — blind head-to-head tournaments (websites, UI components, games, dataviz), Bradley-Terry. One secondary source cites 22,250 voters; tournament structure not confirmable from the site.
- **UI-Bench** (§1.11): 4,047 blinded pairwise matches, **human experts**, TrueSkill.

### 6.3 Published retrospectives on automated ranking failing

**I found no engineering blog or product postmortem** on failed automated ranking of design candidates. But the academic result exists and is stronger than a blog post would be — see §7.2: **Apple measured that training a UI generator on human rankings made it worse than its own untrained baseline.**

### 6.4 How many options to show

**Choice overload is largely a null result at the magnitudes we care about.**

**Scheibehenne, Greifeneder & Todd (2010), "Can there ever be too many options? A meta-analytic review of choice overload," *Journal of Consumer Research* 37(3):409–425.** https://doi.org/10.1086/651235 · https://academic.oup.com/jcr/article/37/3/409/1796521 — **(a), the strongest single result in this literature.**
- **63 conditions from 50 experiments; N = 5,036.**
- **"Mean effect size of virtually zero"** with considerable between-study variance.
- "While further analyses indicated several potentially important **preconditions** for choice overload, **no sufficient conditions could be identified.**"

The often-quoted d ≈ 0.02 is not in the abstract and I could not extract it.

**Iyengar & Lepper (2000), "When choice is demotivating," *JPSP* 79(6):995.** https://psycnet.apa.org/doi/10.1037/0022-3514.79.6.995 — **(a).** Verbatim: people are more likely to purchase "when offered a limited array of **6** choices rather than a more extensive array of **24 or 30** choices." **The famous 30%-vs-3% purchase figures I could not verify from a primary source — treat those percentages as folklore.**

**Chernev, Böckenholt & Goodman (2015), "Choice overload: a conceptual review and meta-analysis," *JCP* 25(2):333–358.** https://chernev.com/wp-content/uploads/2017/02/ChoiceOverload_JCP_2015.pdf — **(a).** **99 observations, N = 7,202.** Four moderators: choice-set complexity, decision-task difficulty, preference uncertainty, decision goal. Per-moderator effect sizes not extracted. Consistent with Scheibehenne.

Also: Dean, Ravindran & Stoye, "A Better Test of Choice Overload," arXiv:2212.03931 (Dec 2022) — methodological critique arguing prior evidence is weaker than believed. And a contrary AI-specific finding: "Decisions with ChatGPT: Reexamining choice overload in ChatGPT recommendations," *J. Retailing and Consumer Services* (2023), five experiments, reporting people respond **positively** to as many as **60** recommendation options — **(a) but snippet-only, 403'd; verify before relying on it.**

**Parallel exploration produces better outcomes.** **Dow, Glassco, Kass, Schwarz, Schwartz & Klemmer (2010), "Parallel prototyping leads to better design results, more divergence, and increased self-efficacy," *ACM TOCHI* 17(4).** https://dl.acm.org/doi/10.1145/1879831.1879836 — **(a).** Novice designers made web ads either in parallel (multiple prototypes, then feedback) or in series. Ads from the parallel condition "significantly outperformed" the serial condition on **click-through data and expert ratings**; a chapter version adds parallel won on "all performance measures: click-through rates, time spent on the target client website." ⚠ **I could not extract N, prototype counts, or effect sizes** — every copy is paywalled or dead-linked. Note it manipulates *when feedback arrives*, not how many options are shown at once, so it is indirect evidence for a candidate grid.

**The finding that should actually shape the UX** is §4.6's fixation result: showing AI candidates increased fixation (+0.32, BF = 124) and reduced variety (−0.29) and originality (−0.03, BF = 35) versus no support at all.

**Explicit gap, and a big one:** **no study — 2023 through 2026 — directly measures user outcomes as a function of the number of AI design candidates shown (1 vs 3 vs 5 vs 10).** Nothing on code-completion candidate counts either. **Whatever N we pick is unjustifiable by citation.** What the literature *does* rule out is a fear of choice overload at N = 3–5; what it warns about is showing candidates before intent forms.

---

## 7. Reward models and preference data

### 7.1 Image-preference reward models — the data cost

| Model | Org / date | Training data | Accuracy |
|---|---|---|---|
| **ImageReward** | Tsinghua/THUDM, NeurIPS 2023, arXiv:2304.05977 | 137k expert comparisons | 61.1% Pick-a-Pic test; 74.0% HPD v2 |
| **PickScore / Pick-a-Pic** | Kirstain et al., May 2023, arXiv:2305.01569 | 583,747 train examples, 37,523 prompts, 4,375 users; v2 > 1M | **70.5 ± 0.14%** |
| **HPSv2 / HPD v2** | CUHK, Jun 2023, arXiv:2306.09341 | 798,090 preference choices, 433,760 images | 83.3% on HPD v2 |
| **HPSv3 / HPDv3** | MizzenAI et al., ICCV 2025, arXiv:2508.03789 | **1.08M pairs / 1.17M pairwise annotations** | see §3.6 |
| **RichHF-18K / RAHF** | Liang, He, Li, … Navalpakkam (Google Research), CVPR 2024, arXiv:2312.10240 | 18,000 images | predictive numbers not extracted |
| **VisionReward** | THUDM, arXiv:2412.21059, Dec 2024 | hierarchical checklist → interpretable linear dimensions | **+17.2%** preference-prediction accuracy over VideoScore; **+31.6%** pairwise win rate downstream |

All **(a).** RichHF-18K matters for its *annotation schema* more than its scores: regional heatmaps marking implausible **and** misaligned areas, word-level prompt annotation of missing/misrepresented elements, plus 4 fine-grained scores — rich structured feedback rather than a scalar. It generalized to Muse, a generator outside the training set. VisionReward is the rubric idea baked into a trained model.

### 7.2 Design/UI-specific preference models — and the ranking result

Covered with numbers in §1.2 (DesignPref), §1.4 (DesignSense), §1.11 (UIClip, UICrit). The remaining piece is the one that most constrains our architecture:

**Improving User Interface Generation Models from Designer Feedback** — Jason Wu, Amanda Swearngin, Arun Krishna Vajjala, Alan Leung, Jeffrey Nichols, Titus Barik (Apple). arXiv:2509.16779, **2025-09-20**, **CHI 2026**. https://arxiv.org/html/2509.16779v1 — **(a).**

Four feedback interfaces: **Ranking** (binary A/B — the RLHF baseline), **Commenting**, **Sketching**, **Revising** (direct edits in Sketch). Scale: **21 professional designers**, **~1,500 annotations** (1,063 rankings, 181 sketches, 152 comments, 64 revisions), **~6,400 UI designs generated**, quality via **695 ratings from 6 HCI researchers.**

Agreement between independent researcher assessment and designer-preferred output:

| Revision | Sketching | Commenting | **Ranking** |
|---|---|---|---|
| **76.1%** | 63.6% | 57.3% | **49.2% ≈ chance** |

Downstream model Elo (Qwen2.5-Coder 32B base):

| Qwen3-Coder + Sketch | Qwen2.5-Coder + Sketch | Base Qwen2.5-Coder | **Qwen2.5-Coder + Ranking** |
|---|---|---|---|
| ~1,120 (beat GPT-5) | ~1,050 | ~950 | **~900 — worse than baseline** |

Authors, verbatim: rubric-guided ratings and rankings "led to noisy learning signals"; ranking forces designers to **"choose between two flawed options, each with different strengths and weaknesses,"** which "reduces their nuanced expertise to coarse labels."

**This is the single most actionable result in the document.** Ranking feedback on UI designs carries agreement indistinguishable from chance, and training on it *degraded* the generator below its own baseline. Structured edits carry signal; A/B picks carry noise. **It also means the cheap data a selection UI would naturally collect is the least useful kind.**

### 7.3 How much data

**Scaling Laws for Reward Model Overoptimization** — Gao, Schulman & Hilton (OpenAI). arXiv:2210.10760, **2022-10-19**. https://ar5iv.labs.arxiv.org/html/2210.10760 — **(a), text domain, synthetic gold-RM setup.**

> "For all RM sizes, we observe that for amounts of data less than around **2,000 comparisons**, there is very little improvement over near-chance loss."

Also: "running 4 epochs instead of 1 yields no change in gold score whatsoever, whereas 1 epoch of 4 times as much data performs substantially better" — data volume dominates repetition.

**Explicit gap:** none of ImageReward / PickScore / HPSv2 / HPSv3 publishes a preference-pairs → accuracy curve. **~2,000 comparisons is the only published floor, and it is out-of-domain.** The observed in-domain working scales are more encouraging: TASTE 9,600 ratings → 0.611; DesignSense 10,235 pairs → +54.6% Macro F1; **VAB: 2,000 expert examples make a 35B model ≈ a 397B one**; **DesignPref: 360 examples per designer → 60.16%, beating 7,200 pooled.** A *personal* preference signal appears to need hundreds of examples, not hundreds of thousands.

### 7.4 Transfer

Answered in §3.6: 10–20 point drops off home benchmark across all four T2I reward models; ImageReward 74.0% → 58.6%; plus DesignSense's explicit finding that T2I preference models do not generalize to layout, "where the spatial arrangement of identical elements determines quality." **Assume no usable transfer into UI/graphic design. Any design reward model we want must be trained on design data we collect.**

---

## 8. The fork, answered

### 8.1 Should automated selection be in the product path?

**No — not as a quality ordering, and not as anything the user cannot see and override.**

The reasoning is not "models are bad at vision." It is five measured facts that compound:

1. **The judging failure is specifically in our regime.** ~90–93% pairwise accuracy on far-apart UI pairs; **~50% on close ones** (MLLM as a UI Judge, Oct 2025). Corroborated perceptually: "VLMs are more reliable when stimulus differences are clearly expressed" (Mar 2026). Selecting among candidates from one generator on one prompt is the close-pair regime by construction.
2. **The target is only weakly inter-subjective.** 20 professional designers agree at **α = 0.248 / 62.4%** (DesignPref). Pooled preference models beat no individual designer (57.45% vs 60.16% personalized on 1/20th the data). A ranking cannot be more reliable than the thing it ranks toward.
3. **Frontier judges are at or near the floor across every design domain measured.** VAB 26.5% vs 68.9% experts; AeSlides GPT-5.2 QWK 0.19 vs ICC 0.70; DesignPref 53.65–57.70% vs 62.4%; DesignSense "fail catastrophically"; AesEval-Bench 72.5% on *deliberately injected* defects with IoU 0.199 localization; PosterReward 40–53% baseline; WebDevJudge 66–70% vs ~85%. Off-the-shelf GPT-5 correlates ρ ≈ 0.43–0.48 with human UI/UX ratings (PerceptUI). Where a judge looks better the task is easier than ours — aggregated crowd means over 30 items, or fidelity to a supplied reference.
4. **Half the apparent skill is position artifact.** WiserUI-Bench, Jun 2026: GPT-5.1 ~60% AA → 33–37% CA against a 25% baseline; o1 at 11.56% is answering by position. Measuring only average accuracy overestimates a judge by ~2×. And in the design domain GPT-5.2 was measured **scoring its own generations highly despite element collisions.**
5. **The realistic payoff is small even when it works.** A purpose-built, in-domain, human-annotated design reward model doing exactly best-of-N buys **+3.6%** (DesignSense) — against verifier-hacking risk measured at +10% aesthetic for −2% alignment in the same run (Ma et al.).

**And the natural fallback is closed off.** Ranking feedback on UI designs: **49.2% agreement — chance** — and training on it made Apple's generator **worse than its untrained baseline** (Elo ~900 vs ~950).

**Plus the distinctiveness cost is now measured, not speculated.** Aesthetic alignment drops unconventional-instruction-following from **96.5% to 38.1%** (F1 0.972 → 0.541); *The Scream* scores 5.23 where generic AI output scores 10–15. The mechanism is typicality bias inherited from raters who prefer the prototypical. A pooled aesthetic ranker is a machine for suppressing exactly the thing that would make our output worth looking at.

`R-JUDGE-LIMIT` therefore **holds and strengthens.** The correction to how it is stated: TASTE tested no closed frontier judge, so TASTE alone never licensed the general claim. The general claim is licensed now, by DesignPref, DesignSense, AeSlides, VAB and WebDevJudge, which did test them.

### 8.2 What the product should do instead

- **Deterministic gate as a hard filter, not a ranker.** Contrast, touch targets, overflow/clipping/occlusion, spacing- and type-scale conformance, token conformance, alignment arithmetic, structural validity, responsive integrity, machine-checkable WCAG. We own the scene graph, so these are exact queries rather than inferences from a bitmap — better than OwlEye's 85/84 on screenshots, and in the same category as GVT's 99.4%/96.5% (which beats humans at ~60%/50%). This catches the majority of real failures — 83.9% of pages fail contrast alone — and orders nothing.
- **Show several candidates and let the human choose.** No evidence supports fearing 3–5 options (Scheibehenne: 50 experiments, N = 5,036, mean effect ≈ zero). No evidence tells us the right N either — say so internally rather than inventing a rationale.
- **Order by something honest.** Recency, generation seed, or an explicitly-labelled *diversity* arrangement (most-different-first, via perceptual hash or layout-tree distance — deterministic, no judgment). Never by predicted quality. No badge, no "recommended," no silent reordering.
- **Attach no quality claim to the ordering anywhere** — not in UI copy, docs, or marketing.
- **A model may filter, never rank.** If used at all, restrict it to near-objective catches the gate cannot express ("the headline is unreadable against this image," "this candidate ignored a stated requirement"), pairwise-only, both orders, inconsistent verdicts discarded, blind-ablation control reported. Do **not** build an agentic or dynamic rubric pipeline — measured as a 6–27 pp regression across two studies. Do **not** show the judge more than two items — seven collapsed to 100% order flips.
- **Give the judge more than a screenshot** if we use one. Image-only costs 3–9 pp vs code-only; code+render wins.
- **Collect feedback as edits, not picks.** Apple's hierarchy — Revision 76.1% > Sketching 63.6% > Commenting 57.3% > Ranking 49.2% — says telemetry should capture what the user *changed*, not which one they clicked. That is also the only data that could support a personalized model later.
- **If a preference model ever ships, personalize it.** 360 examples per designer beat 7,200 pooled. Per-user is cheaper, better, and the only version that does not homogenize.
- **Show candidates after intent, not before.** Fixation +0.32 (BF = 124), variety −0.29, originality −0.03 (BF = 35) versus no AI support.
- **Never optimize generation against a single visual verifier.** +10% aesthetic bought −2% alignment in the same run; verifier ensembles lost to a single good verifier on compositional tasks; reference-free judging "rewarded clean-but-wrong outputs."

### 8.3 What would have to be true to change the answer

Each measured on our own frozen candidate pairs, not borrowed from a paper:

1. **Measure the designer panel's internal agreement BEFORE measuring any judge.** This is the cheapest experiment in the program and it can invalidate the whole judge branch on its own. If our panel agrees with each other at DesignPref's ~62%, then a judge at 70% is not "70% accurate" — the task is misframed and selection must be personal, not global.
2. **Order-consistent agreement, not average agreement.** A pinned judge reaching **≥ 75% swap-consistent** agreement with panel majority on ~200 frozen Glaze candidate pairs, with a blind-ablation gap showing the signal is visual. The bar must be stated in CA terms or we will fool ourselves by ~2×.
3. **Hold up specifically on *near* pairs.** Report accuracy stratified by human score gap. A judge that is 90% on far pairs and 50% on near pairs is the published state of the art and is useless for selection. Only near-pair performance counts.
4. **In-domain trained head, not a prompted judge.** Nine independent 2026 results say the specialist wins (VisJudge 0.687 vs GPT-5 0.428; A3 0.880 vs 0.772; PerceptUI 0.658 vs 0.429; DesignSense +54.6%; TASTE 0.611 vs 0.543; VAB 2,000 examples ≈ 397B model). A head trained on Glaze designer annotations clearing the panel-majority bar would justify a *filter*; only a personalized version would justify an ordering.
5. **A demonstrated user-visible win.** Even a working in-domain judge buys ~+3.6%. It must show up as a measurable improvement in what users keep and ship, in an A/B against diversity-ordering, before it earns a place in the path.
6. **No distinctiveness regression.** Any selection mechanism must be shown not to narrow output diversity — measured with the distributional metrics the homogenization literature uses (effective support radius, diversity index, effective dimension), against an unranked control.

Until (1) and (2) are measured on our own data, the honest product is: deterministic gates, several candidates, human choice, no quality claim.

---

## 9. What I could not find out

Stated plainly, because these are where the recommendation rests on inference.

- **No 2026 general visual-acuity replication.** BlindTest (58.07% average, Claude 3.5 Sonnet 77.84%) is 2024. ClockBench (2026) suggests the class of failure persists — best frontier model 24 pp below human — but nobody has re-run BlindTest on GPT-5.x / Claude 4.x–5 / Gemini 3.x. **This is the most likely place my conclusion could be out of date.**
- **No measured evaluation of Gemini 3.x on design or aesthetic judgment.** The newest Gemini in any study is 2.5 Pro, and it is repeatedly the *weakest* frontier model on aesthetic tasks (AesEval-Bench 0.6368; HCII κ_BP < 0.42) — worth knowing and worth not over-generalizing from two studies.
- **No targeted probe of spacing, kerning, x-height, line-length, or optical-vs-mathematical alignment discrimination in VLMs.** And **no perceptual literature on optical alignment at all**, in models or humans — it is uncited craft knowledge.
- **No measured density/verbosity analogue for design judges** — whether a visual judge prefers busier layouts. Nearest evidence (text length bias +0.6–0.75; informativeness bias) points that way without measuring it on designs.
- **No study on JPEG artifacts, watermarks, cropping, aspect ratio, or screenshot chrome** as confounds in multimodal judging. Only MM-JudgeBias's general "instability under semantically irrelevant perturbations" and CharXiv's up-to-34.5% stress-test degradation.
- **No proper calibration analysis (ECE, reliability diagrams) of 1–10 design scores.** Only mid-scale clumping, 32–38% exact-score agreement, and the pointwise-vs-pairwise gap.
- **No clean CoT-vs-no-CoT ablation for visual design judging.** The evidence is indirect and points both ways depending on whether the sub-task has a computable answer.
- **No study measuring user outcomes as a function of the number of AI design candidates shown.** Nothing on 1 vs 3 vs 5 vs 10; nothing on code-completion candidate counts. Any N is uncited.
- **No human-judged best-of-N lift for UI/design candidates** beyond DesignSense's +3.6%.
- **No multimodal replication of "panels have correlated errors."** Nine Judges is text-only; matters if we ever consider a jury.
- **No cross-screen-consistency judging benchmark** beyond MuirBench's general 68% multi-image ceiling.
- **No study measures VLM-judge agreement on web/UI visual aesthetics *in isolation* against a *reported human-human baseline*.** WebDevJudge has the baseline but bundles function with visuals; MLLM-as-UI-Judge and HCII 2026 isolate aesthetics but report no human baseline. **This is the gap most relevant to our decision, and it is precisely the gap our own judge-feasibility probe would fill.**
- **No independent, non-vendor number for automated WCAG coverage.** 57.38% is Deque's own, with ~12 pp resting on a criterion deleted from WCAG 2.2; W3C publishes no overall tally; Level Access's Feb 2026 guide gives no percentage.
- **No empirical validation study of APCA exists**, and **WCAG 3.0 (WD 2026-03-03) contains no APCA and no specified contrast algorithm.** Independent vision science (IEEE VIS 2025) agrees WCAG 2 is wrong but reaches for CAM16-UCS instead.
- **No public Alfa-vs-axe accuracy benchmark**, and **no measured study of visual-regression/pixel-diff bug-catch fraction or flake rate** — only unsubstantiated vendor accuracy claims. **Google Lighthouse has no published ACT conformance data at all.**
- **Effect sizes I could not retrieve** (paywalls, dead links, unparseable PDFs), so these are named-but-unquantified: Dow et al. 2010 (N, conditions, effect sizes); Chernev et al. 2015 per-moderator effects; Scheibehenne 2010's exact d; RichHF-18K predictive numbers; UXBench's human-alignment numbers; MM-JudgeBias per-model tables; UIClip's exact agreement percentages; DesignSense's annotator count; AeSlides' n slides and n annotators; Design2Code's per-metric correlation table; Ngo's 14 measures (never validated per-measure).
- **Version discrepancies I could not resolve:** WebDevJudge's best-judge figure (66.06% v1 vs 70.34% v2) and small differences between two readings of WiserUI-Bench v5's table. Both are reported as ranges above.
- **Several 2026 benchmarks assert human alignment without publishing it** and are excluded as evidence: PosterIQ (~92%, zero methodology, no sample size, no rater count), Cookie-Bench ("aligns closely with expert human ratings," no coefficients), WebCompass (grades aesthetic quality, no human validation), GEBench (r = 0.9892 pooled across quality tiers — a textbook between-group aggregation artifact, and unverifiable in the fetched content), Paper2Web, Paper2Poster.
- **Product behaviour is mostly inference.** Vendors do not publish candidate counts or ranking policy. The DALL·E 4 → 2 → 1 trajectory is user-documented with no official rationale; my reading of *why* is inference. Two widely-repeated "facts" — a Figma AI Grid, and Stitch's 50 variations — appear to be SEO fabrications and are excluded.

---

## Sources

**Design / UI / layout judging (core evidence)**
- TASTE: A Designer-Annotated Multi-Dimensional Preference Dataset for AI-Generated Graphic Design — Zhu, Hirsch, Minetti, Nulty, Mehta, 2026-05-20 — https://arxiv.org/abs/2605.20731
- DesignPref: Capturing Personal Preferences in Visual Design Generation — Peng, Bigham (CMU), Wu (Apple), 2025-11-25 — https://arxiv.org/html/2511.20513v1
- DesignSense: A Human Preference Dataset and Reward Modeling Framework for Graphic Layout Generation — Gopal et al. (Adobe), 2026-02-26 — https://arxiv.org/abs/2602.23438
- Visual Aesthetic Benchmark: Can Frontier Models Judge Beauty? — Feng, Li, Liu et al., 2026-05-12 — https://arxiv.org/abs/2605.12684
- AeSlides: Incentivizing Aesthetic Layout in LLM-Based Slide Generation via Verifiable Rewards — Pan, Hu, Huang et al. (BIT / Zhipu AI), 2026-04-21 — https://arxiv.org/html/2604.22840v1
- Can Vision–Language Models Assess Graphic Design Aesthetics? (AesEval-Bench) — An, Sun, Huang et al. (PKU / MSRA), 2026-03-01 — https://arxiv.org/html/2603.01083
- WebDevJudge: Evaluating (M)LLMs as Critiques for Web Development Quality — Li, Zheng, Huang et al. (Tencent AI Lab / HKUST / NTU), v1 2025-10-21, v2 2026-03-02, ICLR 2026 Oral — https://arxiv.org/abs/2510.18560
- Do MLLMs Capture How Interfaces Guide User Behavior? (WiserUI-Bench) — Jeon, Kim, Yoon et al. (Yonsei / SNU), v5 2026-06-04 — https://arxiv.org/html/2505.05026v5 · https://huggingface.co/datasets/jeochris/WiserUI-Bench
- MLLM as a UI Judge — Luera, Rossi, Dernoncourt et al. (Adobe Research), 2025-10-09 — https://arxiv.org/abs/2510.08783
- PosterReward: Unlocking Accurate Evaluation for High-Quality Graphic Design Generation — Lai, Chen, Gao et al., CVPR 2026, 2026-02-23 — https://arxiv.org/abs/2603.29855
- PerceptUI: LLM Agents as Human-Aligned Synthetic Users for UI/UX Evaluation — Bougie, Ye, Marconi, Watanabe (Woven by Toyota), 2026-06-04 — https://arxiv.org/html/2606.05697v1
- FlowEval: Reference-based Evaluation of Generated User Interfaces — Wu (Purdue), Vaithilingam, Schoop, Nichols, Barik (Apple), 2026-05-05 — https://arxiv.org/html/2605.04165v1
- WebVR: Benchmarking Multimodal LLMs for WebPage Recreation from Videos via Human-Aligned Visual Rubrics — 2026-03-11 — https://arxiv.org/abs/2603.13391
- VisJudge-Bench: Aesthetics and Quality Assessment of Visualizations — Xie, Zhang, Wu et al. (HKUST), 2025-10-25 — https://arxiv.org/abs/2510.22373
- A3: Towards Advertising Aesthetic Assessment — Ji, Gao, Sun et al. (Shanghai AI Lab / SJTU), 2026-03-25 — https://arxiv.org/html/2603.24037v1
- Can Multimodal LLMs Model Expert Ratings in Mobile UI Usability Evaluation? — Khalil & Rehman (Western), HCII 2026, 2026-07-05 — https://link.springer.com/chapter/10.1007/978-3-032-30549-7_12
- SVGEval — Wang, Chen, Chen, Ni, ECCV 2026, 2026-08-03 — https://arxiv.org/abs/2608.01977
- PosterIQ: A Design Perspective Benchmark for Poster Understanding and Generation — Feng, Zhang, Duan, Zou (HK PolyU / Snap / ByteDance), 2026-03-25 — https://arxiv.org/html/2603.24078 (92% judge-human agreement claim: no methodology, excluded as evidence)
- PPT-Eval: A Benchmark for Computer-Use Agents on PowerPoint Tasks — Gandhi et al., ICML 2026, 2026-06-30 — https://arxiv.org/abs/2606.31154
- UI-Bench: A Benchmark for Evaluating Design Capabilities of AI Text-to-App Tools — Jung, Garcinuno, Mateega, 2025-08-28 — https://arxiv.org/abs/2508.20410 · https://uibench.ai/leaderboard
- Improving User Interface Generation Models from Designer Feedback — Wu, Swearngin, Vajjala, Leung, Nichols, Barik (Apple), 2025-09-20, CHI 2026 — https://arxiv.org/html/2509.16779v1
- UIClip: A Data-driven Model for Assessing User Interface Design — Wu, Peng, Li, Swearngin, Bigham, Nichols (Apple + CMU), UIST 2024 — https://arxiv.org/abs/2404.12500
- UICrit: Enhancing Automated Design Evaluation with a UICritique Dataset — Duan, Chen, Li, Hartmann, Li (Google + UC Berkeley), UIST 2024 — https://arxiv.org/abs/2407.08850
- Visual Prompting with Iterative Refinement for Design Critique Generation — Duan, Cheng, Hartmann, Li, 2024-12-22 — https://arxiv.org/abs/2412.16829
- Design2Code — Si et al., NAACL 2025 — https://arxiv.org/abs/2403.03163 · https://salt-nlp.github.io/Design2Code/
- DesignProbe: A Graphic Design Benchmark for Multimodal Large Language Models — Lin, Huang, Zhao, Zhan, Lin, 2024-04-23 — https://arxiv.org/abs/2404.14801
- Agentic Design Review System — Nag, Joseph, Goswami, Morariu, Srinivasan, 2025-08 — https://arxiv.org/abs/2508.10745
- UXBench: Measuring the Actionability of LLM-Generated UX Critiques — Wang et al., 2026-06-16 — https://arxiv.org/pdf/2606.16262 (numbers not extractable)
- UI2Code^N: UI-to-Code Generation as Interactive Visual Optimization — 2025-11-11 — https://arxiv.org/abs/2511.08195
- Computer-Use Agents as Judges for Generative User Interface — Lin, Hu, Li, Yang, Wang, Torr, Shou (NUS / Microsoft / Oxford), 2025-11-19 — https://arxiv.org/abs/2511.15567
- DesignAsCode — Liu, Sun, Huang et al., 2026-02-06 — https://arxiv.org/abs/2602.17690
- Code Aesthetics with Agentic Reward Feedback — Xiao, Jiang, Huang, Lv, Huang, Wu, Cui, Wei, 2025-10-27 — https://arxiv.org/abs/2510.23272
- Recommending Usability Improvements with Multimodal Large Language Models — Lubos, Felfernig, Garber, Le, Henrich (TU Graz), 2026-04-28 — https://arxiv.org/html/2604.25420v1
- Hybrid Usability Evaluation of an Automotive REM Tool — *Applied Sciences* 16(2):723, 2026 — https://doi.org/10.3390/app16020723
- Humans Vs. AI: Who's the Better Usability Evaluator? — https://link.springer.com/chapter/10.1007/978-3-032-30044-7_9

**Judge pathologies and protocols**
- MLLM-as-a-Judge — Chen et al., ICML 2024 Oral — https://mllm-judge.github.io/ · https://arxiv.org/abs/2402.04788
- MJ-Bench — Chen et al., 2024-07-05 — https://arxiv.org/abs/2407.04842
- MM-JudgeBias — Lee, Park, Im (NAVER AI), 2026-04, ACL 2026 — https://arxiv.org/abs/2604.18164
- MLLM-as-a-Judge Exhibits Model Preference Bias — Koyama, Wada, Yashima, Sugiura, 2026-04-14 — https://arxiv.org/abs/2604.11589
- When Vision-Language Models Judge Without Seeing: Exposing Informativeness Bias — Zou, Sridhar, Safarzadeh, Roth, 2026-04, ACL 2026 — https://arxiv.org/abs/2604.17768
- Mitigating Perceptual Judgment Bias in Multimodal LLM-as-a-Judge — Park et al., 2026-06-01 — https://arxiv.org/html/2606.02578v1
- VLM Judges Can Rank but Cannot Score — Kumar, Tayebati, Naik, Krishnan, Trivedi (UIC / Intel Labs), 2026-04 — https://arxiv.org/abs/2604.25235
- Judging to Improve: A De-biased VLM-as-3D-Judge Protocol — Asaria, Salomone, Gandhi (Transformer Lab), 2026-06 — https://arxiv.org/html/2606.20364v1
- Nine Judges, Two Effective Votes: Correlated Errors Undermine LLM Evaluation Panels — Kohli, 2026-05-29 — https://arxiv.org/pdf/2605.29800
- K-Sort Eval: Efficient Preference Evaluation for Visual Generation via Corrected VLM-as-a-Judge — Li et al., 2026-02-10 — https://arxiv.org/html/2602.09411v1
- FairJudge: An Adaptive, Debiased, and Consistent LLM-as-a-Judge — Yang et al., 2026-02-06 — https://arxiv.org/abs/2602.06625
- Visual Preference Optimization with Rubric Rewards — Yu et al., 2026-04-14 — https://arxiv.org/abs/2604.13029
- LLM Evaluators Recognize and Favor Their Own Generations — Panickssery, Bowman, Feng, NeurIPS 2024 — https://proceedings.neurips.cc/paper_files/paper/2024/file/7f1f0218e45f5414c79c0679633e47bc-Paper-Conference.pdf
- Quantifying and Mitigating Self-Preference Bias of LLM Judges — 2026-04 — https://arxiv.org/html/2604.22891v1 (text-only, unverified)
- Self-Preference Bias in Rubric-Based Evaluation of LLMs — 2026-04 — https://arxiv.org/pdf/2604.06996 (text-only, unverified)
- LLaVA-Critic: Learning to Evaluate Multimodal Models — Xiong, Li et al., CVPR 2025 — https://arxiv.org/abs/2410.02712
- Improving Large Vision and Language Models by Learning from a Panel of Peers — Hernandez et al., ICCV 2025 — https://arxiv.org/pdf/2509.01610
- LLM-as-a-Jury (Arize) — https://arize.com/llm-as-a-jury/ · LLM Juries for Evaluation (Comet) — https://www.comet.com/site/blog/llm-juries-for-evaluation/ — **(c)**
- Res-Bench — aggregator page only, unverified, do not cite — https://www.emergentmind.com/topics/res-bench

**Perception, blind spots, homogenization**
- Vision language models are blind — Rahmanzadehgervi, Bolton, Taesiri, Nguyen, 2024-07-09 (rev. 2025-03-27), ACCV 2024 — https://arxiv.org/abs/2407.06581
- Vision Language Models are Biased — 2025-05-30, ICML AI4MATH 2025 workshop — https://arxiv.org/abs/2505.23941
- BLINK: Multimodal Large Language Models Can See but Not Perceive — ECCV 2024 — https://arxiv.org/abs/2404.12390
- Eyes Wide Shut? Exploring the Visual Shortcomings of Multimodal LLMs (MMVP) — CVPR 2024 — https://arxiv.org/abs/2401.06209
- CharXiv — NeurIPS 2024 — https://arxiv.org/abs/2406.18521
- Q-Bench — ICLR 2024 — https://arxiv.org/abs/2309.14181 · Q-Bench+ — https://arxiv.org/abs/2402.07116
- Q-Bench-Portrait — 2026-01 — https://arxiv.org/abs/2601.18346
- MuirBench — 2024-06 — https://arxiv.org/abs/2406.09411
- Lost in Time: Clock and Calendar Reasoning in Multimodal Language Models — Saxena, Gema, Minervini, 2025-02-07, ICLR 2025 workshop — https://arxiv.org/abs/2502.05092
- ClockBench — 2026 — https://clockbench.ai/
- How Well Does GPT-4o Understand Vision? — Ramachandran, Garjani, Bachmann, Atanov, Kar, Zamir, 2025-07-02 rev. 2026-05-01, ICLR 2026 — https://arxiv.org/pdf/2507.01955
- Reasoning with Pixel-level Precision (QVLM / SQuID) — Massih & Cosatto, 2026-01-19 — https://arxiv.org/abs/2601.13401
- Towards Pixel-Level VLM Perception via Simple Points Prediction — 2026-01-27 — https://arxiv.org/abs/2601.19228
- Vision-Language Models vs Human: Perceptual Image Quality Assessment — Mehmood, Shah, Luo, Deegan, 2026-03-25 — https://arxiv.org/abs/2603.24578
- VLM4Font — 2025-03 — https://arxiv.org/pdf/2503.23768 · LLM font recognition benchmark **(b)** — https://maxhalford.github.io/llm-font-recognition/
- Position: Universal Aesthetic Alignment Narrows Artistic Expression — Guo, Qian, Hasan, Du, 2025-12-09 rev. 2026-05-12 — https://arxiv.org/abs/2512.11883
- Verbalized Sampling: How to Mitigate Mode Collapse and Unlock LLM Diversity — Zhang, Yu, Chong, Sicilia, Tomz, Manning, Shi, 2025-10-01 — https://arxiv.org/abs/2510.01171
- Understanding the Effects of RLHF on LLM Generalisation and Diversity — Kirk et al., ICLR 2024 — https://arxiv.org/abs/2310.06452
- The Effects of Generative AI on Design Fixation and Divergent Thinking — Wadinambiarachchi, Kelly, Pareek, Zhou, Velloso, CHI 2024 — https://arxiv.org/html/2403.11164v1
- Understanding Design Fixation in GenAI — 2025-02 — https://arxiv.org/html/2502.05870v1
- Doshi & Hauser, Generative AI enhances individual creativity but reduces the collective diversity of novel content, *Science Advances* 10(28), Jul 2024 — https://www.science.org/doi/10.1126/sciadv.adn5290
- Anderson, Shah & Kreminski, Homogenization Effects of LLMs on Human Creative Ideation, C&C 2024 — https://arxiv.org/abs/2402.01536
- Zhou & Lee, Generative AI, Human Creativity, and Art — https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4594824
- Graham et al., Measuring Aesthetic Homogenization in Text-to-Image AI: Diversity Collapse in DALL-E 3 and Imagen 4, 2026-07-02 — https://zenodo.org/records/21119307
- Azad & Baten, Ex Ante Evaluation of AI-Induced Idea Diversity Collapse, 2026-05-08 — https://arxiv.org/pdf/2605.06540
- ChatGPT and brainstorming idea diversity, *Nature Human Behaviour* 2025 — https://www.nature.com/articles/s41562-025-02173-x

**Deterministic checking**
- WebAIM Million, February 2026 — https://webaim.org/projects/million/
- W3C ACT Rules Format 1.1 (Recommendation, 2026-02-05) — https://www.w3.org/TR/act-rules-format/ · ACT Rules — https://www.w3.org/WAI/standards-guidelines/act/rules/
- WCAG 3.0 Working Draft, 2026-03-03 — https://www.w3.org/TR/wcag-3.0/
- Fischer, Lundell & Gamalielsson, *Univ. Access Inf. Soc.* 24(4):3615–3637, Sept 2025 — http://www.diva-portal.org/smash/record.jsf?pid=diva2%3A1999126
- Vigo, Brown & Conway, W4A '13 — https://ro.ecu.edu.au/ecuworks2013/236/
- Abduganiev, *IJITCS* 9(9), Sept 2017 — https://www.mecs-press.org/ijitcs/ijitcs-v9-n9/v9n9-3.html
- UK GDS accessibility tool audit, 2017-02-24 (updated 2018-04-13) — https://alphagov.github.io/accessibility-tool-audit/ · https://accessibility.blog.gov.uk/2017/02/24/what-we-found-when-we-tested-tools-on-the-worlds-least-accessible-webpage/
- Deque, Automated Accessibility Testing Coverage, 2021-03-10 — **(c)** — https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/ · https://www.deque.com/automated-accessibility-testing-coverage/ · https://github.com/dequelabs/axe-core/issues/4415
- Oyelayo et al., LLM Based Web Accessibility Repair, 2026-05-26 — https://arxiv.org/html/2605.27716
- Somers, The Realities And Myths Of Contrast And Color, Smashing Magazine, 2022-09-06 — **(b)** · APCA, Why APCA — **(c)** — https://git.apcacontrast.com/documentation/WhyAPCA
- Limpisathian & Cox, Evolving CAM16-UCS for Modular Accessible Perceptibility, IEEE VIS 2025, 2025-11-01 — https://api.openalex.org/works/doi:10.1109/vis60296.2025.00082
- Lalitha, Perceptually-Minimal Color Optimization for Web Accessibility, 2025-12-04
- Moran et al., GVT — Automated Reporting of GUI Design Violations, ICSE 2018 — https://ar5iv.labs.arxiv.org/abs/1802.04732
- UIS-Hunter ("Don't Do That!"), ICSE 2021
- OwlEye: Spotting UI Display Issues via Visual Understanding — Liu, Chen, Wang, Huang, Hu, Wang, ASE 2020 — https://arxiv.org/abs/2009.01417
- Nighthawk, TSE, 2022-05 — https://arxiv.org/abs/2205.13945
- MotorEase, ICSE 2024 — https://arxiv.org/abs/2403.13690
- Reinecke et al., CHI 2013 — https://dl.acm.org/doi/10.1145/2470654.2481281
- Miniukovich & De Angeli, AVI 2014 — https://dl.acm.org/doi/10.1145/2598153.2598173 · CHI 2015 — https://dl.acm.org/doi/abs/10.1145/2702123.2702575
- Purchase, Hamer, Jamieson — https://eprints.gla.ac.uk/54578/

**Reward models and preference data**
- ImageReward — Xu et al. (Tsinghua/THUDM), NeurIPS 2023 — https://arxiv.org/abs/2304.05977
- Pick-a-Pic / PickScore — Kirstain et al., 2023-05 — https://arxiv.org/abs/2305.01569 · https://ar5iv.labs.arxiv.org/html/2305.01569
- HPSv2 / HPD v2 — Wu, Hao, Sun et al. (CUHK), 2023-06 — https://ar5iv.labs.arxiv.org/html/2306.09341
- HPSv3 / HPDv3 — MizzenAI et al., ICCV 2025 — https://arxiv.org/html/2508.03789v1
- RichHF-18K / RAHF — Liang, He, Li, … Navalpakkam (Google Research), CVPR 2024 — https://arxiv.org/abs/2312.10240
- VisionReward — Xu, Huang, Cheng et al. (THUDM), 2024-12 — https://arxiv.org/abs/2412.21059
- Scaling Laws for Reward Model Overoptimization — Gao, Schulman, Hilton (OpenAI), 2022-10-19 — https://ar5iv.labs.arxiv.org/html/2210.10760
- Inference-Time Scaling for Diffusion Models beyond Denoising Steps — Ma, Tong, Hu, … Jaakkola, Xie, 2025-01-16 — https://arxiv.org/html/2501.09732v1

**Products and choice**
- Figma First Draft, 2024-09-24 — https://www.figma.com/blog/figma-ai-first-draft/
- Vercel v0 announcement, 2023-10-11 — https://vercel.com/blog/announcing-v0-generative-ui
- OpenAI Community, 1 image per prompt — https://community.openai.com/t/has-anyone-noticed-now-only-1-image-generated-per-prompt/500313
- r/ChatGPTPro, DALL·E 4 → 2 — https://www.reddit.com/r/ChatGPTPro/comments/17hszuu/dalle_3_model_only_generates_2_images_now_down/
- WebDev Arena — https://arena.ai/blog/webdev-arena · Design Arena — https://www.designarena.ai/leaderboard
- Iyengar & Lepper 2000, *JPSP* 79(6):995 — https://psycnet.apa.org/doi/10.1037/0022-3514.79.6.995
- Scheibehenne, Greifeneder & Todd 2010, *JCR* 37(3):409–425 — https://academic.oup.com/jcr/article/37/3/409/1796521
- Chernev, Böckenholt & Goodman 2015, *JCP* 25(2):333–358 — https://chernev.com/wp-content/uploads/2017/02/ChoiceOverload_JCP_2015.pdf
- Dean, Ravindran & Stoye, A Better Test of Choice Overload, 2022-12 — https://arxiv.org/pdf/2212.03931
- Decisions with ChatGPT, *J. Retailing and Consumer Services* 2023 — https://www.sciencedirect.com/science/article/pii/S0969698923002412 (snippet only)
- Dow et al. 2010, *ACM TOCHI* 17(4) — https://dl.acm.org/doi/10.1145/1879831.1879836
