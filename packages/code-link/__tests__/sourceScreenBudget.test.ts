import { expect, it } from 'vitest';
import { readWebScreens } from '../src/source-web/project';

it('imports every small screen in a large routed application', async () => {
  const sources = new Map<string, string>();
  for (let i = 0; i < 131; i++) {
    sources.set(
      `app/view-${i}/page.tsx`,
      `export default () => <main>View ${i}</main>`,
    );
  }
  const titles: string[] = [];
  const issues: string[] = [];
  for await (const page of readWebScreens(sources, (issue) =>
    issues.push(issue),
  )) {
    titles.push(page.title);
  }
  expect(titles).toHaveLength(sources.size);
  expect(issues).toEqual([]);
});
