import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { sameCanonical } from '../../../src/model/canonical';
import { documentEquals } from '../../../src/model/document';
import { parse, type ParseOptions } from '../../../src/text/parse';
import { print } from '../../../src/text/print';
import { PROPERTY_TIMEOUT_MS, documentArb } from './_arbitraries';

const LAID_OUT = new Set(['x', 'y', 'w', 'h']);
const modes: readonly ParseOptions['mode'][] = ['strict', 'lenient'];

// P2: the dialect is additive. Every canonical v1 text means the same read as the dialect.
it.prop([documentArb, fc.boolean()], { numRuns: 120 })(
  'parse(print(doc), { dialect: "agent" }) is parse(print(doc)), with and without sources',
  (doc, withSources) => {
    const text = print(doc);
    const sources = withSources ? { sourceDocuments: [doc] } : {};
    for (const mode of modes) {
      const v1 = parse(text, { mode, ...sources });
      const agent = parse(text, { mode, ...sources, dialect: 'agent' });
      expect(agent.diagnostics).toEqual(v1.diagnostics);
      expect(agent.ok).toBe(v1.ok);
      expect(documentEquals(agent.doc, v1.doc)).toBe(true);
    }
  },
  PROPERTY_TIMEOUT_MS,
);

// The agent view's v1 form (inline references) also means the same read as the dialect.
it.prop([documentArb], { numRuns: 80 })(
  'the agent view in v1 reads the same through the dialect',
  (doc) => {
    const text = print(doc, { inlineReferences: true });
    const options = { mode: 'lenient', sourceDocuments: [doc] } as const;
    const v1 = parse(text, options);
    const agent = parse(text, { ...options, dialect: 'agent' });
    expect(agent.diagnostics).toEqual(v1.diagnostics);
    expect(documentEquals(agent.doc, v1.doc)).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);

// P1: parser and printer read one AGENT_DEFAULTS table, one keyword list and one set of
// CSS paint, layout and size codecs: what the agent syntax prints, the dialect reads back
// against the document it was printed from as the very same document.
it.prop([documentArb], { numRuns: 120 })(
  'parse(print(doc, { agentSyntax }), { dialect: "agent", sourceDocuments: [doc] }) is doc, strictly and without diagnostics',
  (doc) => {
    const text = print(doc, { agentSyntax: 'css' });
    const result = parse(text, {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(result.diagnostics).toEqual([]);
    expect(documentEquals(result.doc, doc)).toBe(true);
    expect(print(result.doc, { agentSyntax: 'css' })).toBe(text);
  },
  PROPERTY_TIMEOUT_MS,
);

// Without the source, only what a layout recomputes is left out: a flow child's position
// and a hug / fill size. Everything else reads back exactly, and so does the printed view.
it.prop([documentArb], { numRuns: 120 })(
  'without sources the agent syntax loses only laid-out geometry',
  (doc) => {
    const text = print(doc, { agentSyntax: 'css' });
    const result = parse(text, {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(result.diagnostics).toEqual([]);
    expect([...result.doc.nodes.keys()].sort()).toEqual(
      [...doc.nodes.keys()].sort(),
    );
    for (const [id, node] of doc.nodes) {
      const read = result.doc.nodes.get(id)!.attrs;
      for (const [attr, value] of Object.entries(node.attrs)) {
        if (LAID_OUT.has(attr) && read[attr] === undefined) continue;
        expect(sameCanonical(read[attr], value)).toBe(true);
      }
      for (const attr of Object.keys(read))
        expect(node.attrs[attr]).not.toBeUndefined();
    }
    expect(print(result.doc, { agentSyntax: 'css' })).toBe(text);
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([documentArb], { numRuns: 80 })(
  'the agent syntax loses nothing the agent view keeps',
  (doc) => {
    const options = { mode: 'lenient', sourceDocuments: [doc] } as const;
    const view = parse(print(doc, { inlineReferences: true }), options);
    const spelled = parse(
      print(doc, { inlineReferences: true, agentSyntax: 'css' }),
      { ...options, dialect: 'agent' },
    );
    expect(spelled.diagnostics).toEqual(view.diagnostics);
    expect(documentEquals(spelled.doc, view.doc)).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);

// P4 (property half): canonical text never uses a spelling only the dialect reads.
it.prop([documentArb], { numRuns: 80 })(
  'without agentSyntax the print is canonical v1',
  (doc) => {
    // Strict v1 refuses every dialect-only spelling (a `'…'` value, a CSS value, a size
    // keyword), so a clean strict read of the same document is the proof. A text pattern
    // is not: JSON values (a behavior's title) may hold ` x='` themselves.
    const text = print(doc);
    const read = parse(text, { mode: 'strict' });
    expect(read.diagnostics).toEqual([]);
    expect(documentEquals(read.doc, doc)).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);
