import { describe, expect, it } from 'vitest';
import { discoverRoutes } from '../src/source-web/routes';
import { readWebScreens } from '../src/source-web/project';
import type { WebNode } from '../src/source-web/model';

const sources = (files: Record<string, string>) =>
  new Map(Object.entries(files));
function copy(nodes: WebNode[]): string {
  return nodes.map((n) => n.text ?? copy(n.children ?? [])).join('');
}

describe('web screen discovery', () => {
  it('renders JSX router index and nested routes through their Outlet, including locally declared JSX with props', async () => {
    const files = sources({
      'src/main.tsx':
        "import App from './App'; createRoot(node).render(<App/>);",
      'src/App.tsx': `import { Routes, Route, Outlet } from 'react-router-dom';
        const Shell = () => <main>Header<Outlet/></main>;
        const Home = () => <h1>Home</h1>; const Report = ({name}) => <h1>{name}</h1>;
        export default () => <><header>Brand</header><Routes><Route path="/" element={<Shell/>}><Route index element={<Home/>}/><Route path="report" element={<Report name="Quarterly"/>}/></Route></Routes></>;`,
      'index.html': '<div id="root"></div>',
    });
    const screens: string[] = [],
      issues: string[] = [];
    for await (const screen of readWebScreens(files, (msg) => issues.push(msg)))
      screens.push(screen.title + ' ' + copy(screen.nodes));
    expect(issues).toEqual([]);
    expect(screens).toEqual([
      '/ BrandHeaderHome',
      '/report BrandHeaderQuarterly',
    ]);
  });

  it('discovers Vue lazy imports and projects the App router-view', async () => {
    const files = sources({
      'src/App.vue': '<template><header>Vue</header><RouterView/></template>',
      'src/router/index.ts': `import {createRouter} from 'vue-router';
        import Landing from '../pages/Landing.vue';
        export default createRouter({routes:[{path:'/',component: Landing},{path:'/about',component: () => import('../pages/About.vue')}]});`,
      'src/pages/Landing.vue': '<template><main>Home</main></template>',
      'src/pages/About.vue': '<template><main>About</main></template>',
    });
    const screens: string[] = [];
    for await (const screen of readWebScreens(files, (msg) => {
      throw Error(msg);
    }))
      screens.push(copy(screen.nodes));
    expect(screens).toEqual(['VueHome', 'VueAbout']);
  });

  it('discovers Angular named route components and excludes their external HTML templates', async () => {
    const files = sources({
      'src/app/app.ts':
        "import {Component} from '@angular/core'; @Component({templateUrl:'./shell.html'}) export class App {}",
      'src/app/shell.html': '<nav>Menu</nav><router-outlet />',
      'src/app/app.routes.ts':
        "import {Routes} from '@angular/router'; export const routes: Routes = [{path:'dashboard',loadComponent:()=>import('./dashboard').then(m=>m.Dashboard)}];",
      'src/app/dashboard.ts':
        "import {Component} from '@angular/core'; @Component({template:'<h1>Sales</h1>'}) export class Dashboard {}",
      'src/index.html': '<app-root></app-root>',
    });
    const screens: string[] = [];
    for await (const screen of readWebScreens(files, (msg) => {
      throw Error(msg);
    }))
      screens.push(screen.title + ' ' + copy(screen.nodes));
    expect(screens).toEqual(['/dashboard MenuSales']);
  });

  it('keeps package route conventions scoped to the nearest workspace and skips non-page Next code', async () => {
    const files = sources({
      'next/package.json': '{}',
      'next/app/layout.tsx': '',
      'next/app/(shop)/layout.tsx': '',
      'next/app/(shop)/orders/page.tsx': '',
      'next/app/_private/page.tsx': '',
      'next/app/api/route.ts': '',
      'next/app/not-a-page.tsx': '',
      'next/pages/api/data.ts': '',
      'next/pages/_document.tsx': '',
      'kit/package.json': '{}',
      'kit/src/routes/+layout.svelte': '',
      'kit/src/routes/blog/+page.svelte': '',
      'nuxt/package.json': '{}',
      'nuxt/app/layouts/admin.vue': '',
      'nuxt/app/pages/settings.vue':
        "<script setup>definePageMeta({layout:'admin'})</script><template/>",
    });
    const routes = await discoverRoutes(files);
    expect(routes.map((r) => [r.title, r.layouts.map((l) => l.file)])).toEqual([
      ['/blog', ['kit/src/routes/+layout.svelte']],
      ['/orders', ['next/app/(shop)/layout.tsx', 'next/app/layout.tsx']],
      ['/settings', ['nuxt/app/layouts/admin.vue']],
    ]);
  });

  it('projects Next pages through the custom App and reads static imported image assets', async () => {
    const files = sources({
      'pages/_app.tsx':
        'export default ({Component, pageProps}) => <><header>Site</header><Component {...pageProps}/></>;',
      'pages/index.tsx':
        "import Image from 'next/image'; import hero from '../images/hero.webp'; export default () => <Image src={hero}/>;",
    });
    const screens = [];
    for await (const screen of readWebScreens(files, (msg) => {
      throw Error(msg);
    }))
      screens.push(screen);
    expect(screens).toHaveLength(1);
    expect(copy(screens[0]!.nodes)).toBe('Site');
    expect(screens[0]?.nodes[1]?.attrs?.src).toBe('/images/hero.webp');
  });

  it('keeps an aliased raster asset inside the imported package when bytes are granted separately', async () => {
    const files = sources({
      'apps/site/package.json': '{}',
      'apps/site/src/App.tsx': `
        import hero from '@/assets/portrait.jpg';
        import icon from '~/assets/icon.webp';
        export default () => <><img src={hero}/><img src={icon}/></>;`,
    });
    const screens = [];
    for await (const screen of readWebScreens(files, (issue) => {
      throw Error(issue);
    }))
      screens.push(screen);
    expect(screens[0]?.nodes.map((node) => node.attrs?.src)).toEqual([
      '/apps/site/src/assets/portrait.jpg',
      '/apps/site/src/assets/icon.webp',
    ]);
  });

  it('reads a loose named UI export while excluding utility exports and backend templates', async () => {
    const files = sources({
      'components.tsx':
        'export const Names = [1,2]; export function Notice(){return <aside>Hello</aside>}',
      'server/emails/reset.html': '<p>Reset</p>',
      'helpers.ts': 'export const add = (a,b) => a+b;',
    });
    expect(
      (await discoverRoutes(files)).map((r) => [r.entry, r.title]),
    ).toEqual([['Notice', 'Notice']]);
  });
});
