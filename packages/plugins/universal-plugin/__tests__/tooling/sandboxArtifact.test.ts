import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import type { PluginManifest } from '@crystal/plugin-runtime';
import { buildUniversalPlugin } from '../../src/tooling/buildUniversalPlugin';

/**
 * What a generated artifact may assume about the runtime that loads it.
 *
 * A plugin sandbox is neither a browser nor Node. Figma's is a minimal
 * JavaScript environment: no `globalThis`, no `window`, no `self`, no
 * `TextEncoder`. Built-ins and the `figma` object are reachable only as bare
 * identifiers. Two defects of exactly this shape reached Figma Desktop — a
 * module-scope `new TextEncoder()` in `@crystal/plugin-runtime`, and an entry
 * that read the host as `globalThis.figma` — and each killed every plugin this
 * SDK builds, on import, before a line of its own code ran.
 *
 * A bare V8 realm is a faithful model of that runtime: it has `console`,
 * `Promise` and `Symbol` as bare identifiers, has no text codecs, and lets
 * `globalThis` be deleted. So the artifact is mostly not inspected here — it is
 * RUN. The two text assertions at the end are a deliberate budget on what the
 * SHIPPED bundle may contain, which running cannot show: a lazy construction on
 * a path this fixture never takes is invisible at load and still a live crash
 * for a plugin that does take it.
 */

/**
 * Globals a Figma plugin's main thread does not have. Order does not matter —
 * the sandbox setup captures the global object before deleting anything.
 */
const ABSENT_IN_A_PLUGIN_SANDBOX: readonly string[] = [
  'window',
  'self',
  'global',
  'require',
  'process',
  'TextEncoder',
  'TextDecoder',
  'globalThis',
];

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const manifest: PluginManifest = {
  manifestVersion: 1,
  id: 'sandbox.artifact',
  name: 'Sandbox artifact fixture',
  version: '1.0.0',
  dialect: 'universal',
  main: { path: 'main.js' },
  permissions: ['document.write'],
};

async function buildArtifact(source: string): Promise<{ figma: string; penpot: string }> {
  const root = await mkdtemp(join(tmpdir(), 'crystal-sandbox-artifact-'));
  temporaryRoots.push(root);
  const entry = join(root, 'main.ts');
  const output = join(root, 'generated');
  await writeFile(entry, source);
  await buildUniversalPlugin({
    sourceEntry: entry,
    outputDirectory: output,
    manifest,
    description: 'Sandbox artifact fixture',
    figma: { pluginId: '123456789012345678', pluginIdStatus: 'registered', distribution: 'development' },
  });
  return {
    figma: await readFile(join(output, 'figma/code.js'), 'utf8'),
    penpot: await readFile(join(output, 'penpot/plugin.js'), 'utf8'),
  };
}

/** A realm shaped like a plugin's main thread. `hostGlobals` are its bare identifiers. */
function pluginSandbox(hostGlobals: Record<string, unknown>): { context: object; logs: string[] } {
  const logs: string[] = [];
  const record =
    (channel: string) =>
    (...args: unknown[]): void => {
      logs.push(`${channel}: ${args.map((arg) => String(arg)).join(' ')}`);
    };
  const context = createContext({
    console: { log: record('log'), warn: record('warn'), error: record('error') },
    ...hostGlobals,
  });
  runInContext(
    `(function () {
       const globals = globalThis;
       for (const name of ${JSON.stringify(ABSENT_IN_A_PLUGIN_SANDBOX)}) delete globals[name];
     })()`,
    context,
  );
  return { context, logs };
}

describe('the generated host artifact, run in a plugin sandbox', () => {
  it('models a sandbox with no globalThis and no text codecs', () => {
    const { context } = pluginSandbox({ figma: {} });

    expect(runInContext('typeof globalThis', context)).toBe('undefined');
    expect(runInContext('typeof TextEncoder', context)).toBe('undefined');
    expect(runInContext('typeof window', context)).toBe('undefined');
    // The identifiers that DO survive, which is why a bare host name is safe.
    expect(runInContext('[typeof figma, typeof Promise, typeof Symbol, typeof Map]', context)).toEqual([
      'object',
      'function',
      'function',
      'function',
    ]);
  });

  it('evaluates and runs the Figma artifact there', async () => {
    const { figma } = await buildArtifact(
      `export async function run(universal) { globalThisMustNotBeNeeded(); void universal; }
       function globalThisMustNotBeNeeded() {}`,
    );
    const { context, logs } = pluginSandbox({ figma: { pluginId: '123456789012345678' } });

    expect(() => runInContext(figma, context)).not.toThrow();
    await new Promise((resolve) => setImmediate(resolve));

    expect(logs).toEqual([]);
  });

  it('names the missing host loudly when the artifact runs without one', async () => {
    const { figma } = await buildArtifact('export async function run() {}');
    const { context } = pluginSandbox({});

    expect(() => runInContext(figma, context)).toThrow(/figma is not defined/);
  });

  it('reaches no host through a global object, in either artifact', async () => {
    const artifacts = await buildArtifact('export async function run() {}');

    // Narrower than "contains no `globalThis`": a dependency is allowed to
    // feature-detect with `typeof globalThis`. Naming a HOST through it is not.
    const throughAGlobalObject = /(globalThis|window|self|global)\s*(\.\s*(figma|penpot)|\[)/;
    expect(artifacts.figma).not.toMatch(throughAGlobalObject);
    expect(artifacts.penpot).not.toMatch(throughAGlobalObject);
  });

  it('constructs no text codec at all, where it used to construct nine', async () => {
    const artifacts = await buildArtifact('export async function run() {}');

    // A budget, not a snapshot. Running the artifact (above) proves nothing is
    // constructed at LOAD; it cannot prove anything about a path this fixture never
    // takes. Plugin-data writes were exactly that path: the count sat at one, lazy
    // and invisible, and still threw the first time a plugin wrote plugin data.
    // Zero is the only number that cannot hide one of those.
    expect(artifacts.figma.match(/new TextEncoder|new TextDecoder/g) ?? []).toEqual([]);
    expect(artifacts.penpot.match(/new TextEncoder|new TextDecoder/g) ?? []).toEqual([]);
  });
});
