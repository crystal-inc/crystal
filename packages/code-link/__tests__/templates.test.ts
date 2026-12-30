import { describe, expect, it } from 'vitest';
import { readAngular } from '../src/source-web/angular';
import { readHtml } from '../src/source-web/html';
import { readSvelte } from '../src/source-web/svelte';
import { readVue } from '../src/source-web/vue';
import type { WebNode, WebReadContext } from '../src/source-web/model';
import { resolveProjectFile } from '../src/source-web/routes';

function fixture(
  file: string,
  files: Record<string, string>,
  reader: (ctx: WebReadContext) => WebNode[],
) {
  const sources = new Map(Object.entries(files));
  const issues: string[] = [];
  const styles = new Map<string, string>();
  function run(
    path: string,
    exportName: string,
    props: WebReadContext['props'],
    slots: WebNode[],
  ): WebNode[] {
    return reader({
      file: path,
      text: sources.get(path)!,
      exportName,
      props,
      slots,
      sources,
      resolve: (ref) => resolveProjectFile(sources, path, ref),
      render: (ref, name, data, content) =>
        run(resolveProjectFile(sources, path, ref)!, name, data, content),
      issue: (_, why) => {
        issues.push(why);
      },
      stylesheet: (css, src) => {
        styles.set(src, css);
      },
    });
  }
  const nodes = run(file, 'default', {}, []);
  const all = (items: WebNode[]): WebNode[] =>
    items.flatMap((n) => [n, ...all(n.children ?? [])]);
  return { nodes: all(nodes), issues, styles };
}

describe('framework source templates', () => {
  it('reads Svelte keyed each, spread props, slots, classes, text boundaries, and component-local CSS', () => {
    const files = {
      'src/App.svelte': `<script>import Card from './Card.svelte';const cards = [{title:'First'}, {title:'Second'}]</script>
      <main>{#each cards as card (card.title)}<Card {...card}><em>Beta</em></Card>{/each}</main>`,
      'src/Card.svelte': `<script>let {title, active=true} = $props()</script><article class:active>{#if active}<h2>{title}</h2>{/if}<slot/></article><style>article {padding:12px}</style>`,
    };
    const { nodes, styles, issues } = fixture(
      'src/App.svelte',
      files,
      readSvelte,
    );
    expect(
      nodes.filter((n) => n.tag === 'article').map((n) => n.attrs?.class),
    ).toEqual(['active', 'active']);
    expect(nodes.filter((n) => n.tag === '#text').map((n) => n.text)).toEqual(
      expect.arrayContaining(['First', 'Second', 'Beta']),
    );
    const first = nodes.find((n) => n.text === 'First')!.source;
    expect(files['src/Card.svelte'].slice(first.start, first.end)).toBe(
      '{title}',
    );
    expect(styles.get('src/Card.svelte')).toContain('padding:12px');
    expect(issues).toEqual([]);
  });

  it('keeps runtime-only Svelte conditions, repeaters and expressions as placeholders', () => {
    const { nodes } = fixture(
      'Page.svelte',
      {
        'Page.svelte':
          '<h1>Hello</h1>{#if getUser()}secret{/if}{#each fetchRows() as row}{row}{/each}<p>{fetchName()}</p>',
      },
      readSvelte,
    );
    expect(nodes.filter((n) => n.unresolved)).toHaveLength(3);
    expect(nodes.some((n) => n.text === 'secret')).toBe(false);
  });

  it('reads Vue script setup defaults, local components, class bindings, static branches and repeated children', () => {
    const files = {
      'src/Home.vue': `<script setup lang="ts">import Panel from './Panel.vue'; const rows: string[] = ['A','B'];</script><template>
      <Panel v-for="(row, i) in rows" :title="row"><i v-if="i === 0">First</i><em v-else>Next</em></Panel>
      <div v-if="getData()">Unknown</div></template>`,
      'src/Panel.vue': `<script setup>const { title, active = true } = defineProps(['title','active'])</script><template><article class="panel" :class="{active}"><h2>{{title}}</h2><slot/></article></template><style src="./panel.css"/>`,
      'src/panel.css': '.panel{padding:10px}',
    };
    const { nodes, styles, issues } = fixture('src/Home.vue', files, readVue);
    expect(
      nodes.filter((n) => n.tag === 'article').map((n) => n.attrs?.class),
    ).toEqual(['panel active', 'panel active']);
    expect(
      nodes
        .filter((n) => ['A', 'B', 'First', 'Next'].includes(n.text ?? ''))
        .map((n) => n.text),
    ).toEqual(['A', 'First', 'B', 'Next']);
    const first = nodes.find((n) => n.text === 'A')!.source;
    expect(files['src/Panel.vue'].slice(first.start, first.end)).toBe(
      '{{title}}',
    );
    expect(styles.get('src/panel.css')).toBe(files['src/panel.css']);
    expect(issues).toEqual(['Dynamic v-if']);
  });

  it('reads Vue Options API literal data and component registration aliases without executing methods', () => {
    const files = {
      'Home.vue': `<script>import Card from './Card.vue'; export default { components: { PlanCard: Card }, data() { return { headline: 'Plans' } } }</script><template><PlanCard :plan-title="headline" /></template>`,
      'Card.vue': `<script setup>defineProps(['planTitle'])</script><template><h2>{{planTitle}}</h2></template>`,
    };
    const { nodes, issues } = fixture('Home.vue', files, readVue);
    expect(nodes.find((n) => n.tag === '#text')?.text).toBe('Plans');
    expect(issues).toEqual([]);
  });

  it('parses Angular inline and external templates, imported selectors, input signals and class/style bindings', () => {
    const files = {
      'src/app.ts': `import {Component} from '@angular/core';import {Card} from './card'; @Component({ selector:'app-root', imports:[Card], templateUrl:'./app.html', styleUrls:['./app.css'] }) export class App { readonly names = ['One','Two']; }`,
      'src/app.html':
        '<main>@for (label of names; track label) {<app-card [label]="label"><em>More</em></app-card>} @if (rpc()) {Secret}</main>',
      'src/app.css': 'main{display:flex}',
      'src/card.ts': `import {Component,input} from '@angular/core'; @Component({selector:'app-card',template:'<article [class.active]="true" [style.width.px]="32"><h2>{{ label() }}</h2><ng-content/></article>',styles:['h2{color:blue}']}) export class Card { label = input.required<string>(); }`,
    };
    const { nodes, issues, styles } = fixture('src/app.ts', files, readAngular);
    expect(
      nodes.filter((n) => n.tag === 'article').map((n) => n.attrs),
    ).toMatchObject([
      { class: 'active', style: ';width:32px' },
      { class: 'active', style: ';width:32px' },
    ]);
    expect(
      nodes
        .filter((n) => ['One', 'Two', 'More'].includes(n.text ?? ''))
        .map((n) => n.text),
    ).toEqual(['One', 'More', 'Two', 'More']);
    const first = nodes.find((n) => n.tag === 'h2')!.source;
    expect(files['src/card.ts'].slice(first.start, first.end)).toBe(
      '<h2>{{ label() }}</h2>',
    );
    expect(nodes.find((n) => n.tag === 'main')?.source.file).toBe(
      'src/app.html',
    );
    expect(styles.get('src/card.ts')).toMatch(
      /h2\[data-crystal-s-[^\]]+\]\{color:blue\}/,
    );
    expect(styles.get('src/app.css')).toMatch(
      /main\[data-crystal-s-[^\]]+\]\{display:flex\}/,
    );
    expect(issues).toEqual(['Dynamic Angular @if']);
  });

  it('preserves HTML body attributes, entity text, template source locations and linked styles', () => {
    const html =
      '<!doctype html><html><head><title>Hidden title</title><link rel="stylesheet" href="app.css"></head><body class="page"><main><h1>A &amp; B</h1><script>throw Error()</script><template>Inert</template></main></body></html>';
    const { nodes, styles } = fixture(
      'index.html',
      { 'index.html': html, 'app.css': '.page{color:red}' },
      readHtml,
    );
    expect(nodes.map((n) => n.tag)).toEqual([
      'html',
      'body',
      'main',
      'h1',
      '#text',
    ]);
    expect(nodes[1]?.attrs?.class).toBe('page');
    expect(nodes[4]?.text).toBe('A & B');
    const orig = nodes[4]!.source;
    expect(html.slice(orig.start, orig.end)).toBe('A &amp; B');
    expect(styles.get('app.css')).toBe('.page{color:red}');
  });
});
