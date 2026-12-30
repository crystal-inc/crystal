// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readWebScreens, type WebNode } from '../src/source-web/project';

/** Exercise the CSS cascade and real selector matching on the reader's reconstructed elements. */
async function render(files: Record<string, string>) {
  const issues: string[] = [];
  const screens = [];
  for await (const screen of readWebScreens(
    new Map(Object.entries(files)),
    (m) => issues.push(m),
  ))
    screens.push(screen);
  expect(screens).toHaveLength(1);
  const screen = screens[0]!;
  const style = document.createElement('style');
  style.textContent = screen.styles.join('\n');
  document.head.replaceChildren(style);
  document.body.replaceChildren();
  function mount(parent: Element, node: WebNode) {
    if (node.tag === '#text') {
      parent.append(node.text ?? '');
      return;
    }
    const el = document.createElement(node.tag);
    for (const [key, v] of Object.entries(node.attrs ?? {}))
      el.setAttribute(key, v);
    if (node.text) el.textContent = node.text;
    parent.append(el);
    for (const child of node.children ?? []) mount(el, child);
  }
  for (const root of screen.nodes) mount(document.body, root);
  return issues;
}
const colors = () =>
  [...document.querySelectorAll('b')].map((el) => getComputedStyle(el).color);

describe('component-owned CSS', () => {
  it('isolates Vue scoped sheets across siblings and keeps explicitly global styles visible', async () => {
    const issues = await render({
      'src/App.vue': `<script setup>import A from './A.vue'; import B from './B.vue';</script><template><main><A/><B/><b class="label">Global</b></main></template><style>.label {color:green}</style>`,
      'src/A.vue':
        '<template><section class="shell"><b class="label">First</b></section></template><style scoped src="./a.css"/>',
      'src/a.css': '.shell > .label, strong {color:red}',
      'src/B.vue':
        '<template><section><b class="label">Second</b></section></template><style scoped>.label {color:blue}</style>',
    });
    expect(issues).toEqual([]);
    expect(colors()).toEqual([
      'rgb(255, 0, 0)',
      'rgb(0, 0, 255)',
      'rgb(0, 128, 0)',
    ]);
  });

  it('scopes shared external Vue CSS for each owner and reports scoped imports', async () => {
    const wrapper =
      '<template><i><b class="label">Item</b></i></template><style scoped src="./shared.css"/>';
    const issues = await render({
      'src/App.vue': `<script setup>import A from './A.vue';import B from './B.vue'</script><template><A/><B/><b class="label">Outside</b></template><style>.label{color:green}</style>`,
      'src/A.vue': wrapper,
      'src/B.vue': wrapper,
      'src/shared.css': '@import "./more.css"; .label{color:blue}',
      'src/more.css': '.label{color:red}',
    });
    expect(issues).toHaveLength(2);
    expect(
      issues.every((message) => message.includes('Scoped CSS @import')),
    ).toBe(true);
    expect(colors()).toEqual([
      'rgb(0, 0, 255)',
      'rgb(0, 0, 255)',
      'rgb(0, 128, 0)',
    ]);
  });

  it('keeps Svelte local selectors in their own components and honors :global', async () => {
    const issues = await render({
      'src/App.svelte': `<script>import A from './A.svelte';import B from './B.svelte';</script><A/><B/><b class="outside">Global</b>`,
      'src/A.svelte':
        '<section><b class="label">A</b></section><style>section > .label {color:red} :global(.outside) {color:green}</style>',
      'src/B.svelte':
        '<section><b class="label">B</b></section><style>.label {color:blue}</style>',
    });
    expect(issues).toEqual([]);
    expect(colors()).toEqual([
      'rgb(255, 0, 0)',
      'rgb(0, 0, 255)',
      'rgb(0, 128, 0)',
    ]);
  });

  it('emulates Angular scopes, including child hosts, and preserves ViewEncapsulation.None', async () => {
    const issues = await render({
      'src/app.ts': `import {Component,ViewEncapsulation} from '@angular/core';import {A} from './a';import {B} from './b';
        @Component({selector:'app-root',imports:[A,B],template:'<app-a/><app-b/><b class="label">Global</b>',encapsulation:ViewEncapsulation.None,styles:['.label{color:green}']}) export class App{}`,
      'src/a.ts': `import {Component} from '@angular/core';@Component({selector:'app-a',template:'<b class="label">A</b>',styles:[':host{padding:13px}.label{color:red}']}) export class A{}`,
      'src/b.ts': `import {Component} from '@angular/core';@Component({selector:'app-b',template:'<b class="label">B</b>',styles:['.label{color:blue}']}) export class B{}`,
    });
    expect(issues).toEqual([]);
    expect(colors()).toEqual([
      'rgb(255, 0, 0)',
      'rgb(0, 0, 255)',
      'rgb(0, 128, 0)',
    ]);
    expect(getComputedStyle(document.querySelector('app-a')!).paddingTop).toBe(
      '13px',
    );
  });
});
