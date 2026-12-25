import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { parse } from '@babel/parser';
import * as csstree from 'css-tree';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { applyEdits } from '../../src/sync';
import { linkedPlan } from '../_linked';

/**
 * After apply, the file parses, the constant holds exactly the text the design
 * has, and nothing else in the file changed. A text that cannot be written
 * becomes an agent task and no write.
 */

/** Text with everything that means something in a source file. */
const copy = fc
  .array(
    fc.oneof(
      { weight: 3, arbitrary: fc.string({ minLength: 1, maxLength: 6 }) },
      {
        weight: 4,
        arbitrary: fc.constantFrom(
          "'",
          '"',
          '`',
          '${',
          '}',
          '{',
          '{{',
          '<',
          '</script',
          '</p>',
          '<!--',
          '>',
          '&',
          '&amp;',
          '\\',
          '\\n',
          '\n',
          '\r',
          '\u2028',
          '//',
          '/*',
          ' ',
          'Don’t',
          "Don't",
          '@if',
          '%',
        ),
      },
    ),
    { minLength: 1, maxLength: 6 },
  )
  .map((parts) => parts.join(''))
  .filter((s) => s.trim() !== '' && s !== 'Hello there');

/** Everything of a tree that is meaning, positions left out. */
const meaning = (ast: unknown): string =>
  JSON.stringify(ast, (key, value: unknown) =>
    ['start', 'end', 'loc', 'extra', 'range', 'raw', 'tokens'].includes(key)
      ? undefined
      : value,
  );

const js = (source: string) =>
  parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'] })
    .program;

const htmlText = (source: string): string => {
  const out: string[] = [];
  const walk = (n: DefaultTreeAdapterTypes.Node) => {
    out.push(n.nodeName);
    if ('attrs' in n)
      out.push(...n.attrs.map((a) => `${a.name}=${JSON.stringify(a.value)}`));
    if (n.nodeName === '#text')
      out.push(
        JSON.stringify((n as DefaultTreeAdapterTypes.TextNode).value.trim()),
      );
    if ('childNodes' in n) n.childNodes.forEach(walk);
  };
  walk(parseFragment(source));
  return out.join('|');
};

interface Place {
  name: string;
  file: string;
  /** the source, given how the text is spelled in it */
  source: (spelled: string) => string;
  /** the meaning of a source; `HOLE` stands for the text */
  read: (source: string) => string;
}

const HOLE = 'Hello there';
const surroundings = (line: string) => `import x from 'x';
const other = { name: 'Other', size: 12 };
${line}
export const last = [\`tail\`, "it's"];
`;

const places: Place[] = [
  {
    name: "a '…' string",
    file: 'a.ts',
    source: (s) => surroundings(`const a = '${s}';`),
    read: (t) => meaning(js(t)),
  },
  {
    name: 'a "…" string',
    file: 'a.ts',
    source: (s) => surroundings(`const a = { b: "${s}", c: 1 };`),
    read: (t) => meaning(js(t)),
  },
  {
    name: 'a `…` template',
    file: 'a.ts',
    source: (s) => surroundings(`const a = \`${s}\`;`),
    read: (t) =>
      meaning(js(t)).replace(
        /"value":\{"cooked":("(?:[^"\\]|\\.)*")\}/g,
        '"value":$1',
      ),
  },
  {
    name: 'a JSX attribute',
    file: 'a.tsx',
    source: (s) => surroundings(`const a = <Card title="${s}" n={2} />;`),
    read: (t) => meaning(js(t)),
  },
  {
    name: 'JSX text',
    file: 'a.tsx',
    source: (s) => surroundings(`const a = <p className="b">${s}</p>;`),
    read: (t) => meaning(js(t)),
  },
  {
    name: 'a string in a Svelte script',
    file: 'a.svelte',
    source: (s) =>
      `<script lang="ts">\n  const a = '${s}';\n</script>\n<p>Tail</p>`,
    read: (t) => {
      const at = t.indexOf('>') + 1;
      const end = t.indexOf('</script>');
      return meaning(js(t.slice(at, end))) + t.slice(end);
    },
  },
  {
    name: 'HTML text',
    file: 'a.html',
    source: (s) => `<main><p class="b">${s}</p><p>Tail</p></main>`,
    read: htmlText,
  },
  {
    name: 'Vue text',
    file: 'a.vue',
    source: (s) => `<template><p class="b">${s}</p><p>Tail</p></template>`,
    read: (t) => htmlText(t.replace(/<\/?template>/g, '')),
  },
  {
    name: 'an HTML attribute',
    file: 'a.html',
    source: (s) => `<main><input placeholder="${s}" size="2"></main>`,
    read: htmlText,
  },
  {
    name: 'a CSS string',
    file: 'a.css',
    source: (s) => `.a { gap: 2px; font-family: "${s}"; }\n.b { gap: 3px }`,
    read: (t) => {
      const ast = csstree.parse(t, {
        onParseError: (e) => {
          throw e;
        },
      });
      return JSON.stringify(csstree.toPlainObject(ast));
    },
  },
];

/** The text as a tree prints it, so `HOLE` in one tree can become it. */
const inJson = (s: string) => JSON.stringify(s).slice(1, -1);

describe.each(places)('writing text into $name', (place) => {
  const plan = (text: string) => {
    const sources = new Map([[place.file, place.source(HOLE)]]);
    const { plan } = linkedPlan({
      sources,
      bindings: [
        {
          node: 'title',
          attr: 'text',
          file: place.file,
          literal: (l) => l.kind === 'string' && l.raw === HOLE,
        },
      ],
      shows: { title: { text: HOLE } },
      design: { title: { text } },
    });
    return { plan, after: applyEdits(sources, plan.edits).get(place.file) };
  };

  it('writes plain words', () => {
    expect(plan('Choose a plan').after).toBe(place.source('Choose a plan'));
  });

  it.prop([copy], { numRuns: 300 })(
    'changes the text and nothing else, or asks an agent',
    (text) => {
      const { plan: p, after } = plan(text);
      if (after === undefined) {
        expect(p.edits).toEqual([]);
        expect(p.agent).toHaveLength(1);
        return;
      }
      const wanted = place
        .read(place.source(HOLE))
        .replace(inJson(HOLE), () => inJson(text));
      const trimmed = place
        .read(place.source(HOLE))
        .replace(inJson(HOLE), () => inJson(text.trim()));
      expect([wanted, trimmed]).toContain(place.read(after));
    },
  );
});
