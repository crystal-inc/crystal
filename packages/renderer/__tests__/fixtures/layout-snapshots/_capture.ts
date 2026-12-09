/**
 * One-off baseline generator for the layout-snapshot golden corpus.
 *
 * Underscore-prefixed so vitest's test-discovery glob ignores it — this is
 * NOT a test, it's the script that produces the JSON baselines the test
 * later verifies against.
 *
 * Usage (from the renderer package root):
 *
 *   npx tsx __tests__/fixtures/layout-snapshots/_capture.ts
 *
 * Re-running overwrites every `${id}.json` in this folder. Re-capture only
 * AFTER an intentional change to the layout pipeline AND human verification
 * that the new baselines reflect the desired output — the whole point of
 * this corpus is to make accidental drift loud.
 *
 * The fixtures cover the deterministic TypeScript layout projection used to
 * feed render-core. RTL / CJK / emoji / variable-font scenarios belong in the
 * browser visual-regression corpus, where shaping and rasterization run through
 * the production renderer.
 */
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { layoutTextDoc } from '../../../src/shapes/text/layout';
import type { LayoutOptions } from '../../../src/shapes/text/types';
import {
  buildFragmentFromJson,
  reduceToSnapshot,
  type FixtureFile,
} from './_index';

const __dirname = dirname(fileURLToPath(import.meta.url));

interface FixtureSpec {
  id: string;
  description: string;
  fragmentJson: unknown;
  options: LayoutOptions;
}

const DEFAULT_OPTS: LayoutOptions = {
  boxWidth: 400,
  boxHeight: 400,
  autoResize: 'fixed',
  verticalAlign: 'top',
  textTruncation: 'none',
  maxLines: null,
};

// Helpers for fixture authoring — keep PM JSON literal-shaped so it's easy
// to read at the JSON level.
const para = (
  content: unknown[],
  attrs: Record<string, unknown> = {},
): Record<string, unknown> => ({
  type: 'paragraph',
  attrs: {
    textAlign: 'left',
    paragraphSpacing: 0,
    paragraphIndent: 0,
    ...attrs,
  },
  content,
});
const text = (t: string, marks: unknown[] = []): Record<string, unknown> => ({
  type: 'text',
  marks,
  text: t,
});
const mark = (type: string, value: unknown): Record<string, unknown> => ({
  type,
  attrs: { value, tokenRef: null },
});
const listItem = (paragraphs: unknown[]): Record<string, unknown> => ({
  type: 'list_item',
  content: paragraphs,
});

const FIXTURES: FixtureSpec[] = [
  {
    id: '01-short-single-line',
    description: 'Short single-line ASCII — baseline.',
    fragmentJson: {
      type: 'doc',
      content: [para([text('hello world')])],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '02-multi-paragraph',
    description:
      'Two paragraphs — checks pm offset accounting across the structural close/open tokens.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([text('First paragraph')]),
        para([text('Second paragraph')]),
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '03-wrap-narrow',
    description:
      'Long line forced to wrap by a narrow boxWidth — checks the wrap pass + per-line pm ranges.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([
          text(
            'The quick brown fox jumps over the lazy dog and then some additional words to ensure wrapping',
          ),
        ]),
      ],
    },
    options: { ...DEFAULT_OPTS, boxWidth: 200 },
  },
  {
    id: '04-bold-mark',
    description:
      'Bold mark on the middle run — three contiguous runs sharing a single paragraph.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([
          text('hello '),
          text('bold', [mark('fontWeight', 700)]),
          text(' world'),
        ]),
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '05-italic-mark',
    description: 'Italic mark on a middle run.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([
          text('plain '),
          text('italic', [mark('fontStyle', 'italic')]),
          text(' plain'),
        ]),
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '06-underline-mark',
    description: 'Underline-only textDecoration mark on a middle run.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([
          text('start '),
          text('under', [mark('textDecoration', 'underline')]),
          text(' end'),
        ]),
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '07-strike-mark',
    description: 'Strikethrough textDecoration mark on a middle run.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([
          text('start '),
          text('strike', [mark('textDecoration', 'strike')]),
          text(' end'),
        ]),
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '08-mixed-marks',
    description:
      'Bold + italic + underline-strike overlapping on a single run.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([
          text('plain '),
          text('mixed', [
            mark('fontWeight', 700),
            mark('fontStyle', 'italic'),
            mark('textDecoration', 'underline-strike'),
          ]),
          text(' tail'),
        ]),
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '09-bullet-list',
    description:
      'Three-item bullet list — checks listPrefix glyph + listIndent + per-item pm ranges.',
    fragmentJson: {
      type: 'doc',
      content: [
        {
          type: 'bullet_list',
          attrs: { bulletStyle: 'dot' },
          content: [
            listItem([para([text('Apple')])]),
            listItem([para([text('Banana')])]),
            listItem([para([text('Cherry')])]),
          ],
        },
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '10-ordered-list',
    description:
      'Three-item ordered list — checks "1." / "2." / "3." prefix generation.',
    fragmentJson: {
      type: 'doc',
      content: [
        {
          type: 'ordered_list',
          attrs: { order: 1 },
          content: [
            listItem([para([text('First')])]),
            listItem([para([text('Second')])]),
            listItem([para([text('Third')])]),
          ],
        },
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '11-nested-list',
    description:
      'Bullet list with a nested sub-list — checks two-deep listIndent + parent/child prefix glyphs.',
    fragmentJson: {
      type: 'doc',
      content: [
        {
          type: 'bullet_list',
          attrs: { bulletStyle: 'dot' },
          content: [
            listItem([
              para([text('Outer A')]),
              {
                type: 'bullet_list',
                attrs: { bulletStyle: 'dot' },
                content: [
                  listItem([para([text('Inner A.1')])]),
                  listItem([para([text('Inner A.2')])]),
                ],
              },
            ]),
            listItem([para([text('Outer B')])]),
          ],
        },
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '12-text-align-center',
    description:
      'Center-aligned single paragraph — alignment-offset goes into lineStartX, not into the line metrics.',
    fragmentJson: {
      type: 'doc',
      content: [para([text('Centered text')], { textAlign: 'center' })],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '13-text-align-right',
    description: 'Right-aligned single paragraph.',
    fragmentJson: {
      type: 'doc',
      content: [para([text('Right aligned')], { textAlign: 'right' })],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '14-text-align-justify',
    description:
      'Justified paragraph forced to wrap — checks justifySlack on the non-last lines.',
    fragmentJson: {
      type: 'doc',
      content: [
        para(
          [
            text(
              'Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt',
            ),
          ],
          { textAlign: 'justify' },
        ),
      ],
    },
    options: { ...DEFAULT_OPTS, boxWidth: 240 },
  },
  {
    id: '15-line-height-px',
    description: 'Explicit px line-height — overrides the auto multiplier.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([
          text('line one\n', [mark('lineHeight', { unit: 'px', value: 30 })]),
        ]),
        para([
          text('line two', [mark('lineHeight', { unit: 'px', value: 30 })]),
        ]),
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '16-line-height-percent',
    description: 'Percent line-height — resolves against the run fontSize.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([
          text('first', [mark('lineHeight', { unit: 'percent', value: 150 })]),
        ]),
        para([
          text('second', [mark('lineHeight', { unit: 'percent', value: 150 })]),
        ]),
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '17-font-size-mixed',
    description:
      'Three runs at different fontSize — line.blockSize takes the max run blockSize.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([
          text('small ', [mark('fontSize', 12)]),
          text('medium ', [mark('fontSize', 18)]),
          text('large', [mark('fontSize', 28)]),
        ]),
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '18-font-family-mixed',
    description:
      'Two runs with different fontFamily — checks per-run fontFamily threads through.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([
          text('inter ', [mark('fontFamily', 'Inter')]),
          text('mono', [mark('fontFamily', 'Courier')]),
        ]),
      ],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '19-empty-paragraph',
    description:
      'Empty paragraph between two non-empty ones — checks the caret-tall empty-line height.',
    fragmentJson: {
      type: 'doc',
      content: [para([text('before')]), para([]), para([text('after')])],
    },
    options: DEFAULT_OPTS,
  },
  {
    id: '20-letter-spacing',
    description:
      'letterSpacing mark in px — checks tracking is folded into inlineSize.',
    fragmentJson: {
      type: 'doc',
      content: [
        para([
          text('spread out', [mark('letterSpacing', { unit: 'px', value: 4 })]),
        ]),
      ],
    },
    options: DEFAULT_OPTS,
  },
];

function captureAll(): void {
  if (FIXTURES.length !== 20) {
    throw new Error(`Expected 20 fixtures, got ${FIXTURES.length}.`);
  }
  for (const spec of FIXTURES) {
    const fragment = buildFragmentFromJson(spec.fragmentJson);
    const layout = layoutTextDoc(fragment, spec.options);
    const baseline = reduceToSnapshot(layout);

    const file: FixtureFile = {
      id: spec.id,
      description: spec.description,
      fragmentJson: spec.fragmentJson,
      options: spec.options,
      baseline,
    };

    const outPath = join(__dirname, `${spec.id}.json`);
    writeFileSync(outPath, JSON.stringify(file, null, 2) + '\n', 'utf8');
    console.log(`captured ${spec.id} → ${baseline.lines.length} lines`);
  }
}

captureAll();
