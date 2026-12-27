import { describe, expect, it } from 'vitest';
import type { CrystalDocument } from '../../src/model/types';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';
import { createTextTokenContext } from '../../src/text/tokenContext';

function document(body: string): CrystalDocument {
  const result = parse(
    `<Crystal version="1" baseFontSize={16}>${body}</Crystal>`,
    { mode: 'strict', dialect: 'agent' },
  );
  expect(result.diagnostics).toEqual([]);
  return result.doc;
}

const TEXT = `<Page id="p" name="Page"><Text id="t" name="T" x={0} y={0} w={80} h={20} typography="{type.body}">Hi</Text></Page>`;
const STYLE = `type.body: typography = {"parts":{"fontFamily":"Inter","fontSize":"{size.body}","fontWeight":"400","lineHeight":"24","letterSpacing":"0"}}`;

describe('createTextTokenContext', () => {
  it('reads and prints a Text style beside a Token its type cannot read', () => {
    const doc = document(
      `<Tokens id="base" name="Base">size.body: fontSize = "18"
size.odd: sizing = "12pt"
${STYLE}</Tokens>${TEXT}`,
    );
    expect(
      print(doc, { agentSyntax: 'css', inlineReferences: true }),
    ).toContain(`typography='{type.body}'`);
  });

  it('holds only the Tokens a source reaches, in every set, when given one', () => {
    const doc = document(
      `<Tokens id="base" name="Base">size.a: sizing = "{size.b} * 2"
size.b: sizing = "8"
size.c: sizing = "9"
size.d: fontSize = "10"
type.body: typography = {"parts":{"fontFamily":"Inter","fontSize":"{size.d}","fontWeight":"400","lineHeight":"24","letterSpacing":"0"}}</Tokens>
<Tokens id="wide" name="Wide">size.b: sizing = "{size.c}"
size.d: fontSize = "11"</Tokens>${TEXT}`,
    );
    const node = doc.nodes.get('t')!;
    const reached = (source?: string) => {
      const context = createTextTokenContext(doc, [], false, source);
      const { values } = context.forNode(node);
      context.dispose();
      return [...values.keys()].sort();
    };
    expect(reached('{size.a}')).toEqual(['size.a', 'size.b', 'size.c']);
    expect(reached('{type.body}')).toEqual(['size.d', 'type.body']);
    expect(reached('{size.none}')).toEqual([]);
    expect(reached()).toHaveLength(5);
  });
});
