# Contextual canvas autocomplete: evidence from HCI and design tools

Research date: 2026-09-18. Scope: primary research and first-party product accounts relevant to predicting an edit, choosing its target, and recovering the right values from a workspace. This report does not evaluate Jev itself, modify the application, or claim that published results transfer automatically to Crystal.

## Conclusion

The more promising task is **contextual completion of a design decision**: “This newly drawn object appears to be another card; cards in this section use the same radius token; offer that edit now.” Literal duplicate matching is only one small case. A system needs separate evidence for **what the object means, what action the user is probably taking, and which concrete value belongs here**. Existing work supports this decomposition, but none of the sources below establishes that a generic square should usually be rounded or that Jev can infer that intent reliably.

This distinction matters: knowing a project's radius convention answers *how to round a card*, not *whether the user intends to round the selected rectangle next*. The latter is an interaction prediction that needs evidence from the current workflow. Treating design consistency as proof of immediate intent would produce an overactive design linter rather than autocomplete.

## Four different tasks

The following is our proposed vocabulary, not a taxonomy asserted by one paper.

| Task | Example | What must generalize | Relevant evidence |
| --- | --- | --- | --- |
| Literal repetition | Set radius 12 on another identical object | Object identity only | Useful baseline; no semantic model needed |
| Analogical action transfer | Apply the same card treatment to a differently sized card | Role, relation and operation, despite incidental differences | Metamouse; interactive synthesis |
| Workspace style completion | Give a new card the radius used by this card family | Relevant reference family and parameter source | GUI Completions; contextual font recommendations |
| Next-intent prediction | After drawing a card, suggest its treatment before a repeated edit occurs | Recent interaction, unfinished work and timing | Mixed initiative principles; next-edit systems |

An intelligent implementation can combine these, but should record which kind of evidence caused each suggestion. Otherwise a mistake in role inference is easily misdiagnosed as a failure of style retrieval or of the decision model.

## What the primary sources actually establish

### 1. Generalize relationships, not every attribute: Metamouse

Maulsby and Witten's Metamouse generalizes graphical demonstrations into actions with variables and geometric constraints. Its learned action classes match operators, relevant constraints and required variables rather than all properties of all objects. The user can accept or reject inferred relationships; explicit instructions override inferences. The chapter also identifies a failure where a later inferred relationship can silently override an earlier user decision. This is a historical demonstrational system, not a modern zero-shot predictor. [Authors' chapter, *Metamouse*](https://acypher.com/wwid/Chapters/07Metamouse.html).

**Application hypothesis:** two cards can have different widths, fills and text while sharing the relevant relationship “same role in this repeated list.” Transfer the radius operation, not the whole style or a strict object signature. Preserve explicit exceptions as constraints.

### 2. Examples are ambiguous: Interactive Program Synthesis

The Microsoft Research paper models examples as incomplete specifications: several programs can fit the same demonstrations. It describes retaining candidate programs, incorporating new constraints incrementally, and asking targeted questions that distinguish alternatives. Its feedback component is domain-specific rather than tied to one learner. The evidence comes from program-synthesis domains including FlashFill and FlashExtract, not from predicting arbitrary graphical intent. [Paper, *Interactive Program Synthesis*](https://www.microsoft.com/en-us/research/wp-content/uploads/2018/01/1703.03539.pdf).

**Application hypothesis:** an observed radius change could mean “all cards in this list,” “only the selected state,” or “this one card.” Keep these as competing explanations until context distinguishes them. Inline autocomplete should usually abstain on a close ambiguity; a larger explanation or choice can remain available on explicit invocation.

### 3. Workspace examples can outperform a more complex model: GUI Completions

Brückner, Leiva and Oulasvirta study placing an element with user-specified type and size consistently with reference layouts. Their sequence-alignment/nearest-neighbor method outperformed the evaluated GNN and Transformer approaches. It maps corresponding elements, emphasizes local similarity, and transfers neighborhood relationships. The work assumes representative reference designs. Its limitations include sparse neighborhoods, scalability and flat layouts; it did not conduct a user study. These results concern constrained placement, not prediction of which design operation a user wants next. [Author manuscript, *Learning GUI Completions with User-defined Constraints*, sections 4.4, 6–7](https://luis.leiva.name/web/docs/papers/gui-autocomp-tiis22-preprint.pdf).

**Application hypothesis:** build a fast workspace example index before asking a model to reason. Retrieve a few relevant card/button/section exemplars and their exact values. A selector gains meaningful alternatives from that index; it should not receive an unstructured dump or be expected to invent the project's radius.

### 4. Visual similarity alone misses semantics: contextual font recommendations

Adobe's paper explicitly notes that recommending fonts from the visual style already on a canvas can perform poorly when page content varies. Its production approach connects textual intent with font recommendations. However, the conclusion says integration of existing document fonts and global document intent remained future work; it must not be cited as a solved whole-workspace style system. [Adobe authors, *Contextual Font Recommendations Based on User Intent*, introduction and conclusion](https://sigir-ecom.github.io/eCom23Papers/paper_25.pdf).

**Application hypothesis:** a heading, caption and button can intentionally differ on the same screen. Likewise, a card radius should be retrieved from cards, not every rounded shape. Role similarity should usually outrank raw frequency; uncertain roles should preserve multiple hypotheses.

### 5. Better-looking output does not guarantee welcome assistance: DesignScape

DesignScape separates modest layout refinements from brainstorming alternatives. It uses the current layout as a soft constraint, supports hard locks, and derives temporary alignment constraints from interaction. It compared preview-and-accept suggestions with automatic adaptation. Although resulting layouts received better quality assessments on average, preference results favored the baseline for many participants; feedback stressed control and creativity. The quality comparison for the suggestive interface included layouts where a suggestion had been accepted. Participants were novices, so this does not establish professional-designer productivity. [Authors' paper, *DesignScape: Design with Interactive Layout Suggestions*, user constraints and studies](https://www.dgp.toronto.edu/~donovan/design/designscape.pdf).

**Application hypothesis:** inline completion should offer a small continuation that preserves the user's composition. Whole-layout redesign is a separate, explicitly requested interaction. User acceptance and retained edits matter alongside an outside judge's aesthetic score.

### 6. Intent includes structure and protected choices: Scout

Scout translates higher-level design concepts—semantic grouping, order and emphasis—into layout constraints. Its feedback lets designers keep or prevent values at canvas, group and element scope; conflicting alternatives are repaired or replaced. Its study with 18 designers addressed exploration of spatially diverse alternatives, not prediction of the next edit. [Authors' paper, *Scout*, abstract and walkthrough](https://arxiv.org/html/2001.05424v1).

**Application hypothesis:** autocomplete needs a representation richer than “rectangles with similar style.” A selected shape can be a card background, image placeholder, badge or decorative element. A local “preserve square corners here” exception should outweigh a global rounded-card convention without requiring a permanent global preference.

### 7. Decide whether help is worth interrupting: mixed initiative principles

Horvitz treats action under uncertain intent as a cost/benefit decision, including the user's attention and timing. The principles include easy invocation and termination, cheap rejection, reduced scope when uncertain, recent-interaction memory and continued learning. The paper's worked system is appointment assistance in email, so its relevance is the decision framework, not a measured canvas threshold. [Author paper, *Principles of Mixed-Initiative User Interfaces*](https://erichorvitz.com/chi99horvitz.pdf).

**Application hypothesis:** a probability alone should not trigger a preview. Account for likely saved work, preview distraction, recovery cost and how much of the canvas would change. A tiny local property suggestion and a cross-page batch mutation should not share one universal display threshold.

### 8. Learning from feedback must stay predictable

Microsoft's CHI 2019 guidelines recommend contextually timed services, efficient dismissal and correction, remembering recent interactions, learning from behavior, cautious adaptation and granular feedback. These are validated design guidelines rather than a prescription for a particular online-learning algorithm. [Paper, *Guidelines for Human-AI Interaction*](https://www.microsoft.com/en-us/research/wp-content/uploads/2019/01/Guidelines-for-Human-AI-Interaction-camera-ready.pdf); [first-party explanation](https://www.microsoft.com/en-us/research/articles/guidelines-for-human-ai-interaction-eighteen-best-practices-for-human-centered-ai-design/?lang=fr_ca).

**Application hypothesis:** distinguish explicit rejection, acceptance followed by undo, manual correction, and simply continuing to work. Ignoring a suggestion is weak evidence: the user may not have seen it or may be doing a different subtask. Keep updates scoped to the current operation/family before generalizing to a whole workspace.

### 9. Real next-edit products separate location, content and presentation

VS Code's February 2026 account describes a dedicated location model followed by an edit model, trained from editing trajectories with cursor context. It explicitly evaluates both jump and no-jump cases. Internal use exposed excessive jumps caused by insufficient no-jump examples; directionally correct predictions could still distract. Its distant-edit UI places a compact preview near the cursor and lets the user navigate to review the change. This is first-party engineering evidence from code editing, not a published comparison against canvas systems. [VS Code, *Building Long-Distance Next Edit Suggestions*](https://code.visualstudio.com/blogs/2026/02/26/long-distance-nes).

Current VS Code documentation distinguishes Tab navigation from Tab acceptance and offers collapsed previews to reduce distraction. [Official inline-suggestion documentation](https://code.visualstudio.com/docs/editing/ai-powered-suggestions).

**Application hypothesis:** suggest on the active visible object first. A distant related target may deserve a subtle indicator or a navigation step, not immediate acceptance of unseen mutations. Include intentional no-change examples in any evaluation.

### 10. A benchmark next edit is not necessarily the real next edit

The 2025 *Next Edit Prediction* paper combines context and edit history to predict location and content. Its dataset reconstructs sequences from commits; the authors acknowledge idealized top-to-bottom ordering and that pauses/newlines do not necessarily imply intent to perform another related edit. [Paper, methods and limitations](https://arxiv.org/html/2508.10074v1).

**Application hypothesis:** do not evaluate solely by hiding one style property in a finished design and asking the system to recover it. That measures reconstruction. Record actual editing episodes and the points where a suggestion would have appeared, including moments when the right behavior was silence.

### 11. A useful bounded product precedent

Figma's Suggest auto layout infers nested auto-layout groupings while attempting to preserve placement. Its documentation recommends working in batches for large designs and notes that inferred grouping/direction can be wrong; pre-grouping difficult elements can clarify intent. It is explicitly invoked, rather than documentation of a continuously proactive assistant. [Figma documentation, *Toggle on auto layout in designs*](https://help.figma.com/hc/en-us/articles/5731482952599-Toggle-on-auto-layout-in-designs).

**Application hypothesis:** broad structural transformations can exist in the same system, but should not automatically inherit the low-friction acceptance behavior of a one-property continuation.

## Proposed workspace reasoning for the square/radius example

The following is a design proposal derived from the above evidence, not an empirically validated algorithm.

1. **Separate intent from parameter retrieval.** The intent hypothesis is “finish styling the new card.” The parameter hypothesis is “the appropriate card radius is the section's `radius/card` token.” A strong parameter match does not make an otherwise unsupported intent certain.
2. **Infer several possible roles.** Combine containment, sibling roles, attached component identity, text/children, size and proportion, names and creation history. “Square” alone is insufficient. Names are hints, not ground truth. Similar appearance is useful evidence but not a requirement.
3. **Retrieve scoped references.** Prefer explicit bindings/component definitions where applicable; then analogous objects in the current group/section; then matching roles elsewhere on the page/workspace. Global conventions are a fallback, not an override. This is a proposed evidence hierarchy, not a fixed weighted formula.
4. **Keep a distribution, not an average.** If cards use 12 and avatars use 999, 505.5 is meaningless. Even within one role, distinguish compact and large variants or different product themes. Retain alternative values and provenance, including tokens and the exemplar IDs.
5. **Avoid counting clones as independent evidence.** Twenty instances of one template do not provide twenty independent demonstrations of a workspace-wide rule. Record component/template lineage where available. A handful of deliberately authored sibling cards may be more relevant than a large pasted asset sheet.
6. **Track negative evidence.** A radius explicitly set to zero is different from a newly created default zero. A recent undo of rounding, a rejected suggestion, a component override, or a role mismatch should suppress the same proposal in that context. Reopening a finished object should not resurrect every stylistic “improvement.”
7. **Preserve authored constraints.** Avoid replacing variable bindings with literals; prefer the compatible existing token when supported. Preserve per-corner choices rather than flattening them merely because most references have uniform corners.

Example: a new 220×140 shape is placed as the fourth member of a card grid. Existing cards have different sizes/colors/text but all use `radius/card = 12`; the new shape still has its untouched default radius. After the drawing gesture finishes, “Use this section's card radius: 12” is a plausible candidate. If the same shape sits inside an illustration, or the user just explicitly set radius to zero, the evidence changes and the system should preserve the square. In an empty workspace with no established role or convention, “round it” remains a weak guess.

The model's valuable job is choosing among **contextually grounded action hypotheses and reference families**, including “none.” It should not merely approve a single proposal that deterministic strict matching has already made certain. Conversely, geometric transforms and exact token values can remain deterministic: inference does not require a model to calculate coordinates or synthesize arbitrary mutations.

## Six directly applicable recommendations

1. **Replace whole-object equality with operation-specific analogies.** For radius, infer card family despite size/content differences. For spacing, infer order and parent layout relations. Each operation uses its own relevant evidence.
2. **Give the selector genuinely competing candidates.** Examples: round as a local card, use a different role's token, continue the recent repeated edit, or do nothing. Add a supported operation only when candidate parameters can be grounded and previewed.
3. **Maintain a compact workspace convention index with provenance.** Store role/section/variant, values or bindings, source examples and authored exceptions. Query it by the current task; avoid a universal workspace “style vector.”
4. **Model interaction state explicitly.** Completed gesture, current selection, recent action sequence, active property/tool, viewport and current edit focus are candidate signals. A hover/cursor pause alone is weak. Compute asynchronously, but display after the gesture and cancel on newer user work.
5. **Optimize for a welcome, inspectable continuation.** Show a bounded local preview and a factual source label such as “Matches the other cards in this section.” Tab accepts only an available, current suggestion; Escape is cheap; undo is atomic. Avoid preview movement during dragging and avoid competing with text/property editing.
6. **Learn conservatively from correction.** Suppress repeated rejected proposals locally; record acceptance followed by undo separately from acceptance retained. Promote a preference to broader scope only with additional evidence or an explicit choice. Keep an on-demand path when automatic inference abstains.

## One small useful experiment

Record 12–20 short, real editing episodes across two existing workspaces with visibly different conventions. Include (a) differently sized/colored analogous cards, (b) new-card style completion without repeated edits, (c) role ambiguity, (d) intentional square corners or mixed-radius variants, and (e) ordinary editing where no completion should appear. This proposed count is a practical scope limit, not a statistically justified sample size.

At actual pause/gesture-completion points, compare the current strict baseline, a contextual retrieval baseline, and the same candidates selected by Jev. Let the author mark whether a candidate would have been useful *then*, and whether its target and value were correct. Separately record missing useful candidates, wrong selector choices, unwanted previews, retained acceptance and undo, plus measured end-to-end latency. Keep an “other valid continuation” option: one observed next edit is not necessarily the only useful one.

This isolates the bottleneck. If the intended edit never enters the candidate set, improve candidate construction/context. If candidates are good but Jev selects poorly, improve evidence representation or reconsider the selector. If predictions are correct but unwelcome, improve timing and presentation. A few successful curated demonstrations would justify another experiment, not a claim of general predictive intelligence.
