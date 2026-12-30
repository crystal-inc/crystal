// A React and TypeScript project as `npm create vite` starts one, really
// built and run: its JSON files are parsed, its modules are compiled by
// TypeScript and executed, and what they render is captured as a frame.

import ts from 'typescript';
import type { Frame, FrameNode } from '../src/frame';
import type { LinkHost } from '../src/link';

export const VITE_PROJECT: ReadonlyMap<string, string> = new Map([
  [
    'package.json',
    JSON.stringify(
      {
        name: 'pricing',
        version: '0.1.0',
        type: 'module',
        scripts: { dev: 'vite', build: 'tsc -b && vite build' },
        dependencies: { react: '^19.0.0' },
      },
      null,
      2,
    ),
  ],
  [
    'tsconfig.json',
    '{ "compilerOptions": { "target": "ES2022", "jsx": "react-jsx" }, "include": ["src"] }',
  ],
  [
    'index.html',
    '<!doctype html>\n<html lang="en">\n  <head><title>Pricing</title></head>\n  <body><div id="root"></div></body>\n</html>\n',
  ],
  [
    'src/theme.ts',
    `export type Size = 'sm' | 'lg';
export type Columns =
  | 1
  | 2;

export enum Tone {
  Plain = 'plain',
  Loud = 'loud',
}

export const theme = {
  accent: '#5b3df5',
  surface: '#ffffff80',
  radius: 14,
  weights: { 400: 'Regular', 700: 'Bold' },
} as const;

export const sizes: Record<Size, number> = { sm: 13, lg: 18 };
`,
  ],
  [
    'src/Card.tsx',
    `import { sizes, theme, type Size } from './theme';

interface CardProps {
  title: string;
  size?: 'sm' | 'lg';
  columns?: 1 | 2;
}

export function Card({ title, size = 'lg' }: CardProps) {
  const key: Size = size;
  return (
    <article style={{ background: theme.surface, borderRadius: theme.radius }}>
      <svg width="24" height='24' viewBox="0 0 24 24">
        <path d="M4 12h16" />
      </svg>
      <h3 style={{ fontSize: sizes[key] }}>{title}</h3>
      <p>Don't worry, 3 days free</p>
      <button aria-label='Choose' style={{ background: theme.accent }}>
        Choose &amp; pay
      </button>
    </article>
  );
}
`,
  ],
  [
    'src/main.tsx',
    `'use client';
import { Card } from './Card';

const plans = ['Starter', 'It\\'s Studio'];

export default function App() {
  return (
    <main>
      {plans.map((plan) => (
        <Card key={plan} title={plan} />
      ))}
    </main>
  );
}
`,
  ],
]);

type Element = {
  tag: string;
  props: Record<string, unknown>;
  children: unknown[];
};

function run(files: ReadonlyMap<string, string>): Element {
  const modules = new Map<string, Record<string, unknown>>();
  const load = (path: string): Record<string, unknown> => {
    const known = modules.get(path);
    if (known) return known;
    const { outputText, diagnostics } = ts.transpileModule(files.get(path)!, {
      fileName: path,
      reportDiagnostics: true,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
        jsxFactory: 'h',
      },
    });
    if (diagnostics?.length)
      throw new Error(
        `${path}: ${ts.flattenDiagnosticMessageText(diagnostics[0]!.messageText, ' ')}`,
      );
    const exports: Record<string, unknown> = {};
    modules.set(path, exports);
    const h = (
      type: string | ((props: object) => Element),
      props: Record<string, unknown> | null,
      ...children: unknown[]
    ): Element =>
      typeof type === 'function'
        ? type({ ...props, children })
        : { tag: type, props: props ?? {}, children };
    const require = (from: string) => {
      const base = `src/${from.replace('./', '')}`;
      return load(files.has(`${base}.ts`) ? `${base}.ts` : `${base}.tsx`);
    };
    new Function('exports', 'require', 'h', outputText)(exports, require, h);
    return exports;
  };
  return (load('src/main.tsx').default as () => Element)();
}

function frameOf(root: Element): Frame {
  const nodes: FrameNode[] = [];
  const walk = (el: Element, parent: string | null, key: string) => {
    const kids = el.children.flat(3);
    const text = kids
      .filter((k) => typeof k === 'string' || typeof k === 'number')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    const style = (el.props.style ?? {}) as Record<string, string | number>;
    const at = nodes.length;
    nodes.push({
      key,
      parent,
      role: el.tag,
      box: { x: 0, y: at * 50, w: 200, h: 40 },
      paint: {
        ...(style.background ? { fill: style.background } : {}),
        ...(style.borderRadius ? { radius: style.borderRadius } : {}),
        ...(text ? { color: '#000000', fontSize: style.fontSize ?? 16 } : {}),
        // an attribute is part of what is drawn
        ...(el.props.viewBox
          ? { viewBox: `${String(el.props.viewBox)}/${String(el.props.width)}` }
          : {}),
      },
      ...(text ? { text } : {}),
    });
    kids
      .filter((k): k is Element => typeof k === 'object' && k !== null)
      .forEach((k, i) => walk(k, key, `${key}/${k.tag}${i}`));
  };
  walk(root, null, 'main');
  return { boundary: 'web', viewport: { w: 800, h: 600 }, nodes };
}

/** Runs copies of `sources`; a copy that does not build does not start. */
export function viteHost(sources: ReadonlyMap<string, string>): LinkHost {
  const copies = new Map<string, ReadonlyMap<string, string>>();
  const g = globalThis as { __crystalLit?: unknown };
  return {
    concurrency: 1,
    async start(files) {
      const copy = new Map([...sources, ...files]);
      for (const [path, text] of copy)
        if (path.endsWith('.json')) JSON.parse(text);
      run(copy);
      const url = `copy:${copies.size}`;
      copies.set(url, copy);
      return url;
    },
    async capture(url, script) {
      g.__crystalLit = JSON.parse(
        /globalThis\.__crystalLit = (\{.*?\});\n/.exec(script)?.[1] ?? '{}',
      );
      try {
        return frameOf(run(copies.get(url)!));
      } finally {
        delete g.__crystalLit;
      }
    },
  };
}
