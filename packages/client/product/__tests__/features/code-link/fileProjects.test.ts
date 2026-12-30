import { expect, it } from 'vitest';
import { fileProjects } from '@/features/code-link/application/fileProjects';
import type { SourceProject } from '@/features/code-link/application/sourceLocations';

it('lists each project of the file once, with the pages that came from it', () => {
  const shop = { projectId: 'shop', name: 'Shop', origin: 'attached' } as const;
  const blog = { projectId: 'blog', name: 'Blog', origin: 'folder' } as const;
  const listed = fileProjects(
    [
      { id: 'shop', name: 'Shop' },
      { id: 'new', name: 'New' },
    ],
    [
      { id: 'own', name: 'Drawn here' },
      { id: 'home', name: 'Home' },
      { id: 'post', name: 'Post' },
      { id: 'about', name: 'About' },
    ],
    new Map<string, SourceProject>([
      ['home', shop],
      ['about', shop],
      ['post', blog],
    ]),
  );
  expect(
    listed.map(({ project, attached, screens }) => [
      project.projectId,
      project.origin,
      attached,
      screens.map((s) => s.name),
    ]),
  ).toEqual([
    ['shop', 'attached', true, ['Home', 'About']],
    ['new', 'attached', true, []],
    ['blog', 'folder', false, ['Post']],
  ]);
});
