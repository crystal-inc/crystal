import { describe, it, expect } from 'vitest';
import { analyzeSource } from '../../src/cli/analyze';

describe('analyzeSource', () => {
  it('maps createRectangle + resize + fills to registry method keys', () => {
    const code = `
      export async function run(u: any) {
        await u.edit('x', (tx: any) => {
          const r = tx.createRectangle();
          r.width = 10;
          r.fills = [{ type: 'gradient' }];
          return r.ref;
        });
      }`;
    const { methods } = analyzeSource(code);
    expect(methods.has('node.create')).toBe(true);      // createRectangle
    expect(methods.has('node.transform')).toBe(true);   // .width =
    expect(methods.has('node.gradientFill')).toBe(true);// .fills =
  });

  it('flags a universal-looking call it cannot map as unknown, not silently dropped', () => {
    const { methods, unknown } = analyzeSource('u.createWeirdThing();');
    expect(methods.size).toBe(0);
    expect(unknown.has('createWeirdThing')).toBe(true);
  });

  it('ignores non-API identifiers', () => {
    const { methods, unknown } = analyzeSource('const a = Math.max(1, 2); console.log(a);');
    expect(methods.size).toBe(0);
    expect(unknown.size).toBe(0);
  });

  it('resolves create-config object KEYS to capabilities (config-on-create form)', () => {
    const code = `
      export function run(tx: any) {
        tx.createRectangle({ fills: [linearGradient({ angle: 0, stops: [] })], cornerRadius: 8 });
      }`;
    const { methods } = analyzeSource(code);
    expect(methods.has('node.create')).toBe(true);         // createRectangle callee
    expect(methods.has('node.gradientFill')).toBe(true);   // via the `fills` config key
    expect(methods.has('node.cornerRadius')).toBe(true);   // via the `cornerRadius` config key
  });

  it('resolves a config-only field (no property-set spelling) via the descriptor', () => {
    // Neither `clipContent` nor `effects` appears as a settable-property syntactic
    // name — both resolve ONLY through descriptorForConfigField, proving the
    // descriptor is the SSOT for config-only fields. `effects` is now a writable
    // config field (the `node.dropShadow` row OWNS it: configField 'effects',
    // op set-effects), so it resolves to `node.dropShadow`.
    const { methods } = analyzeSource('tx.createFrame({ clipContent: true, effects: [] });');
    expect(methods.has('node.clipContent')).toBe(true);
    expect(methods.has('node.dropShadow')).toBe(true); // effects → node.dropShadow via the descriptor configField row
  });

  it('ignores a config key with no descriptor row — no crash', () => {
    const analyze = () => analyzeSource('tx.createRectangle({ nonsenseField: 1 });');
    expect(analyze).not.toThrow();
    const { methods } = analyze();
    expect(methods.has('node.create')).toBe(true); // the create call is still counted
    expect([...methods].some((m) => m.includes('nonsense'))).toBe(false);
  });

  it('does not treat a nested non-create call config as create-config keys', () => {
    // `linearGradient({ stops })` has an Identifier callee (not `create*`), so its
    // object keys must NOT be mis-read as capabilities.
    const { methods, unknown } = analyzeSource('linearGradient({ angle: 0, stops: [] });');
    expect(methods.size).toBe(0);
    expect(unknown.size).toBe(0);
  });

  it('does not approve createPath when the runtime has no path node kind', () => {
    const { methods, unknown } = analyzeSource('u.createPath();');
    expect(methods.has('node.create')).toBe(false);
    expect(unknown.has('createPath')).toBe(true);
  });
});
