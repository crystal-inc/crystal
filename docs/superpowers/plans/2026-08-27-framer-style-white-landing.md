# Framer-Style White Landing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the Crystal landing as a 9,500–11,500px white-theme page that closely follows the current Framer homepage's structure, rhythm, modular product presentation, and scroll motion while using only Crystal branding, Lorem Ipsum DOM copy, and truthful local product captures.

**Architecture:** Keep the page server-rendered and split it into deep section components with typed content and visual configuration. `LandingPage` owns order only; each visual chapter owns its markup and CSS module. Use CSS animations and view timelines as progressive enhancement, with no client state or `useEffect`.

**Tech Stack:** Next.js 16.3.3 App Router, React 19.2, TypeScript 5.9, CSS Modules, `next/image`, Vitest 3, Testing Library, ESLint 9.

**Spec:** `docs/superpowers/specs/2026-08-27-framer-style-landing-design.md`

## Global Constraints

- Work only in `/Users/filipwnek/Projects/crystal/.worktrees/landing` on branch `codex/landing-page`.
- The page is a near-structural match, not a reuse of Framer brand material, source code, assets, customer claims, or wording.
- Use Canvas `#FFFFFF`, Soft `#F7F7F5`, Panel `#F1F1EF`, Line `#E4E4E1`, Ink `#0B0B0B`, Secondary `#737373`, and Crystal signal `#DDE7FF`.
- Use only repository-local Inter Variable; do not add a font or runtime font request.
- Visible DOM copy comes only from `landingCopy` and stays within the approved Lorem Ipsum vocabulary, with `Crystal` as the only brand exception.
- Approved product UI sources are `/crystal-editor.png` and `/crystal-agent.png`. Additional product UI is allowed only if captured from the local Crystal product during this implementation.
- Do not fabricate product UI, customer logos, testimonials, avatars, ratings, community counts, shipped-site claims, or numeric performance claims.
- Render inert mock controls as non-interactive elements. Do not add forms, inputs, or buttons unless they perform a real approved action.
- Default to React Server Components. Do not use `useEffect` and do not add a motion dependency.
- Preserve one `<main>`, one `<h1>`, correct heading order, a skip link, visible focus, WCAG AA contrast, anchor offsets, and a 320px layout without horizontal overflow.
- Every CSS animation must have a static baseline and must be disabled by `prefers-reduced-motion: reduce`.
- Each task uses red-green-refactor, runs the landing package checks relevant to its surface, and ends with a focused commit.

---

## File Structure

### Shared contracts

- `apps/landing/src/content/landing-copy.ts` — every visible DOM string, grouped by page chapter.
- `apps/landing/src/content/landing-visuals.ts` — typed local asset paths, crop positions, and tile spans; contains no rendered copy.
- `apps/landing/src/content/landing-types.ts` — shared `ProductAsset`, `VisualCrop`, and section configuration types.

### Page shell

- `apps/landing/src/components/landing-page.tsx` — page order and semantic boundaries only.
- `apps/landing/src/components/landing-page.module.css` — page shell, skip link, shared section container, shared actions, and scroll margins.
- `apps/landing/src/components/navigation.tsx` and `navigation.module.css` — sticky chrome.
- `apps/landing/src/components/hero.tsx` and `hero.module.css` — thesis, actions, and utility proof.
- `apps/landing/src/components/product-theater.tsx` and `product-theater.module.css` — real editor/agent hero stage.

### Middle chapters

- `apps/landing/src/components/trust-band.tsx` and `trust-band.module.css` — neutral Lorem wordmarks.
- `apps/landing/src/components/workflow-section.tsx` — workflow heading and chapter iteration.
- `apps/landing/src/components/workflow-chapter.tsx` and `workflow.module.css` — four large real-product compositions.
- `apps/landing/src/components/platform-grid.tsx` and `platform-grid.module.css` — asymmetric bento.

### Lower chapters

- `apps/landing/src/components/artifact-gallery.tsx` and `artifact-gallery.module.css` — original editorial mosaic.
- `apps/landing/src/components/proof-chapter.tsx` and `proof-chapters.module.css` — process, professional workflow, and visual community chapters.
- `apps/landing/src/components/closing-composer.tsx` and `closing-composer.module.css` — final inert composer.
- `apps/landing/src/components/footer.tsx` and `footer.module.css` — anchor groups and final mark.

### Tests

- `apps/landing/src/components/__tests__/landing-page.test.tsx` — semantic order, navigation, real-media, inert-control, and copy contracts.
- `apps/landing/src/content/__tests__/landing-content.test.ts` — recursive copy vocabulary and visual-source contracts.

### Removed after replacement

- `apps/landing/src/components/product-showcase.tsx`
- `apps/landing/src/components/editorial-statement.tsx`
- `apps/landing/src/components/feature-chapter.tsx`
- `apps/landing/src/components/closing-field.tsx`

---

### Task 1: Lock the typed content and visual contracts

**Files:**
- Create: `apps/landing/src/content/landing-types.ts`
- Create: `apps/landing/src/content/landing-visuals.ts`
- Create: `apps/landing/src/content/__tests__/landing-content.test.ts`
- Modify: `apps/landing/src/content/landing-copy.ts`

**Interfaces:**
- Consumes: the approved vocabulary and the two existing local PNG assets.
- Produces: `ProductAsset`, `VisualCrop`, `workflowVisuals`, `platformVisuals`, `galleryVisuals`, `proofVisuals`, and the nested `landingCopy` used by every later task.

- [ ] **Step 1: Write the failing content-contract test**

```ts
import { describe, expect, it } from 'vitest';
import { landingCopy } from '../landing-copy';
import {
  galleryVisuals,
  platformVisuals,
  proofVisuals,
  workflowVisuals,
} from '../landing-visuals';

const vocabulary = new Set([
  'crystal', 'lorem', 'ipsum', 'dolor', 'sit', 'amet', 'consectetur',
  'adipiscing', 'elit', 'sed', 'do', 'eiusmod', 'tempor', 'incididunt',
  'ut', 'labore', 'et', 'dolore', 'magna', 'aliqua',
]);

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(collectStrings);
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
}

describe('landing content contract', () => {
  it('keeps every DOM-copy token inside the approved vocabulary', () => {
    const tokens = collectStrings(landingCopy).flatMap(
      (value) => value.toLowerCase().match(/[a-z]+/g) ?? [],
    );
    for (const token of tokens) expect(vocabulary.has(token), token).toBe(true);
  });

  it('uses only approved truthful product sources', () => {
    const visuals = [
      ...workflowVisuals,
      ...platformVisuals,
      ...galleryVisuals.filter((item) => item.kind === 'product'),
      ...proofVisuals,
    ];
    for (const visual of visuals) {
      expect(['/crystal-editor.png', '/crystal-agent.png']).toContain(visual.src);
    }
  });

  it('defines the complete page data shape', () => {
    expect(landingCopy.framer.wordmarks).toHaveLength(8);
    expect(landingCopy.framer.workflow.chapters).toHaveLength(4);
    expect(landingCopy.framer.platform.tiles).toHaveLength(10);
    expect(landingCopy.framer.gallery.tiles).toHaveLength(8);
    expect(landingCopy.framer.proof.chapters).toHaveLength(3);
  });
});
```

- [ ] **Step 2: Run the test to verify RED**

Run: `pnpm --filter=landing test -- --run src/content/__tests__/landing-content.test.ts`

Expected: FAIL because `landing-types.ts`, `landing-visuals.ts`, and the nested copy fields do not exist.

- [ ] **Step 3: Add the shared visual types**

```ts
export type ProductAsset = '/crystal-agent.png' | '/crystal-editor.png';

export type VisualCrop = Readonly<{
  src: ProductAsset;
  position: string;
  scale: number;
}>;

export type GalleryVisual = Readonly<
  | { kind: 'product'; src: ProductAsset; position: string; span: 'lead' | 'wide' | 'portrait' }
  | { kind: 'artwork'; motif: 'mark' | 'grid' | 'type' | 'contour'; span: 'wide' | 'portrait' }
>;
```

- [ ] **Step 4: Define truthful visual arrays**

```ts
import type { GalleryVisual, VisualCrop } from './landing-types';

export const workflowVisuals = Object.freeze<readonly VisualCrop[]>([
  { src: '/crystal-editor.png', position: '50% 8%', scale: 1 },
  { src: '/crystal-agent.png', position: '50% 16%', scale: 1 },
  { src: '/crystal-editor.png', position: '50% 92%', scale: 1.12 },
  { src: '/crystal-agent.png', position: '72% 48%', scale: 1.08 },
]);

export const platformVisuals = Object.freeze<readonly VisualCrop[]>([
  { src: '/crystal-editor.png', position: '50% 10%', scale: 1 },
  { src: '/crystal-agent.png', position: '65% 40%', scale: 1.1 },
  { src: '/crystal-editor.png', position: '22% 92%', scale: 1.18 },
  { src: '/crystal-agent.png', position: '84% 18%', scale: 1.16 },
  { src: '/crystal-editor.png', position: '78% 88%', scale: 1.22 },
]);

export const galleryVisuals = Object.freeze<readonly GalleryVisual[]>([
  { kind: 'product', src: '/crystal-editor.png', position: '50% 80%', span: 'lead' },
  { kind: 'artwork', motif: 'type', span: 'portrait' },
  { kind: 'artwork', motif: 'contour', span: 'portrait' },
  { kind: 'product', src: '/crystal-agent.png', position: '54% 20%', span: 'wide' },
  { kind: 'artwork', motif: 'mark', span: 'portrait' },
  { kind: 'product', src: '/crystal-editor.png', position: '18% 90%', span: 'portrait' },
  { kind: 'artwork', motif: 'grid', span: 'wide' },
  { kind: 'product', src: '/crystal-agent.png', position: '82% 44%', span: 'wide' },
]);

export const proofVisuals = Object.freeze<readonly VisualCrop[]>([
  { src: '/crystal-editor.png', position: '50% 88%', scale: 1.08 },
  { src: '/crystal-agent.png', position: '50% 18%', scale: 1 },
  { src: '/crystal-editor.png', position: '18% 15%', scale: 1.2 },
]);
```

- [ ] **Step 5: Append the complete long-form contract without breaking the current page**

Keep every current flat field until Task 6 removes the components that consume it. Add the approved long-form fields under `framer`, so Task 1 remains independently type-safe:

```ts
export const landingCopy = Object.freeze({
  brandName: 'Crystal',
  metadataTitle: 'Lorem ipsum',
  metadataDescription: 'Lorem ipsum dolor sit amet',
  skipLink: 'Lorem ipsum dolor sit',
  navigationLabel: 'Lorem ipsum',
  navA: 'Lorem ipsum',
  navB: 'Dolor sit',
  navC: 'Amet consectetur',
  action: 'Lorem ipsum dolor',
  heroEyebrow: 'Lorem ipsum dolor sit amet',
  hero: 'Lorem ipsum dolor sit amet',
  heroSupport: 'Consectetur adipiscing elit sed do eiusmod tempor',
  heroPrimary: 'Lorem ipsum dolor',
  heroSecondary: 'Dolor sit amet',
  productHeading: 'Lorem ipsum',
  productAlt: 'Lorem ipsum dolor sit amet consectetur',
  statement: 'Lorem ipsum dolor sit amet consectetur adipiscing elit',
  statementSupport: 'Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua',
  featureEyebrow: 'Lorem ipsum dolor',
  featureHeading: 'Dolor sit amet consectetur',
  featureLabels: ['Lorem', 'Ipsum', 'Dolor'],
  features: ['Lorem ipsum', 'Dolor sit amet', 'Consectetur adipiscing'],
  featureSupports: [
    'Lorem ipsum dolor sit amet consectetur adipiscing elit',
    'Sed do eiusmod tempor incididunt ut labore et dolore',
    'Magna aliqua lorem ipsum dolor sit amet consectetur',
  ],
  closing: 'Lorem ipsum dolor sit amet',
  closingAction: 'Lorem ipsum',
  framer: {
    navigation: {
    links: ['Lorem ipsum', 'Dolor sit', 'Amet consectetur', 'Adipiscing elit'],
    secondary: 'Lorem ipsum',
    action: 'Dolor sit amet',
  },
    hero: {
    title: 'Lorem ipsum dolor sit amet consectetur adipiscing elit',
    primary: 'Lorem ipsum dolor',
    secondary: 'Dolor sit amet',
    utility: 'Lorem ipsum dolor sit amet consectetur',
    theaterHeading: 'Lorem ipsum',
    editorAlt: 'Lorem ipsum dolor sit amet consectetur',
    agentAlt: 'Dolor sit amet consectetur adipiscing elit',
  },
    wordmarks: [
    'Lorem', 'Ipsum', 'Dolor', 'Amet', 'Consectetur', 'Adipiscing', 'Eiusmod', 'Aliqua',
  ],
    workflow: {
    title: 'Lorem ipsum dolor sit amet consectetur',
    action: 'Lorem ipsum dolor',
    chapters: [
      { title: 'Lorem ipsum dolor', support: 'Lorem ipsum dolor sit amet consectetur adipiscing elit', action: 'Dolor sit amet' },
      { title: 'Dolor sit amet', support: 'Consectetur adipiscing elit sed do eiusmod tempor', action: 'Lorem ipsum' },
      { title: 'Consectetur adipiscing', support: 'Sed do eiusmod tempor incididunt ut labore et dolore', action: 'Dolor sit' },
      { title: 'Eiusmod tempor', support: 'Lorem ipsum dolor sit amet consectetur adipiscing', action: 'Amet consectetur' },
    ],
  },
    platform: {
    title: 'Lorem ipsum dolor sit amet consectetur',
    tiles: [
      'Lorem ipsum', 'Dolor sit', 'Amet consectetur', 'Adipiscing elit', 'Sed do',
      'Eiusmod tempor', 'Incididunt ut', 'Labore et', 'Dolore magna', 'Aliqua lorem',
    ],
  },
    gallery: {
    title: 'Lorem ipsum dolor',
    action: 'Dolor sit amet',
    tiles: ['Lorem ipsum', 'Dolor sit', 'Amet consectetur', 'Adipiscing elit', 'Sed do', 'Eiusmod tempor', 'Labore et', 'Magna aliqua'],
  },
    proof: {
    chapters: [
      { title: 'Lorem ipsum dolor sit amet', support: 'Consectetur adipiscing elit sed do eiusmod tempor' },
      { title: 'Dolor sit amet consectetur', support: 'Lorem ipsum dolor sit amet adipiscing elit' },
      { title: 'Consectetur adipiscing elit', support: 'Sed do eiusmod tempor incididunt ut labore' },
    ],
  },
    closing: {
    title: 'Lorem ipsum dolor sit amet',
    prompt: 'Lorem ipsum dolor sit amet consectetur',
    utility: 'Dolor sit amet',
  },
    footer: {
    groups: [
      ['Lorem ipsum', 'Dolor sit', 'Amet consectetur'],
      ['Adipiscing elit', 'Sed do', 'Eiusmod tempor'],
      ['Incididunt ut', 'Labore et', 'Dolore magna'],
    ],
    },
  },
} as const);
```

- [ ] **Step 6: Run the focused test and static checks**

Run:

```bash
pnpm --filter=landing test -- --run src/content/__tests__/landing-content.test.ts
pnpm --filter=landing check-types
```

Expected: both commands PASS.

- [ ] **Step 7: Commit the content contract**

```bash
git add apps/landing/src/content/landing-copy.ts apps/landing/src/content/landing-types.ts apps/landing/src/content/landing-visuals.ts apps/landing/src/content/__tests__/landing-content.test.ts
git commit -m "refactor(landing): define full page content contract"
```

---

### Task 2: Rebuild the navigation, hero, and Crystal Product Theater

**Files:**
- Create: `apps/landing/src/components/navigation.module.css`
- Create: `apps/landing/src/components/hero.module.css`
- Create: `apps/landing/src/components/product-theater.tsx`
- Create: `apps/landing/src/components/product-theater.module.css`
- Modify: `apps/landing/src/components/navigation.tsx`
- Modify: `apps/landing/src/components/hero.tsx`
- Modify: `apps/landing/src/components/landing-page.tsx`
- Modify: `apps/landing/src/components/landing-page.module.css`
- Modify: `apps/landing/src/components/__tests__/landing-page.test.tsx`

**Interfaces:**
- Consumes: `landingCopy.framer.navigation`, `landingCopy.framer.hero`, `CrystalMark`.
- Produces: `Navigation()`, `Hero()`, and `ProductTheater()` used by `LandingPage`.

- [ ] **Step 1: Replace the first-fold test with the new contract and verify RED**

```tsx
it('opens with the Framer-density hero and truthful Crystal theater', () => {
  const { container } = render(<LandingPage />);
  const hero = container.querySelector('[data-section="hero"]');
  const theater = container.querySelector('[data-section="product-theater"]');

  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  expect(hero?.querySelectorAll('a')).toHaveLength(2);
  expect(hero?.querySelector('[data-hero-utility]')).toBeTruthy();
  expect(theater?.querySelectorAll('img')).toHaveLength(2);
  expect(
    Array.from(theater?.querySelectorAll('img') ?? []).map((image) => image.getAttribute('src')),
  ).toEqual(expect.arrayContaining([
    expect.stringContaining('crystal-editor.png'),
    expect.stringContaining('crystal-agent.png'),
  ]));
  expect(theater?.querySelector('button')).toBeNull();
});

it('matches the compact navigation contract', () => {
  render(<LandingPage />);
  const navigation = screen.getByRole('navigation');
  expect(within(navigation).getAllByRole('link')).toHaveLength(7);
  expect(within(navigation).getByText('Crystal')).toBeTruthy();
});
```

Run: `pnpm --filter=landing test -- --run src/components/__tests__/landing-page.test.tsx`

Expected: FAIL because the current hero has no utility line, the old product showcase has one image, and navigation exposes four links.

- [ ] **Step 2: Implement the page-order change and Product Theater markup**

```tsx
export function ProductTheater(): JSX.Element {
  return (
    <section className={styles.section} data-section="product-theater" id="product-theater">
      <h2 className={styles.visuallyHidden}>{landingCopy.framer.hero.theaterHeading}</h2>
      <div className={styles.stage}>
        <div aria-hidden="true" className={styles.focusField} />
        <figure className={styles.editorFrame}>
          <Image alt={landingCopy.framer.hero.editorAlt} fill priority sizes="(max-width: 800px) 120vw, 1180px" src="/crystal-editor.png" />
        </figure>
        <figure className={styles.agentFrame}>
          <Image alt={landingCopy.framer.hero.agentAlt} fill sizes="(max-width: 800px) 90vw, 720px" src="/crystal-agent.png" />
        </figure>
        <span aria-hidden="true" className={styles.playIndicator}>▶</span>
      </div>
    </section>
  );
}
```

Update `LandingPage` so the first children of `<main>` are `<Hero />` and `<ProductTheater />`; keep the old lower sections temporarily until later tasks replace them.

- [ ] **Step 3: Rebuild the hero and navigation markup**

```tsx
export function Hero(): JSX.Element {
  return (
    <section className={styles.hero} data-section="hero">
      <div className={styles.inner}>
        <h1>{landingCopy.framer.hero.title}</h1>
        <div className={styles.bottomRow}>
          <div className={styles.actions}>
            <a className={styles.primary} href="#product-theater">{landingCopy.framer.hero.primary}</a>
            <a className={styles.secondary} href="#workflow">{landingCopy.framer.hero.secondary}</a>
          </div>
          <p data-hero-utility>{landingCopy.framer.hero.utility}</p>
        </div>
      </div>
    </section>
  );
}
```

`Navigation` must render the skip link outside `<nav>`, four center links, one right secondary link, and one black action. Anchor targets are `#workflow`, `#platform`, `#gallery`, `#proof`, and `#closing`.

- [ ] **Step 4: Implement the exact first-fold geometry**

```css
.hero {
  min-height: 304px;
  padding: 78px 32px 40px;
}

.inner {
  width: min(100%, 1216px);
  margin: 0 auto;
}

.inner h1 {
  max-width: 840px;
  margin: 0;
  font-size: clamp(54px, 5.4vw, 72px);
  font-weight: 570;
  letter-spacing: -0.058em;
  line-height: 1;
}

.bottomRow {
  display: flex;
  align-items: end;
  justify-content: space-between;
  gap: 32px;
  margin-top: 34px;
}
```

The theater stage uses `min-height: 680px`, `border: 1px solid var(--line)`, `border-radius: 28px`, `background: var(--soft)`, and `overflow: hidden`. The editor fills most of the stage; the agent frame is a smaller elevated crop. Use one pale-blue radial focus field with opacity below 0.7.

- [ ] **Step 5: Run the first-fold test and checks**

Run:

```bash
pnpm --filter=landing test -- --run src/components/__tests__/landing-page.test.tsx
pnpm --filter=landing check-types
pnpm --filter=landing lint
```

Expected: all commands PASS.

- [ ] **Step 6: Capture the first visual checkpoint**

Run the landing on port 3002 and capture 1440×1000 plus 390×844 screenshots. Verify the desktop headline occupies 2–3 lines, the theater begins within the first viewport, the utility line aligns right, both real images are readable, and mobile has no horizontal overflow.

- [ ] **Step 7: Commit the first fold**

```bash
git add apps/landing/src/components/navigation.tsx apps/landing/src/components/navigation.module.css apps/landing/src/components/hero.tsx apps/landing/src/components/hero.module.css apps/landing/src/components/product-theater.tsx apps/landing/src/components/product-theater.module.css apps/landing/src/components/landing-page.tsx apps/landing/src/components/landing-page.module.css apps/landing/src/components/__tests__/landing-page.test.tsx
git commit -m "feat(landing): rebuild Framer-style first fold"
```

---

### Task 3: Add the wordmark band and four workflow chapters

**Files:**
- Create: `apps/landing/src/components/trust-band.tsx`
- Create: `apps/landing/src/components/trust-band.module.css`
- Create: `apps/landing/src/components/workflow-section.tsx`
- Create: `apps/landing/src/components/workflow-chapter.tsx`
- Create: `apps/landing/src/components/workflow.module.css`
- Modify: `apps/landing/src/components/landing-page.tsx`
- Modify: `apps/landing/src/components/__tests__/landing-page.test.tsx`

**Interfaces:**
- Consumes: `landingCopy.framer.wordmarks`, `landingCopy.framer.workflow.chapters`, and `workflowVisuals`.
- Produces: `TrustBand()`, `WorkflowSection()`, and `WorkflowChapter({ index }: { index: number })`.

- [ ] **Step 1: Add the workflow contract test and verify RED**

```tsx
it('renders a neutral wordmark band and four truthful workflow chapters', () => {
  const { container } = render(<LandingPage />);
  const band = container.querySelector('[data-section="trust-band"]');
  const workflow = container.querySelector('[data-section="workflow"]');

  expect(band?.querySelectorAll('[data-wordmark]')).toHaveLength(8);
  expect(workflow?.querySelectorAll('[data-workflow-chapter]')).toHaveLength(4);
  expect(workflow?.querySelectorAll('img')).toHaveLength(4);
  expect(workflow?.querySelectorAll('button,input,form')).toHaveLength(0);
});
```

Run: `pnpm --filter=landing test -- --run src/components/__tests__/landing-page.test.tsx`

Expected: FAIL because neither section exists.

- [ ] **Step 2: Implement `TrustBand`**

```tsx
export function TrustBand(): JSX.Element {
  return (
    <section aria-label={landingCopy.navigationLabel} className={styles.band} data-section="trust-band">
      <div className={styles.grid}>
        {landingCopy.framer.wordmarks.map((wordmark, index) => (
          <span data-wordmark key={`${wordmark}-${index}`}>{wordmark}</span>
        ))}
      </div>
    </section>
  );
}
```

Use a centered 4×2 desktop grid, 2×4 mobile grid, at least 260px desktop height, and varied `font-weight`/`letter-spacing` through `:nth-child` selectors only.

- [ ] **Step 3: Implement the chapter component**

```tsx
type WorkflowChapterProps = Readonly<{ index: number }>;

export function WorkflowChapter({ index }: WorkflowChapterProps): JSX.Element {
  const copy = landingCopy.framer.workflow.chapters[index];
  const visual = workflowVisuals[index];
  if (!copy || !visual) throw new RangeError(`Unknown workflow chapter: ${index}`);

  return (
    <article className={styles.chapter} data-workflow-chapter>
      <div className={styles.visual}>
        <Image
          alt={copy.title}
          fill
          sizes="(max-width: 800px) 120vw, 1120px"
          src={visual.src}
          style={{ objectPosition: visual.position, transform: `scale(${visual.scale})` }}
        />
        <aside aria-hidden="true" className={styles.annotationRail}>
          <span>{copy.action}</span>
          <i />
          <i />
          <i />
        </aside>
      </div>
      <footer>
        <h3>{copy.title}</h3>
        <p>{copy.support}</p>
        <a href="#closing">{copy.action}</a>
      </footer>
    </article>
  );
}
```

- [ ] **Step 4: Implement `WorkflowSection` and insert both new sections**

```tsx
export function WorkflowSection(): JSX.Element {
  return (
    <section className={styles.workflow} data-section="workflow" id="workflow">
      <header className={styles.heading}>
        <h2>{landingCopy.framer.workflow.title}</h2>
        <a href="#closing">{landingCopy.framer.workflow.action}</a>
      </header>
      <div className={styles.chapters}>
        {landingCopy.framer.workflow.chapters.map((chapter, index) => (
          <WorkflowChapter index={index} key={chapter.title} />
        ))}
      </div>
    </section>
  );
}
```

Insert `<TrustBand />` after `<ProductTheater />` and `<WorkflowSection />` after `<TrustBand />`.

- [ ] **Step 5: Implement chapter geometry and responsive crops**

Each chapter is 680–760px desktop with a bordered visual well taking at least 78% of its height. Odd chapters place the annotation rail left; even chapters place it right. At `max-width: 800px`, the chapter becomes one column, the rail overlays the image edge, and the product image uses a 125–145% width crop instead of shrinking the interface.

Use this baseline:

```css
.chapter {
  display: grid;
  grid-template-rows: minmax(500px, 1fr) auto;
  min-height: 700px;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 26px;
  background: var(--soft);
}

.chapter footer {
  display: grid;
  grid-template-columns: 1fr minmax(240px, 0.7fr) auto;
  gap: 32px;
  align-items: center;
  padding: 24px;
  border-top: 1px solid var(--line);
  background: var(--canvas);
}
```

- [ ] **Step 6: Run tests and commit**

```bash
pnpm --filter=landing test
pnpm --filter=landing check-types
pnpm --filter=landing lint
git add apps/landing/src/components/trust-band.tsx apps/landing/src/components/trust-band.module.css apps/landing/src/components/workflow-section.tsx apps/landing/src/components/workflow-chapter.tsx apps/landing/src/components/workflow.module.css apps/landing/src/components/landing-page.tsx apps/landing/src/components/__tests__/landing-page.test.tsx
git commit -m "feat(landing): add full workflow chapters"
```

Expected: all commands PASS and the page now exceeds 4,500px on desktop.

---

### Task 4: Build the platform bento

**Files:**
- Create: `apps/landing/src/components/platform-grid.tsx`
- Create: `apps/landing/src/components/platform-grid.module.css`
- Modify: `apps/landing/src/components/landing-page.tsx`
- Modify: `apps/landing/src/components/__tests__/landing-page.test.tsx`

**Interfaces:**
- Consumes: `landingCopy.framer.platform.tiles`, `platformVisuals`, and `CrystalMark`.
- Produces: `PlatformGrid()` with ten non-claiming visual tiles.

- [ ] **Step 1: Add the bento test and verify RED**

```tsx
it('renders the ten-tile non-claiming platform grid', () => {
  const { container } = render(<LandingPage />);
  const platform = container.querySelector('[data-section="platform"]');
  expect(platform?.querySelectorAll('[data-platform-tile]')).toHaveLength(10);
  expect(platform?.querySelectorAll('[data-product-crop]')).toHaveLength(5);
  expect(platform?.querySelectorAll('[data-abstract-graphic]')).toHaveLength(5);
  expect(platform?.querySelectorAll('button,input,form')).toHaveLength(0);
});
```

Run: `pnpm --filter=landing test -- --run src/components/__tests__/landing-page.test.tsx`

Expected: FAIL because `[data-section="platform"]` does not exist.

- [ ] **Step 2: Implement tile variants without invented metrics**

```tsx
export function PlatformGrid(): JSX.Element {
  return (
    <section className={styles.section} data-section="platform" id="platform">
      <h2>{landingCopy.framer.platform.title}</h2>
      <div className={styles.grid}>
        {landingCopy.framer.platform.tiles.map((label, index) => {
          const visual = platformVisuals[index];
          return (
            <article className={styles.tile} data-platform-tile key={label}>
              <h3>{label}</h3>
              {visual ? (
                <div className={styles.crop} data-product-crop>
                  <Image alt={label} fill sizes="(max-width: 800px) 100vw, 50vw" src={visual.src} style={{ objectPosition: visual.position, transform: `scale(${visual.scale})` }} />
                </div>
              ) : (
                <div aria-hidden="true" className={styles.abstract} data-abstract-graphic>
                  <span /><span /><span /><span />
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
```

- [ ] **Step 3: Implement the asymmetric 12-column desktop layout**

```css
.grid {
  display: grid;
  grid-auto-rows: 236px;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  border-top: 1px solid var(--line);
  border-left: 1px solid var(--line);
}

.tile {
  position: relative;
  grid-column: span 3;
  overflow: hidden;
  border-right: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  background: var(--soft);
}

.tile:nth-child(1), .tile:nth-child(8) { grid-column: span 7; grid-row: span 2; }
.tile:nth-child(2), .tile:nth-child(3), .tile:nth-child(7), .tile:nth-child(9) { grid-column: span 5; }
.tile:nth-child(4), .tile:nth-child(5), .tile:nth-child(6) { grid-column: span 4; }
.tile:nth-child(10) { grid-column: 1 / -1; }
```

At `max-width: 900px`, use two equal columns. At `max-width: 620px`, use one column and 280–400px tile heights based on whether a product crop is present.

- [ ] **Step 4: Insert the platform grid, run tests, and commit**

Insert `<PlatformGrid />` after `<WorkflowSection />`.

```bash
pnpm --filter=landing test
pnpm --filter=landing check-types
pnpm --filter=landing lint
git add apps/landing/src/components/platform-grid.tsx apps/landing/src/components/platform-grid.module.css apps/landing/src/components/landing-page.tsx apps/landing/src/components/__tests__/landing-page.test.tsx
git commit -m "feat(landing): add asymmetric platform grid"
```

Expected: all commands PASS and desktop page height exceeds 6,000px.

---

### Task 5: Add the artifact gallery and three proof chapters

**Files:**
- Create: `apps/landing/src/components/artifact-gallery.tsx`
- Create: `apps/landing/src/components/artifact-gallery.module.css`
- Create: `apps/landing/src/components/proof-chapter.tsx`
- Create: `apps/landing/src/components/proof-chapters.module.css`
- Modify: `apps/landing/src/components/landing-page.tsx`
- Modify: `apps/landing/src/components/__tests__/landing-page.test.tsx`

**Interfaces:**
- Consumes: `landingCopy.framer.gallery`, `galleryVisuals`, `landingCopy.framer.proof.chapters`, and `proofVisuals`.
- Produces: `ArtifactGallery()` and `ProofChapter({ index }: { index: number })`.

- [ ] **Step 1: Add lower-page structure tests and verify RED**

```tsx
it('renders an eight-tile artifact mosaic and three proof chapters without endorsements', () => {
  const { container } = render(<LandingPage />);
  const gallery = container.querySelector('[data-section="gallery"]');
  const proof = container.querySelector('[data-section="proof"]');

  expect(gallery?.querySelectorAll('[data-gallery-tile]')).toHaveLength(8);
  expect(proof?.querySelectorAll('[data-proof-chapter]')).toHaveLength(3);
  expect(container.querySelector('[data-testimonial]')).toBeNull();
  expect(container.querySelector('[data-customer-logo]')).toBeNull();
  expect(container.querySelector('[data-metric]')).toBeNull();
});
```

Run: `pnpm --filter=landing test -- --run src/components/__tests__/landing-page.test.tsx`

Expected: FAIL because the gallery and proof sections do not exist.

- [ ] **Step 2: Implement gallery tile variants**

```tsx
export function ArtifactGallery(): JSX.Element {
  return (
    <section className={styles.section} data-section="gallery" id="gallery">
      <header><h2>{landingCopy.framer.gallery.title}</h2><a href="#closing">{landingCopy.framer.gallery.action}</a></header>
      <div className={styles.grid}>
        {galleryVisuals.map((visual, index) => {
          const label = landingCopy.framer.gallery.tiles[index];
          return (
            <figure className={styles[visual.span]} data-gallery-tile key={label}>
              {visual.kind === 'product' ? (
                <Image alt={label} fill sizes="(max-width: 700px) 100vw, 60vw" src={visual.src} style={{ objectPosition: visual.position }} />
              ) : (
                <div aria-hidden="true" className={styles[visual.motif]}><CrystalMark /></div>
              )}
              <figcaption>{label}</figcaption>
            </figure>
          );
        })}
      </div>
    </section>
  );
}
```

The lead tile spans seven of twelve columns and two rows. Portrait tiles span 2–3 columns. The remaining wide tiles complete each row without empty grid cells. On mobile every tile spans one column and product crops remain at least 340px tall.

- [ ] **Step 3: Implement the reusable proof chapter**

```tsx
type ProofChapterProps = Readonly<{ index: number }>;

export function ProofChapter({ index }: ProofChapterProps): JSX.Element {
  const copy = landingCopy.framer.proof.chapters[index];
  const visual = proofVisuals[index];
  if (!copy || !visual) throw new RangeError(`Unknown proof chapter: ${index}`);

  return (
    <article className={styles.chapter} data-proof-chapter>
      <header><h2>{copy.title}</h2><p>{copy.support}</p></header>
      <div className={styles.visual}>
        <Image alt={copy.title} fill sizes="(max-width: 800px) 130vw, 1180px" src={visual.src} style={{ objectPosition: visual.position, transform: `scale(${visual.scale})` }} />
        <div aria-hidden="true" className={styles.gridOverlay} />
      </div>
    </article>
  );
}
```

The first proof chapter uses a horizontal state strip, the second uses a product/copy split, and the third uses a large mosaic crop. Select the layout through `:nth-child` selectors on the proof-section wrapper rather than boolean props.

- [ ] **Step 4: Insert gallery and proof sections**

```tsx
<ArtifactGallery />
<section className={styles.proofSection} data-section="proof" id="proof">
  {landingCopy.framer.proof.chapters.map((chapter, index) => (
    <ProofChapter index={index} key={chapter.title} />
  ))}
</section>
```

Place them after `<PlatformGrid />`.

- [ ] **Step 5: Run tests, capture a middle/lower screenshot, and commit**

```bash
pnpm --filter=landing test
pnpm --filter=landing check-types
pnpm --filter=landing lint
git add apps/landing/src/components/artifact-gallery.tsx apps/landing/src/components/artifact-gallery.module.css apps/landing/src/components/proof-chapter.tsx apps/landing/src/components/proof-chapters.module.css apps/landing/src/components/landing-page.tsx apps/landing/src/components/__tests__/landing-page.test.tsx
git commit -m "feat(landing): add artifact and proof chapters"
```

Expected: all commands PASS, no endorsement/metric selectors exist, and desktop page height exceeds 8,500px.

---

### Task 6: Complete the closing composer, footer, and final semantic order

**Files:**
- Create: `apps/landing/src/components/closing-composer.tsx`
- Create: `apps/landing/src/components/closing-composer.module.css`
- Create: `apps/landing/src/components/footer.tsx`
- Create: `apps/landing/src/components/footer.module.css`
- Modify: `apps/landing/src/components/landing-page.tsx`
- Modify: `apps/landing/src/components/landing-page.module.css`
- Modify: `apps/landing/src/components/__tests__/landing-page.test.tsx`
- Delete: `apps/landing/src/components/product-showcase.tsx`
- Delete: `apps/landing/src/components/editorial-statement.tsx`
- Delete: `apps/landing/src/components/feature-chapter.tsx`
- Delete: `apps/landing/src/components/closing-field.tsx`

**Interfaces:**
- Consumes: `landingCopy.framer.closing`, `landingCopy.framer.footer.groups`, `CrystalMark`.
- Produces: `ClosingComposer()` and `Footer()` and the final page structure.

- [ ] **Step 1: Add the final order and inert-composer tests and verify RED**

```tsx
it('renders the complete approved section order', () => {
  const { container } = render(<LandingPage />);
  const sections = Array.from(container.querySelectorAll('[data-section]')).map(
    (node) => node.getAttribute('data-section'),
  );
  expect(sections).toEqual([
    'hero', 'product-theater', 'trust-band', 'workflow', 'platform',
    'gallery', 'proof', 'closing',
  ]);
});

it('keeps the closing composer visual and non-submitting', () => {
  const { container } = render(<LandingPage />);
  const closing = container.querySelector('[data-section="closing"]');
  expect(closing?.querySelector('[data-inert-composer]')).toBeTruthy();
  expect(closing?.querySelectorAll('form,input,textarea,button')).toHaveLength(0);
  expect(screen.getByRole('contentinfo')).toBeTruthy();
});
```

Run: `pnpm --filter=landing test -- --run src/components/__tests__/landing-page.test.tsx`

Expected: FAIL because old sections still exist and the closing composer/footer do not.

- [ ] **Step 2: Implement the inert closing composer**

```tsx
export function ClosingComposer(): JSX.Element {
  return (
    <section className={styles.section} data-section="closing" id="closing">
      <div className={styles.inner}>
        <h2>{landingCopy.framer.closing.title}</h2>
        <div aria-label={landingCopy.framer.closing.prompt} className={styles.composer} data-inert-composer role="img">
          <span>{landingCopy.framer.closing.prompt}</span>
          <footer>
            <small>{landingCopy.framer.closing.utility}</small>
            <i aria-hidden="true">↑</i>
          </footer>
        </div>
      </div>
    </section>
  );
}
```

Use at least 900px section height on desktop, centered 54–64px heading, 580–680px composer width, and a soft raised surface. On mobile reduce section height to content-driven 680–760px.

- [ ] **Step 3: Implement the footer**

```tsx
export function Footer(): JSX.Element {
  return (
    <footer className={styles.footer}>
      <a className={styles.brand} href="#main-content"><CrystalMark /><span>{landingCopy.brandName}</span></a>
      <div className={styles.groups}>
        {landingCopy.framer.footer.groups.map((group, groupIndex) => (
          <nav aria-label={`${landingCopy.navigationLabel} ${groupIndex + 1}`} key={group[0]}>
            {group.map((label) => <a href="#main-content" key={label}>{label}</a>)}
          </nav>
        ))}
      </div>
    </footer>
  );
}
```

- [ ] **Step 4: Replace old lower sections and delete obsolete components**

`LandingPage` becomes:

```tsx
export function LandingPage(): JSX.Element {
  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#main-content">{landingCopy.skipLink}</a>
      <Navigation />
      <main id="main-content">
        <Hero />
        <ProductTheater />
        <TrustBand />
        <WorkflowSection />
        <PlatformGrid />
        <ArtifactGallery />
        <section className={styles.proofSection} data-section="proof" id="proof">
          {landingCopy.framer.proof.chapters.map((chapter, index) => <ProofChapter index={index} key={chapter.title} />)}
        </section>
        <ClosingComposer />
      </main>
      <Footer />
    </div>
  );
}
```

Delete the four obsolete files only after no import references remain. Confirm with:

```bash
rg -n "ProductShowcase|EditorialStatement|FeatureChapter|ClosingField" apps/landing/src
```

Expected: no matches.

- [ ] **Step 5: Run the complete test suite and commit**

```bash
pnpm --filter=landing test
pnpm --filter=landing check-types
pnpm --filter=landing lint
git add apps/landing/src/components
git commit -m "feat(landing): complete long-form page architecture"
```

Expected: all commands PASS and rendered `[data-section]` order matches the approved architecture exactly.

---

### Task 7: Add scroll motion, reduced-motion parity, and final responsive polish

**Files:**
- Modify: `apps/landing/src/app/globals.css`
- Modify: `apps/landing/src/components/hero.module.css`
- Modify: `apps/landing/src/components/product-theater.module.css`
- Modify: `apps/landing/src/components/workflow.module.css`
- Modify: `apps/landing/src/components/artifact-gallery.module.css`
- Modify: `apps/landing/src/components/closing-composer.module.css`
- Modify: `apps/landing/src/components/__tests__/landing-page.test.tsx`

**Interfaces:**
- Consumes: final static component markup from Tasks 2–6.
- Produces: progressive scroll motion and static reduced-motion parity without JavaScript.

- [ ] **Step 1: Add the reduced-motion contract test and verify RED**

```tsx
it('marks every orchestrated motion surface for the shared reduced-motion policy', () => {
  const { container } = render(<LandingPage />);
  expect(container.querySelectorAll('[data-motion-surface]')).toHaveLength(8);
});
```

Add `data-motion-surface` to the hero inner, Product Theater stage, workflow heading, platform heading, gallery heading, gallery grid, proof wrapper, and closing inner. Run the test before adding all markers.

Expected: FAIL with fewer than eight motion surfaces.

- [ ] **Step 2: Add exact motion markers and CSS progressive enhancement**

```css
@keyframes surface-enter {
  from { opacity: 0; transform: translateY(24px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes theater-focus {
  from { opacity: 0.28; transform: translate3d(-12%, 4%, 0) scale(0.92); }
  to { opacity: 0.68; transform: translate3d(8%, -3%, 0) scale(1.04); }
}

[data-motion-surface] {
  opacity: 1;
  transform: none;
}

@supports (animation-timeline: view()) {
  [data-motion-surface] {
    animation: surface-enter 1ms linear both;
    animation-range: entry 8% cover 26%;
    animation-timeline: view();
  }
}
```

The Product Theater focus field uses `theater-focus`. Gallery tiles use one stagger through `animation-delay` only when the browser supports view timelines.

- [ ] **Step 3: Add reduced-motion parity**

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    scroll-behavior: auto !important;
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }

  [data-motion-surface] {
    opacity: 1 !important;
    transform: none !important;
  }
}
```

- [ ] **Step 4: Verify responsive layout at all required widths**

At 320, 390, 768, 1024, and 1440px, collect:

```js
({
  clientWidth: document.documentElement.clientWidth,
  scrollWidth: document.documentElement.scrollWidth,
  scrollHeight: document.documentElement.scrollHeight,
})
```

Expected at every width: `scrollWidth === clientWidth`. Expected desktop `scrollHeight` is between 9,500 and 11,500px at 1440×1000. Expected mobile height is content-driven and no section uses a sticky scroll trap.

- [ ] **Step 5: Run checks and commit motion/responsive polish**

```bash
pnpm --filter=landing test
pnpm --filter=landing check-types
pnpm --filter=landing lint
git diff --check
git add apps/landing/src/app/globals.css apps/landing/src/components
git commit -m "feat(landing): add restrained scroll motion"
```

Expected: all commands PASS.

---

### Task 8: Production build and visual acceptance

**Files:**
- Modify only files with defects found by the acceptance pass.

**Interfaces:**
- Consumes: complete landing implementation.
- Produces: verified production build, clean worktree, running local preview, and final screenshots.

- [ ] **Step 1: Run the full landing verification suite**

```bash
pnpm --filter=landing test
pnpm --filter=landing check-types
pnpm --filter=landing lint
pnpm --filter=landing build
git diff --check
```

Expected: all commands exit 0. Restore only Next-generated `next-env.d.ts` or `tsconfig.json` formatting changes if the build mutates them.

- [ ] **Step 2: Capture visual acceptance screenshots**

Capture desktop 1440×1000 screenshots at:

- page top,
- workflow introduction,
- second workflow chapter,
- platform grid,
- artifact gallery,
- second proof chapter,
- closing composer.

Capture mobile 390×844 screenshots at:

- page top,
- first workflow chapter,
- platform grid,
- artifact gallery,
- closing composer.

- [ ] **Step 3: Apply visual corrections with focused regression checks**

For every correction, first add or tighten a component assertion when the defect is structural. For CSS-only proportion corrections, record before/after browser metrics and rerun the nearest component test plus lint.

- [ ] **Step 4: Verify console, anchors, and reduced motion**

Expected:

- no browser console errors,
- every navigation anchor lands below the sticky 64px header,
- keyboard focus is visible on all links,
- reduced-motion view shows all content fully visible,
- no form or inert control can receive focus,
- no external product/customer image URL is requested.

- [ ] **Step 5: Commit acceptance corrections if any**

```bash
git add apps/landing
git commit -m "fix(landing): refine full-page visual fidelity"
```

Skip this commit only when Step 3 changed no tracked files.

- [ ] **Step 6: Restart the preview and report completion**

Run: `pnpm --filter=landing exec next dev -p 3002`

Expected: `http://localhost:3002/` returns HTTP 200, `git status --short` is empty, and the final response includes commit IDs plus the desktop/mobile screenshot paths.

---

## Plan Self-Review

- **Spec coverage:** Tasks 2–6 implement every page chapter; Task 7 implements motion, reduced-motion, and responsive requirements; Task 8 covers production and browser acceptance.
- **Truthfulness:** Tasks 1, 2, 3, 4, and 5 constrain product imagery to real local assets and explicitly test the absence of endorsements and invented metrics.
- **Type consistency:** `ProductAsset`, `VisualCrop`, `GalleryVisual`, `workflowVisuals`, `platformVisuals`, `galleryVisuals`, and `proofVisuals` are defined once in Task 1 and consumed with the same names in later tasks.
- **No missing implementation detail:** every task names exact files, interfaces, failing assertions, implementation shape, verification commands, and commit boundaries.
- **Scope:** the work remains contained within `apps/landing` plus this plan/spec pair and produces one independently deployable landing page.
