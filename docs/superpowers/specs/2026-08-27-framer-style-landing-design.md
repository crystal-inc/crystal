# Crystal Framer-Style White Landing Design

## Status

Approved direction, awaiting final specification review before implementation.

This document supersedes the page architecture in `2026-08-27-landing-page-design.md`. The existing Next.js application, Crystal brand lockup, real product captures, placeholder-copy rule, and accessibility requirements remain valid. The new work is a full page rebuild rather than a refinement of the current five-section landing.

## Goal

Rebuild the Crystal landing as a near-structural match of the Framer homepage observed on 2026-08-27, while translating the entire system into a white theme and truthful Crystal product presentation.

The match covers page length, section order, proportions, spacing rhythm, typographic scale, product-theater compositions, modular grids, sticky navigation, and deliberate scroll motion. It does not copy Framer's brand, source assets, customer logos, product claims, or proprietary interface imagery.

The page should feel immediately comparable to Framer in confidence and production quality while remaining recognizably Crystal.

## Audience and Job

The audience is professional designers and design engineers. They are visually literate, notice weak spacing and fake product imagery, and expect a tool to demonstrate control rather than merely claim it.

The page has one job in this phase: establish Crystal as a polished design instrument by pairing a strong editorial landing architecture with large, truthful product views. Product copy, claims, conversion logic, authentication, and lead capture remain outside scope.

## Non-Negotiable Constraints

- Use Crystal branding and the official two-part mark.
- Use a white theme throughout; no dark-theme sections.
- Keep visible marketing copy within the approved Lorem Ipsum vocabulary, with `Crystal` as the only brand-name exception.
- Use only real Crystal product captures for product UI: `crystal-editor.png` and `crystal-agent.png`, plus additional captures taken from the local product if needed.
- Do not fabricate product panels, completed features, customer logos, testimonials, usage numbers, or shipped-site claims.
- Do not reuse Framer media, logos, screenshots, source code, or copy.
- Preserve a complete static composition when scroll-linked animations are unsupported or reduced motion is requested.
- Support 320px mobile width without horizontal page overflow.
- Keep the page server-rendered by default and introduce no `useEffect`.

## Reference Translation

The current Framer homepage is approximately 10,900px tall at a 1280px desktop viewport. Its architecture is translated to Crystal as follows:

| Framer pattern | Crystal translation |
| --- | --- |
| Compact sticky black navigation | Compact sticky white navigation with hairline divider |
| Large left hero statement | Large left Lorem Ipsum thesis using Crystal typography |
| Two actions and small proof line | Two placeholder actions and a small neutral utility line |
| Large glowing agent video | Large pale product theater using real Crystal editor and agent captures |
| Customer-logo band | Typographic placeholder wordmark band with no real-company implication |
| Four agent workflow chapters | Four real-product chapters built from editor/agent crops and neutral annotations |
| Platform capability bento | Dense visual-system bento using real crops, performance-neutral graphics, and Lorem labels |
| Shipped-sites gallery | Editorial artifact gallery with original abstract compositions and product crops, never customer claims |
| Team and community proof | Layout and process chapters without testimonials, company marks, or invented metrics |
| Prompt composer closing | Large inert Lorem composer that visually echoes the real Crystal task entry point |

## Chosen Approach

Three approaches were considered:

1. **Faithful architecture with truthful Crystal media — selected.** Reproduce the complete structural experience and motion grammar while replacing every branded or claim-bearing element with Crystal-owned material.
2. **Literal asset clone with color inversion — rejected.** This would be visually close but would copy Framer identity and would not describe Crystal truthfully.
3. **Exact first fold with shortened lower page — rejected.** This would miss the page-length rhythm and modular product proof explicitly requested.

## Visual System

### Color

- **Canvas — `#FFFFFF`:** page background and primary navigation surface.
- **Soft — `#F7F7F5`:** large product stages and quiet section surfaces.
- **Panel — `#F1F1EF`:** nested frames, inactive controls, and gallery wells.
- **Line — `#E4E4E1`:** one-pixel rules and card boundaries.
- **Ink — `#0B0B0B`:** primary text and high-contrast actions.
- **Secondary — `#737373`:** utility copy and navigation links.
- **Crystal signal — `#DDE7FF`:** restrained pale-blue light used only inside the main product theater and active product crops.

No full-page gradient is permitted. The cool signal is the only expressive color and must remain subordinate to the white system.

### Typography

- **Display:** repository-local Inter Variable, 540–610 weight, `-0.055em` tracking, 0.98–1.04 line height.
- **Body:** Inter Variable, 400–500 weight, 15–18px, open 1.45–1.6 line height.
- **Utility:** Inter Variable, 520–620 weight, 12–14px.

Desktop type targets match the reference rhythm: 54–72px hero text, 44–56px section statements, and 18–22px module headings. Mobile uses 42–52px hero text and 34–42px section statements without forcing desktop line breaks.

### Geometry

- Maximum page content width: 1216px at 1280px viewport, scaling to 1536px on wide displays.
- Desktop outer gutters: 32px; tablet: 20px; mobile: 16px.
- Large product wells: 24–30px radius.
- Nested product frames: 14–18px radius.
- Controls: 8–10px radius.
- Borders: one physical pixel where possible.
- Shadows: limited to product-window separation; no floating card stack.

### Signature

The memorable element is the **Crystal Product Theater**: an oversized white-on-white stage with a narrow pale-blue focus field that moves between real editor and agent captures. It replaces Framer's blue-black hero video without becoming a generic gradient. The rest of the page remains monochrome.

## Page Architecture

The target desktop page height is 9,500–11,500px depending on viewport width. The order is fixed.

```text
sticky navigation
hero thesis + actions + utility proof
large Crystal Product Theater
placeholder wordmark band

large workflow statement + action
workflow chapter 1: editor canvas
workflow chapter 2: agent workspace
workflow chapter 3: focused editor crop
workflow chapter 4: editor/agent connection

platform statement
dense asymmetric product bento

artifact-gallery statement
large editorial mosaic

process proof chapter
professional-workflow chapter
community-style visual chapter

large closing statement
inert Crystal composer
link footer
```

### 1. Sticky Navigation

The navigation is 64px desktop and mobile. It contains the Crystal mark and wordmark, four compact links on the left, and a secondary link plus black action on the right. On mobile, the center links are hidden and the brand/action remain visible.

The surface is `rgba(255,255,255,0.94)` with blur and a bottom hairline. It remains sticky for the full page and has the same compact density as the reference.

### 2. Hero Thesis

The hero begins below navigation and uses a 1216px container. The headline is left aligned, limited to approximately 820px, and occupies two or three deliberate lines. Two actions sit below it. A compact utility-proof line aligns to the lower right on desktop and stacks below the actions on mobile.

The hero itself is restrained. Its purpose is to establish scale before the product theater.

### 3. Crystal Product Theater

The theater is a 16:9 or slightly taller rounded stage directly below the hero. It fills the content width and occupies 650–760px on desktop.

Inside it:

- `crystal-editor.png` forms the primary large product surface.
- `crystal-agent.png` appears as a secondary panel or cross-faded chapter.
- A pale-blue focus field and soft mask direct attention without altering the screenshots.
- A centered play-like indicator may be decorative but must not be rendered as a working button.
- Motion uses CSS opacity, transform, and mask changes. The final static state shows the editor clearly.

### 4. Placeholder Wordmark Band

Eight Lorem Ipsum wordmarks form a centered two-row band. They are deliberately varied through weight, width, and letter spacing but are plain text, not fake customer logos. The band provides the same pause and social-scale rhythm as the reference without suggesting endorsements.

### 5. Workflow Introduction and Four Chapters

A large left-aligned statement opens the workflow area, with a small dark action aligned right.

Four chapters follow at approximately 640–760px each. Every chapter is a split product composition rather than a marketing card:

1. **Canvas chapter:** large editor capture with a narrow annotation rail.
2. **Agent chapter:** agent workspace capture with a compact task rail.
3. **Focus chapter:** cropped editor controls and canvas, composed as a dense professional surface.
4. **Connection chapter:** editor and agent captures placed side-by-side with a restrained connective line.

All annotations use Lorem Ipsum. They describe no product capability. The chapters alternate image balance while preserving a consistent frame and title/support/action footer.

### 6. Platform Statement and Bento

The platform area begins with an oversized two-line statement. Beneath it sits a 12-column asymmetric bento approximately 1,350–1,650px tall.

The bento uses:

- two large real-product crops,
- three medium detail crops,
- four small typographic or geometric system panels,
- one wide monochrome timeline/process panel.

Every panel has a visible border and minimal radius. Decorative graphs are non-numeric and clearly abstract so they cannot be read as invented performance or usage claims.

### 7. Artifact Gallery

The gallery mirrors the density and uneven mosaic of the reference's shipped-sites section without claiming customer work. It contains seven to nine original editorial tiles made from:

- enlarged product UI crops,
- monochrome type studies using Lorem Ipsum,
- the Crystal mark,
- pale-blue focus fields,
- abstract grid and contour compositions.

The first tile spans roughly 58% of the first row. Adjacent portrait tiles establish the same asymmetrical editorial impact as the reference. Tiles reveal with a short stagger and have no hover effects beyond a subtle image scale.

### 8. Proof Chapters Without False Claims

Three wide chapters reproduce the reference's lower-page rhythm while remaining truthful:

- **Process chapter:** a wide sequence of editor and agent states with neutral captions.
- **Professional workflow chapter:** large product crop paired with a structured Lorem block.
- **Visual community chapter:** an original mosaic of Crystal marks, grids, and product fragments.

No testimonial quotations, avatars, real-company names, ratings, fabricated community sizes, or invented outcomes are used.

### 9. Closing Composer

The closing section is at least 900px tall on desktop and centers a 54–64px statement above a large composer surface. The composer visually echoes Crystal's real task-entry pattern and uses Lorem Ipsum placeholder content. It is an inert visual surface, not a form, unless product behavior is explicitly approved later.

The footer follows immediately, using a compact multi-column link layout and the Crystal mark. All links point to existing page anchors during this placeholder phase.

## Motion and Scroll Behavior

Motion is concentrated in five moments:

1. Navigation and hero enter with a restrained 400–600ms rise/fade.
2. The Product Theater focus field moves once as the page enters.
3. Workflow chapters reveal image and annotation rail together.
4. Gallery tiles use a single short stagger when first entering view.
5. The closing composer rises into its resting position.

CSS view timelines are used only as progressive enhancement. Baseline content is fully visible without them. `prefers-reduced-motion: reduce` disables transforms, cross-fades, masks, and stagger delays.

There are no floating particles, continuous parallax, cursor followers, autoplay audio, or animation that obscures product readability.

## Responsive Behavior

### Desktop: 1024px and above

- Full sticky navigation.
- Split workflow chapters and asymmetric bento/gallery grids.
- Hero utility proof aligned right.
- Product Theater retains a readable 16:9 editor view.

### Tablet: 641–1023px

- Center navigation links hidden.
- Workflow chapters retain limited two-column structure where screenshots remain readable.
- Bento reduces to two columns.
- Gallery uses two columns with the lead tile spanning both.

### Mobile: 320–640px

- One-column flow.
- Product captures remain deliberately cropped rather than scaled to illegibility.
- Hero actions wrap but do not become full width unless necessary below 360px.
- Bento and gallery become one column.
- Section heights become content-driven; no large fixed scroll traps.
- Sticky navigation remains 64px.

## Component Architecture

### Existing components retained or reshaped

- `LandingPage`: owns section order only.
- `Navigation`: rebuilt to the Framer-density contract.
- `Hero`: rebuilt with headline, actions, and utility proof.
- `CrystalMark`: retained without visual modification.
- `ProductShowcase`: replaced by `ProductTheater` using both real captures.

### New deep components

- `TrustBand`: owns placeholder wordmark layout.
- `WorkflowSection`: owns the introduction and renders four `WorkflowChapter` entries from typed data.
- `WorkflowChapter`: owns one large truthful product composition and its caption/footer.
- `PlatformGrid`: owns the asymmetric bento and internal tile variants.
- `ArtifactGallery`: owns the editorial mosaic and tile spans.
- `ProofChapter`: reusable lower-page wide chapter with explicitly selected visual mode.
- `ClosingComposer`: owns the inert final composer and footer transition.
- `Footer`: owns anchor groups and the final brand lockup.

`EditorialStatement`, `FeatureChapter`, and `ClosingField` are removed once their responsibilities are replaced. Section-specific CSS is split across focused modules rather than expanding the current single stylesheet indefinitely.

## Data and Copy Boundary

`landing-copy.ts` remains the only source of visible DOM strings. Arrays define navigation labels, wordmarks, workflow chapter copy, bento labels, gallery labels, proof chapter copy, closing copy, and footer groups.

A separate typed `landing-visuals.ts` maps components to approved local image paths and crop positions. It contains no visible marketing copy. Components receive typed data and do not embed one-off strings.

There is no remote data, CMS, analytics, form submission, authentication, or client-side content state.

## Accessibility and Semantics

- One `<main>` and one `<h1>`.
- Major architecture chapters use ordered `<h2>` headings; repeated cards use `<h3>` only when they label meaningful content.
- The skip link remains the first focusable control.
- Actual links have visible focus; inert mock controls are non-interactive elements.
- Decorative artwork is `aria-hidden`.
- Product images have centralized Lorem Ipsum alt text.
- Text contrast meets WCAG AA.
- Sticky navigation does not cover anchored section headings; anchors use `scroll-margin-top`.
- No section creates a keyboard trap or requires motion to be understood.

## Testing and Verification

### Component tests

- Assert the complete section order.
- Assert exactly one `<h1>` and the expected major-heading count.
- Assert navigation and footer link contracts.
- Assert only approved real product images are used for product UI.
- Assert the placeholder-copy vocabulary and `Crystal` exception.
- Assert inert visual composers do not render buttons, inputs, or forms.
- Assert no testimonial, customer-logo, or invented-metric structures exist.

### Static verification

- `pnpm --filter=landing test`
- `pnpm --filter=landing check-types`
- `pnpm --filter=landing lint`
- `pnpm --filter=landing build`
- `git diff --check`

### Browser verification

- Desktop screenshots at 1440×1000 for the hero and each major chapter.
- Mobile screenshots at 390×844 for the hero, one workflow chapter, gallery, and closing composer.
- No horizontal overflow at 320, 390, 768, 1024, and 1440px.
- Sticky navigation and anchor offsets verified.
- Static fallback verified with reduced motion.
- Console inspected for errors.

## Delivery Boundaries

Included:

- Full landing architecture and responsive implementation.
- Original Crystal-owned decorative artwork built with CSS/SVG.
- Real local product captures.
- Scroll and entrance motion with static fallback.
- Tests, production build, visual QA, and a running local preview.

Excluded:

- Final marketing copy and claims.
- Authentication, billing, pricing, lead capture, analytics, or external links.
- Remote CMS or data fetching.
- Framer assets, customer logos, screenshots, code, or wording.
- Fake Crystal features, fake shipped work, fabricated endorsements, or invented product metrics.

## Self-Review

- **Placeholder scan:** no TBD or TODO remains; inputs, section order, assets, and verification are specified.
- **Consistency:** the white-theme requirement, near-reference architecture, Lorem Ipsum rule, real-product-only rule, component map, and test strategy agree.
- **Scope:** this is one large landing rebuild contained entirely within `apps/landing`, plus its design and implementation documents.
- **Ambiguity:** “almost 1:1” is defined as structural, proportional, typographic, and motion fidelity—not reuse of Framer brand material or claims.
- **Primary risk:** the lower page could feel repetitive when only two real product captures are available. The design mitigates this through deliberate cropping, scale, editorial typography, and original non-claiming artwork rather than fabricated UI.
