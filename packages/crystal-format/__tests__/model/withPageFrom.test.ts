import { describe, expect, it } from 'vitest';
import { childrenOf, withPageFrom } from '../../src/model/document';
import { parse } from '../../src/text/parse';

const doc = (text: string) => {
  const r = parse(`<Crystal version="1">${text}</Crystal>`, { mode: 'strict' });
  expect(r.diagnostics).toEqual([]);
  return r.doc;
};

const current = doc(`
  <Tokens id="mine" name="Mine">
    a: color = "#111111"
  </Tokens>
  <Tokens id="code" name="Code">
    old: color = "#000000"
  </Tokens>
  <Page id="home" name="Home"><Rect id="r" x={0} y={0} w={1} h={1} /></Page>
  <Page id="live" name="Live (old)"><Frame id="stale" x={0} y={0} w={1} h={1}><Rect id="stale-child" x={0} y={0} w={1} h={1} /></Frame></Page>`);

const incoming = doc(`
  <Tokens id="code" name="Code">
    accent: color = "#5b3df5"
  </Tokens>
  <Page id="live" name="Live"><Frame id="card" x={0} y={0} w={10} h={10}><Rect id="dot" x={1} y={1} w={1} h={1} /></Frame></Page>`);

describe('withPageFrom', () => {
  it('replaces the page and its nodes, keeping every other page as it was', () => {
    const merged = withPageFrom(current, incoming, 'live', ['code']);
    expect(merged.pages.map((p) => `${p.id}:${p.name}`)).toEqual([
      'home:Home',
      'live:Live',
    ]);
    expect([...merged.nodes.keys()].sort()).toEqual(['card', 'dot', 'r']);
    expect(childrenOf(merged, 'page:live')).toEqual(['card']);
    expect(childrenOf(merged, 'node:card')).toEqual(['dot']);
    expect(merged.childOrder.has('node:stale')).toBe(false);
  });

  it('replaces the named token sets and keeps the rest', () => {
    const merged = withPageFrom(current, incoming, 'live', ['code']);
    expect(
      merged.tokenSets.map(
        (s) => `${s.id}:${s.tokens.map((t) => t.path).join(',')}`,
      ),
    ).toEqual(['mine:a', 'code:accent']);
  });

  it('adds the page last when the document does not have it yet', () => {
    const fresh = withPageFrom(
      doc('<Page id="home" name="Home"></Page>'),
      incoming,
      'live',
    );
    expect(fresh.pages.map((p) => p.id)).toEqual(['home', 'live']);
  });
});
