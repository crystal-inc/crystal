import { describe, expect, it } from 'vitest';
import { createJsxReader } from '../src/source-web/jsx';
import type {
  StaticValue,
  WebNode,
  WebReadContext,
} from '../src/source-web/model';

function fixture(files: Record<string, string>, name = 'default') {
  const sources = new Map(Object.entries(files));
  const issues: string[] = [];
  const styles: string[] = [];
  const read = createJsxReader();
  function render(
    file: string,
    exportName: string,
    props: Readonly<Record<string, StaticValue>>,
    slots: WebNode[],
  ): WebNode[] {
    const ctx: WebReadContext = {
      file,
      exportName,
      text: sources.get(file)!,
      sources,
      props,
      slots,
      resolve: (key) => (sources.has(key) ? key : undefined),
      render: (key, name, props, slots) => render(key, name, props, slots),
      issue: (_at, message) => {
        issues.push(message);
      },
      stylesheet: (text) => {
        styles.push(text);
      },
    };
    return read(ctx);
  }
  return { nodes: render('./page.tsx', name, {}, []), issues, styles };
}

describe('static JSX modules', () => {
  it('traces named and default exports, lexical props, imported lists, styles and children to their sources', () => {
    const page = `
      import { Row as Card } from './index.ts';
      import styles from './page.module.css';
      import { rows } from './rows.ts';
      const Shell = (props) => <main className={styles.shell}>{props.children}</main>;
      export default function Page() {
        return <Shell>{rows.map(({title}, i) => <Card label={title} number={i + 1}><b>!</b></Card>)}</Shell>;
      }`;
    const card =
      'export default ({label, number: n = 2, children}) => <h2 style={{padding: 12, lineHeight: 1.2}}>{n}. {label}{children}</h2>';
    const css = '.shell { display: grid }';
    const { nodes, issues, styles } = fixture({
      './page.tsx': page,
      './index.ts': 'export { default as Row } from "./card.tsx";',
      './rows.ts':
        'const title = "Arrival"; export const rows = [{title}, {title:"Departure"}] as const;',
      './card.tsx': card,
      './page.module.css': css,
    });
    expect(issues).toEqual([]);
    expect(styles).toEqual([css]);
    expect(nodes[0]?.attrs?.class).toBe('shell');
    const rows = nodes[0]!.children!;
    expect(
      rows.map((r) => r.children!.map((n) => n.text ?? n.children?.[0]?.text)),
    ).toEqual([
      ['1', '. ', 'Arrival', '!'],
      ['2', '. ', 'Departure', '!'],
    ]);
    const first = rows[0]!;
    expect(first.attrs?.style).toBe('padding:12px;line-height:1.2');
    expect(first.source.file).toBe('./card.tsx');
    expect(card.slice(first.source.start, first.source.end)).toMatch(
      /^<h2 .*<\/h2>$/,
    );
    const slot = first.children![3]!;
    expect(page.slice(slot.source.start, slot.source.end)).toBe('<b>!</b>');
  });

  it('reads a client mount, imported React fragment, known branch, JSON data and Next host controls', () => {
    const { nodes, issues } = fixture(
      {
        './page.tsx':
          "import React from 'react'; import Page from './home.tsx'; createRoot(root).render(<React.StrictMode><Page/></React.StrictMode>);",
        './home.tsx': `
        import Link from 'next/link'; import Image from 'next/image'; import info from './info.json';
        export default () => { if (!info.show) return null; return <><Link href="/">{info.title}</Link><Image src="/a.png"/>{false && <b>hidden</b>}</> };`,
        './info.json': '{"show":true,"title":"Home"}',
      },
      '<entry>',
    );
    expect(issues).toEqual([]);
    expect(nodes.map((n) => n.tag)).toEqual(['a', 'img']);
    expect(nodes[0]!.children![0]!.text).toBe('Home');
  });

  it('preserves unknown expressions and malformed modules as diagnostics without calling project code', () => {
    const page =
      'export default () => <section>{dangerous()}<span>Still visible</span>{session ? "Yes" : "No"}</section>';
    const { nodes, issues } = fixture({ './page.tsx': page });
    expect(issues).toEqual([
      'Dynamic JSX content: dangerous()',
      'Dynamic condition: session',
    ]);
    expect(nodes[0]!.children!.map((n) => n.tag)).toEqual([
      'span',
      'span',
      'span',
    ]);
    expect(nodes[0]!.children![1]!.children![0]!.text).toBe('Still visible');
    expect(
      fixture({ './page.tsx': 'export default <unclosed>' }).issues[0],
    ).toMatch(/Unable to parse JSX/);
  });

  it('limits recursive components and large static maps', () => {
    expect(
      fixture({ './page.tsx': 'export default function X(){return <X/>}' })
        .issues,
    ).toEqual(['Recursive JSX component']);
    const list = JSON.stringify(Array.from({ length: 300 }, (_, i) => i));
    const result = fixture({
      './page.tsx':
        'export default () => <ul>{' + list + '.map(i => <li>{i}</li>)}</ul>',
    });
    expect(result.nodes[0]!.children).toHaveLength(129);
    expect(result.issues).toEqual(['Static JSX list limited to 128 items']);
  });
});
