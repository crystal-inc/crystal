import { describe, expect, it } from 'vitest';
import { baseNodeFromCrystalNode } from '@repo/crystal-format';
import { importSourceWebProject } from '@/features/code-link/application/importSourceWebProject';
import { openInDesign } from '@/features/code-link/application/openInDesign';
import {
  decodeLayerLocation,
  readLayerLocation,
} from '@/features/code-link/application/sourceLocations';
import { WorkspaceTesting } from '@repo/workspace/testing';

function importFiles(files: Record<string, string>) {
  return importSourceWebProject({
    sources: new Map(Object.entries(files)),
    name: 'Shop',
    projectId: 'shop',
  });
}
describe('source projects in the browser layout engine', () => {
  it('opens and refreshes a styled React entry through the workspace action, with source links after reload', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
      backend: 'yjs',
    });
    const sources = new Map(
      Object.entries({
        'index.html':
          '<body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>',
        'src/main.tsx':
          "import {createRoot} from 'react-dom/client'; import App from './App'; import './style.css'; createRoot(document.getElementById('root')).render(<App/>);",
        'src/App.tsx':
          'export default function App(){return <h1>Storefront</h1>}',
        'src/style.css': '#root{width:800px;background:#abcdef}',
      }),
    );
    const input = {
      doc,
      project: {
        projectId: 'shop-id',
        name: 'Shop',
        origin: 'attached' as const,
      },
      readSources: async () => ({ sources, truncated: false }),
      isCurrent: () => true,
    };
    try {
      const opened = await openInDesign(input);
      expect(opened.diagnostics).toEqual([]);
      const page = doc.getPage(opened.pages[0]!.pageId)!;
      const scene = page.sceneGraph;
      const text = [...scene.getAllNodes().values()].find(
        (n) => n.name === 'Storefront',
      )!;
      expect(decodeLayerLocation(readLayerLocation(doc, text.id))?.file).toBe(
        'src/App.tsx',
      );
      expect(
        [...scene.getAllNodes().values()].find((n) => n.name === 'root')
          ?.components.transform.width,
      ).toBe(800);
      sources.set(
        'src/App.tsx',
        'export default function App(){return <h1>Updated shop</h1>}',
      );
      const refreshed = await openInDesign({
        ...input,
        confirmRefresh: async () => {
          throw Error('Unedited page requested confirmation');
        },
      });
      expect(refreshed.pages[0]?.pageId).toBe(page.id);
      const reload = await WorkspaceTesting.openFromUpdate(
        { workspaceId: doc.id },
        doc.captureSnapshot().update,
      );
      try {
        const updated = [
          ...reload.getPage(page.id)!.sceneGraph.getAllNodes().values(),
        ].find((n) => n.name === 'Updated shop')!;
        expect(
          decodeLayerLocation(readLayerLocation(reload, updated.id))?.file,
        ).toBe('src/App.tsx');
      } finally {
        await reload.destroy();
      }
    } finally {
      await doc.destroy();
    }
  });
  it('lays out local styles and writes editable text with original UTF-16 locations', async () => {
    const html =
      '<!doctype html><link rel="stylesheet" href="./styles.css"><body><main>\n<section id="card">Łódź</section><span>Price</span></main></body>';
    const result = await importFiles({
      'index.html': html,
      'styles.css':
        'body{margin:0}main{display:flex;gap:24px}#card{color:#123456;background:#abcdef;width:180px;height:80px;padding:8px;box-sizing:border-box;}',
      'about.html': '<h1>About</h1>',
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.pages).toHaveLength(2);
    const page = result.pages.find(
      (p) => p.title.endsWith('index.html') || p.title === 'Shop',
    )!;
    const nodes = [...page.document.nodes.values()];
    const card = nodes.find((n) => n.attrs.name === 'card')!;
    expect(card.attrs).toMatchObject({ w: 180, h: 80, fill: '#abcdefff' });
    const text = nodes.find(
      (n) => n.type === 'text' && n.attrs.name === 'Łódź',
    )!;
    expect(text.parentId).toBe(card.id);
    expect(text.attrs.x).toBe(8);
    expect(JSON.stringify(text.text)).toContain('Łódź');
    expect(page.locations[text.id]).toEqual({
      file: 'index.html',
      start: html.indexOf('Łódź'),
      end: html.indexOf('Łódź') + 4,
      line: 2,
    });
    expect(nodes.find((n) => n.attrs.name === 'span')?.attrs.x).toBe(204);
    for (const node of nodes)
      expect(baseNodeFromCrystalNode(node).diagnostics).toEqual([]);
  });
  it.each([
    [
      'React',
      {
        'src/App.tsx':
          'export default function App(){return <main><h1>web card</h1></main>}',
      },
    ],
    [
      'Next',
      {
        'src/app/page.tsx':
          'export default function Page(){return <h1>web card</h1>}',
      },
    ],
    ['Vue', { 'src/App.vue': '<template><h1>web card</h1></template>' }],
    ['Nuxt', { 'pages/index.vue': '<template><h1>web card</h1></template>' }],
    ['SvelteKit', { 'src/routes/+page.svelte': '<h1>web card</h1>' }],
    [
      'Angular',
      {
        'src/app/app.ts':
          "import {Component} from '@angular/core'; @Component({selector:'app-root',templateUrl:'./app.html'}) export class App {}",
        'src/app/app.html': '<h1>web card</h1>',
      },
    ],
    [
      'jQuery',
      {
        'index.html':
          '<h1 id="title"></h1><script>$("#title").text("web card");</script>',
      },
    ],
  ] as const)(
    'imports %s source into real text layers',
    async (_name, files) => {
      const { pages, diagnostics } = await importFiles(files);
      expect(diagnostics).toEqual([]);
      expect(pages).toHaveLength(1);
      expect(
        [...pages[0]!.document.nodes.values()].find(
          (n) => n.type === 'text' && n.attrs.name === 'web card',
        ),
      ).toBeDefined();
    },
  );
  it('never runs project scripts, keeps unrelated CSS isolated, and releases its surface', async () => {
    const count = document.querySelectorAll('iframe').length;
    const result = await importFiles({
      'index.html':
        '<style>body{color:#123456}</style><script>document.body.dataset.sourceImportRan="yes"</script><p>Hello</p>',
    });
    expect(result.pages).toHaveLength(1);
    expect(document.body.dataset.sourceImportRan).toBeUndefined();
    expect(document.querySelectorAll('iframe')).toHaveLength(count);
    expect(getComputedStyle(document.body).color).not.toBe('rgb(18, 52, 86)');
  });
  it('converts local SVG assets into editable vectors', async () => {
    const { pages, diagnostics } = await importFiles({
      'index.html': '<img alt="Logo" src="/logo.svg" width="48" height="48">',
      'public/logo.svg':
        '<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg"><path fill="#f00" d="M0 0L10 0L5 10Z"/></svg>',
    });
    expect(diagnostics).toEqual([]);
    expect(
      [...pages[0]!.document.nodes.values()].some(
        (node) => node.type === 'path',
      ),
    ).toBe(true);
  });
});
