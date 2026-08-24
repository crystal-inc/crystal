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

  it('recognizes receiver calls and bare calls destructured from an injected facade binding', () => {
    const { methods, unknown } = analyzeSource(`
      tx.createRectangle();
      const { createRectangle, createAnotherWeirdThing } = tx;
      createRectangle();
      tx.createWeirdThing();
      createAnotherWeirdThing();
    `);

    expect(methods).toContain('node.create');
    expect(unknown).toEqual(new Set(['createWeirdThing', 'createAnotherWeirdThing']));
  });

  it('does not classify ambient bare globals as plugin API calls or unknown capabilities', () => {
    const { methods, unknown } = analyzeSource(`
      setTimeout(() => {}, 0);
      open('https://example.test');
    `);

    expect(methods).not.toContain('runtime.ui');
    expect(unknown).toEqual(new Set());
  });

  it('matches Penpot fonts.all only through its qualified facade path', () => {
    expect(analyzeSource(`penpot.fonts.all();`).methods).toContain('runtime.fonts');
    expect(analyzeSource(`Promise.all([]);`).methods).not.toContain('runtime.fonts');
  });

  it('counts a mapped property write but not a same-named property read', () => {
    const write = analyzeSource('node.opacity = 0.5;');
    const read = analyzeSource('const opacity = node.opacity;');

    expect(write.methods).toContain('node.opacity');
    expect(read.methods).not.toContain('node.opacity');
  });

  it('maps Penpot facade property writes to neutral capabilities without treating reads as writes', () => {
    const writes = analyzeSource(`
      shape.hidden = true;
      shape.blocked = true;
      shape.borderRadius = 8;
      shape.constraintsHorizontal = 'left';
      shape.constraintsVertical = 'top';
    `);
    const reads = analyzeSource(`
      void shape.hidden;
      void shape.blocked;
      void shape.borderRadius;
      void shape.constraintsHorizontal;
      void shape.constraintsVertical;
    `);

    expect(writes.methods).toEqual(new Set([
      'node.visible',
      'node.locked',
      'node.cornerRadius',
      'node.constraints',
    ]));
    expect(reads.methods).not.toContain('node.visible');
    expect(reads.methods).not.toContain('node.locked');
    expect(reads.methods).not.toContain('node.cornerRadius');
    expect(reads.methods).not.toContain('node.constraints');
  });

  it('reports deferred and newly routed write syntax without silently dropping either', () => {
    const { methods } = analyzeSource(`
      node.setPluginData('key', 'value');
      figma.group(nodes, parent);
      figma.ungroup(groupNode);
      const { booleanOp, createVariableSet, createVariable } = figma;
      booleanOp(nodes);
      const set = createVariableSet('Core');
      createVariable(set, 'space.base', value);
    `);

    expect(methods).toEqual(new Set([
      'pluginData.set',
      'node.group',
      'node.ungroup',
      'node.booleanOp',
      'variables.createSet',
      'variables.set',
    ]));
  });

  it('selects exactly one export capability from statically known host format options', () => {
    expect(analyzeSource(`node.exportAsync({ format: 'PNG' });`).methods).toEqual(new Set(['node.export.png']));
    expect(analyzeSource(`node.exportAsync({ format: 'PDF' });`).methods).toEqual(new Set(['node.export.pdf']));
    expect(analyzeSource(`shape.export({ type: 'jpeg' });`).methods).toEqual(new Set(['node.export.jpg']));
    expect(analyzeSource(`shape.export({ type: 'svg' });`).methods).toEqual(new Set(['node.export.svg']));
    expect(analyzeSource(`node.exportAsync();`).methods).toEqual(new Set(['node.export.png']));
  });

  it('conservatively reports every export format when the format cannot be resolved statically', () => {
    const dynamic = analyzeSource(`node.exportAsync(settings);`).methods;
    const unknownLiteral = analyzeSource(`node.exportAsync({ format: 'WEBP' });`).methods;
    const conservative = new Set([
      'node.export.png',
      'node.export.jpg',
      'node.export.svg',
      'node.export.pdf',
    ]);
    expect(dynamic).toEqual(conservative);
    expect(unknownLiteral).toEqual(conservative);
  });

  it('preserves API provenance and source spelling through a destructuring alias', () => {
    const { methods, unknown } = analyzeSource(`
      const { export: save } = penpot;
      save({ type: 'png' });
    `);

    expect(methods).toEqual(new Set(['node.export.png']));
    expect(unknown).toEqual(new Set());
  });

  it('resolves nested same-name facade aliases by their lexical declaration', () => {
    const { methods, unknown } = analyzeSource(`
      const { export: run } = penpot;
      {
        const { notify: run } = figma;
        run('inside');
      }
      run({ type: 'pdf' });
    `);

    expect(methods).toEqual(new Set(['runtime.notify', 'node.export.pdf']));
    expect(unknown).toEqual(new Set());
  });

  it('does not inherit facade provenance through a parameter that shadows an alias', () => {
    const { methods, unknown } = analyzeSource(`
      const { notify: run } = figma;
      function invoke(run: (message: string) => void) {
        run('local callback');
      }
      invoke(() => {});
    `);

    expect(methods).toEqual(new Set());
    expect(unknown).toEqual(new Set());
  });

  it('does not inherit facade provenance through a block-local non-facade shadow', () => {
    const { methods, unknown } = analyzeSource(`
      const { notify: run } = figma;
      {
        const run = () => {};
        run();
      }
    `);

    expect(methods).toEqual(new Set());
    expect(unknown).toEqual(new Set());
  });

  it('does not treat locally declared, imported, or parameter facade names as injected roots', () => {
    const local = analyzeSource(`
      const figma = {} as any;
      const { notify } = figma;
      notify('local');
    `);
    const imported = analyzeSource(`
      import { penpot } from './fixture';
      const { export: save } = penpot;
      save({ type: 'pdf' });
    `);
    const parameter = analyzeSource(`
      function saveWith(penpot: any) {
        const { export: save } = penpot;
        save({ type: 'pdf' });
      }
    `);

    expect(local.methods).toEqual(new Set());
    expect(imported.methods).toEqual(new Set());
    expect(parameter.methods).toEqual(new Set());
  });

  it('does not assign facade provenance to let/var destructuring or reassigned bindings', () => {
    const { methods, unknown } = analyzeSource(`
      let { notify: mutableNotify } = figma;
      mutableNotify = () => {};
      mutableNotify('local');

      var { export: mutableExport } = penpot;
      mutableExport({ type: 'pdf' });
    `);

    expect(methods).toEqual(new Set());
    expect(unknown).toEqual(new Set());
  });
});

/**
 * A plugin whose ordinary JavaScript happens to name a member of
 * `Object.prototype`.
 *
 * This is a build tool shipped for other people's plugins, so the failure is not
 * ours to see: a plugin author writes `x.hasOwnProperty(y)` — a line with
 * nothing wrong with it — and `buildUniversalPlugin` dies with a `TypeError`
 * pointing at our internals, which they have no way to interpret.
 *
 * The names are not interchangeable, and the reason this suite lists both
 * arities is that the old behaviour DEPENDED on arity. A plain-object lookup
 * returned a `Function`, `?? []` never fired on it, and the next line's
 * `routes.length === 0` early-out was therefore deciding on `Function.length`:
 * `toString` and `valueOf` take no arguments and were saved by accident, while
 * `hasOwnProperty`, `constructor` and `isPrototypeOf` take one and reached
 * `routes.map(...)`. A guard that holds for half its inputs by coincidence is
 * the shape of this whole family, so both halves are pinned here — refactoring
 * that early-out must not be able to widen the bug back out again.
 */
describe('analyzeSource on source that names Object.prototype', () => {
  const ARITY_ZERO = ['toString', 'valueOf', 'toLocaleString'] as const;
  const ARITY_ONE = ['hasOwnProperty', 'constructor', 'isPrototypeOf', 'propertyIsEnumerable'] as const;

  for (const name of [...ARITY_ZERO, ...ARITY_ONE]) {
    it(`completes rather than throwing on a plugin calling .${name}()`, () => {
      const code = `
        export function run(tx: any) {
          const value: any = {};
          value.${name}('k');
          tx.${name}('k');
        }`;

      // The whole assertion is that this returns at all. A prototype member is
      // not universal API, so it contributes no method and is not an unknown
      // either — `${name}` does not match the API-shaped verb prefix.
      const { methods, unknown } = analyzeSource(code);
      expect(methods.has('node.create')).toBe(false);
      expect(unknown.has(name)).toBe(false);
    });
  }

  it('completes on a property WRITE and a READ named off the prototype', () => {
    // The other three tables the analyzer walks, reached by the two loops above
    // the call loop rather than by `methodsForSelectedCall`.
    const code = `
      export function run(tx: any) {
        const value: any = {};
        value.constructor = 1;
        const read = value.hasOwnProperty;
        return read;
      }`;

    expect(() => analyzeSource(code)).not.toThrow();
  });

  it('still maps real API syntax, so the guard did not close the door it guards', () => {
    const { methods } = analyzeSource('export function run(tx: any) { tx.createRectangle(); }');
    expect(methods.has('node.create')).toBe(true);
  });
});
