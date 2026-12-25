import { describe, expect, it } from 'vitest';
import { discoverRoutes } from '../src/source-web/routes';

const factory = (id: string, options: string, name = 'createFileRoute') =>
  `import { ${name} as define } from '@tanstack/react-router';
   export const Route = define(${JSON.stringify(id)})(${options});`;
const local = (file: string, name: string) => ({
  file,
  entry: '<local:' + name + '>',
});

describe('TanStack file routes', () => {
  it('opens the home screen first, composes its layouts and keeps standalone HTML packages after app screens', async () => {
    const root = 'z-app/src/routes/__root.tsx';
    const layout = 'z-app/src/routes/_secure.tsx';
    const profile = 'z-app/src/routes/_secure.profile.tsx';
    const files = new Map(
      Object.entries({
        'a-site/package.json': '{}',
        'a-site/index.html': '<h1>Standalone Site</h1>',
        'a-site/contact/index.html': '<h1>Contact</h1>',
        'z-app/package.json': '{}',
        'z-app/design-system/catalog.html': '<h1>Documentation</h1>',
        'z-app/index.html': '<div id="app"></div>',
        [root]: `import {createRootRouteWithContext as root} from '@tanstack/react-router';
        export const Route = root<Context>()({ component: App, shellComponent: Document });`,
        'z-app/src/routes/index.tsx': factory('/', '{component: Home}'),
        [layout]: factory('/_secure', '{component: Layout}'),
        [profile]: factory('/_secure/profile', '{component: Profile}'),
        'z-app/src/routes/_secure.profile.index.tsx': factory(
          '/_secure/profile/',
          '{component: ProfileIndex}',
        ),
        'z-app/src/routes/_secure.profile.$user.tsx': factory(
          '/_secure/profile/$user',
          '{component: Member}',
        ),
        'z-app/src/routes/profile_.edit.tsx': factory(
          '/profile_/edit',
          '{component: Edit}',
        ),
        'z-app/src/routes/(help)/guide.tsx': factory(
          '/(help)/guide',
          '{component: Guide}',
        ),
        'z-app/src/routes/tools.test.tsx': factory(
          '/tools/test',
          '{component: TestScreen}',
        ),
        'z-app/src/routes/not-a-screen.test.tsx':
          'export default function Tests() { return <span/> }',
        'z-app/src/routes/api.data.ts': factory(
          '/api/data',
          '{server: endpoint}',
        ),
        'z-app/src/pages/Implementation.tsx':
          'export default function Impl(){return <p>implementation</p>}',
        'z-app/src/routes/-example.tsx': factory(
          '/draft',
          '{component: Draft}',
        ),
      }),
    );
    const routes = await discoverRoutes(files);
    expect(routes.map((r) => r.title)).toEqual([
      '/',
      '/guide',
      '/profile',
      '/profile/$user',
      '/profile/edit',
      '/tools/test',
      'contact/index.html',
      'index.html',
    ]);
    const shell = [local(root, 'App'), local(root, 'Document')];
    expect(routes[0]?.layouts).toEqual(shell);
    expect(routes.find((r) => r.title === '/profile')).toMatchObject({
      entry: '<local:ProfileIndex>',
      layouts: [local(profile, 'Profile'), local(layout, 'Layout'), ...shell],
    });
    expect(routes.find((r) => r.title === '/profile/edit')?.layouts).toEqual(
      shell,
    );
  });

  it('merges lazy and normal declarations and honors generated virtual URLs when present', async () => {
    const feature = 'src/features/site.tsx',
      lazy = 'src/features/site.lazy.tsx';
    const files = new Map(
      Object.entries({
        [feature]: factory('/_literal', '{loader: load}'),
        [lazy]: factory(
          '/_literal',
          '{component: () => <h1>Lazy</h1>}',
          'createLazyFileRoute',
        ),
        'src/routes/root.tsx': `import {createRootRoute} from '@tanstack/react-router'; export const Route=createRootRoute({component:Root})`,
        'src/routeTree.gen.ts': `declare module '@tanstack/react-router' {
        interface FileRoutesByPath { '/_literal': { id: '/_literal'; fullPath: '/_literal' } }
      }`,
      }),
    );
    const routes = await discoverRoutes(files);
    expect(routes.map((r) => r.title)).toEqual(['/', '/_literal']);
    expect(routes[1]).toMatchObject({
      file: lazy,
      entry: expect.stringMatching(/^<component:\d+>$/),
      layouts: [local('src/routes/root.tsx', 'Root')],
    });
  });

  it('does not treat unbound lookalike factories as application routes', async () => {
    const files = new Map(
      Object.entries({
        'index.html': '<h1>Site</h1>',
        'sample.ts': `import { Link } from '@tanstack/react-router'; const Route = createFileRoute('/draft')({ component: Draft })`,
        'config.ts': `import {createFileRoute} from 'elsewhere'; export const Route=createFileRoute('/draft')({ component: Draft })`,
      }),
    );
    expect((await discoverRoutes(files)).map((r) => r.title)).toEqual([
      'index.html',
    ]);
  });
});
