import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { documentEquals } from '../../../src/model/document';
import { parse, type ParseOptions } from '../../../src/text/parse';
import { print } from '../../../src/text/print';
import { PROPERTY_TIMEOUT_MS, documentArb } from './_arbitraries';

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

// Parser and printer read one AGENT_DEFAULTS table and one keyword list: what the agent
// syntax prints, the dialect reads back, against the document it was printed from (the
// source a writer always has), as the very same document.
it.prop([documentArb], { numRuns: 120 })(
  'parse(print(doc, { agentSyntax }), { dialect: "agent" }) is doc, strictly and without diagnostics',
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
    // v1 alone reads it back to the very document: no attribute needs the dialect. (A
    // pattern over the text misfires on a `='` inside a JSON string value.)
    const text = print(doc);
    const v1 = parse(text, { mode: 'strict' });
    expect(v1.diagnostics).toEqual([]);
    expect(documentEquals(v1.doc, doc)).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);
