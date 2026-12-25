import { describe, expect, it } from 'vitest';
import { readJsx } from '../src/source-web/jsx';
import { readWebScreens } from '../src/source-web/project';
import type { WebNode } from '../src/source-web/model';

function descendants(nodes: WebNode[]): WebNode[] {
  return nodes.flatMap((node) => [node, ...descendants(node.children ?? [])]);
}

describe('React route components', () => {
  it.each(['arrow', 'function', 'method'])(
    'reads an inline %s by source position',
    (kind) => {
      const fn =
        kind === 'arrow'
          ? '() => <h1>{title}</h1>'
          : kind === 'function'
            ? 'function() { return <h1>{title}</h1> }'
            : 'component() { return <h1>{title}</h1> }';
      const text = `const title = 'Account'; const options = { ${kind === 'method' ? '' : 'component: '}${fn} }`;
      const nodes = readJsx({
        file: 'src/routes/account.tsx',
        text,
        sources: new Map(),
        exportName: `<component:${text.indexOf(fn)}>`,
        slots: [],
        props: {},
        resolve: () => undefined,
        render: () => [],
        stylesheet: () => {},
        issue: () => {},
      });
      expect(nodes[0]?.tag).toBe('h1');
      expect(nodes[0]?.children?.[0]?.text).toBe('Account');
    },
  );

  it('keeps the authored form below a runtime guard and projects it through the router outlet and JSX props', async () => {
    const page = `import { createFileRoute, Link } from '@tanstack/react-router';
      import { useState } from 'react';
      import { Panel } from '@/ui';
      const readyStyle = '#redirecting{display:none}';
      export const Route = createFileRoute('/')({ component: Home, head: () => ({
        styles: [{ children: readyStyle }], scripts: [{children: dangerous()}]
      }) });
      function Home() {
        const [sent] = useState(false);
        if (useSession().signedIn) return <div>Redirecting</div>;
        return <Panel>{sent ? <p>Sent</p> : <form><h1>Contact us</h1><Link to="/login">Sign in</Link></form>}</Panel>;
      }`;
    const files = new Map(
      Object.entries({
        'package.json': '{}',
        'src/routes/index.tsx': page,
        'src/routes/__root.tsx': `import { createRootRoute, Outlet } from '@tanstack/react-router';
        export const Route = createRootRoute({ component: () => <main><Outlet/></main> });`,
        'src/ui/index.ts': 'export { default as Panel } from "./Panel";',
        'src/ui/Panel.tsx': `import * as React from 'react';
        export default React.forwardRef(({className, ...props}, ref) => <article ref={ref} {...props}/>);`,
      }),
    );
    const issues: string[] = [];
    const screens = [];
    for await (const screen of readWebScreens(files, (message) =>
      issues.push(message),
    ))
      screens.push(screen);
    expect(screens).toHaveLength(1);
    const screen = screens[0]!;
    expect(screen.styles).toContain('#redirecting{display:none}');
    const all = descendants(screen.nodes);
    expect(all.map((n) => n.tag)).toEqual([
      'main',
      'article',
      'form',
      'h1',
      '#text',
      'a',
      '#text',
    ]);
    expect(all.find((n) => n.tag === 'a')?.attrs?.href).toBe('/login');
    expect(all.filter((n) => n.tag === '#text').map((n) => n.text)).toEqual([
      'Contact us',
      'Sign in',
    ]);
    expect(all.find((n) => n.tag === 'article')?.source.file).toBe(
      'src/ui/Panel.tsx',
    );
    expect(all.find((n) => n.tag === 'form')?.source.file).toBe(
      'src/routes/index.tsx',
    );
    expect(issues).toEqual([
      expect.stringContaining('showing the fallthrough view'),
    ]);
  });

  it('keeps an exhaustive runtime branch unresolved even when it precedes unreachable JSX', () => {
    const text =
      'export default () => { if (signedIn) return <main/>; else return <aside/>; return <p>Unreachable</p> }';
    const nodes = readJsx({
      file: 'page.tsx',
      text,
      sources: new Map(),
      exportName: 'default',
      slots: [],
      props: {},
      resolve: () => undefined,
      render: () => [],
      stylesheet: () => {},
      issue: () => {},
    });
    expect(nodes[0]?.unresolved).toBe('Dynamic condition: signedIn');
    expect(nodes).toHaveLength(1);
  });
});
