import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { applyProject, followProject, init } from '../src/commands';
import { pricingHost, pricingProject, VIEWPORT } from './_pricing';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});

async function linkedProject() {
  const dir = await pricingProject();
  dirs.push(dir);
  await init(dir, pricingHost(dir), VIEWPORT);
  const code = join(dir, 'src/app.js');
  const design = join(dir, '.crystal/design.crystal');
  const replaceIn = async (file: string, from: string, to: string) =>
    writeFile(file, (await readFile(file, 'utf8')).replaceAll(from, to));
  return { dir, code, design, replaceIn };
}

it('writes a design change into the constant that decides it', async () => {
  const { dir, code, design, replaceIn } = await linkedProject();
  await replaceIn(design, '#5b3df5', '#e8590c');

  await applyProject(dir, pricingHost(dir));

  expect(await readFile(code, 'utf8')).toContain("accent: '#e8590c'");
});

it('refuses to apply over a source file saved while the project was compared', async () => {
  const { dir, code, design, replaceIn } = await linkedProject();
  await replaceIn(design, '#5b3df5', '#e8590c');
  const saved = `// saved meanwhile\n${await readFile(code, 'utf8')}`;

  await expect(
    applyProject(
      dir,
      pricingHost(dir, () => writeFile(code, saved)),
    ),
  ).rejects.toThrow('src/app.js changed while this ran');
  expect(await readFile(code, 'utf8')).toBe(saved);
});

it('refuses to follow the code over a design saved while the project was compared', async () => {
  const { dir, code, design, replaceIn } = await linkedProject();
  await replaceIn(code, 'radius: 14', 'radius: 22');
  const saved = (await readFile(design, 'utf8')).replaceAll(
    '#5b3df5',
    '#e8590c',
  );

  await expect(
    followProject(
      dir,
      pricingHost(dir, () => writeFile(design, saved)),
    ),
  ).rejects.toThrow('.crystal/design.crystal changed while this ran');
  expect(await readFile(design, 'utf8')).toBe(saved);
});

it('never replaces a design that is already in the project', async () => {
  const { dir, design } = await linkedProject();
  await writeFile(design, 'the designer’s own');

  await expect(init(dir, pricingHost(dir), VIEWPORT)).rejects.toThrow(
    '.crystal/design.crystal already exists',
  );
  expect(await readFile(design, 'utf8')).toBe('the designer’s own');
});
