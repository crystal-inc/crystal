import {
  chmod,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTRACT_VERSION } from '@repo/code-link/contract';
import type { LinkHost } from '@repo/code-link/link';
import { CaptureBusyError } from '@repo/code-link/probe';
import * as sync from '@repo/code-link/sync';
import {
  applyProject,
  checkProject,
  followProject,
  init,
} from '../src/commands';
import { replaceFiles, writeState } from '../src/project';
import { APP, pricingHost, pricingProject, VIEWPORT } from './_pricing';

const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});

async function linkedProject(app = APP) {
  const dir = await pricingProject(app);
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

/** The program loses a card as soon as its accent is orange. */
function losingStudio(dir: string): LinkHost {
  const host = pricingHost(dir);
  return {
    ...host,
    async capture(url, script) {
      const frame = await host.capture(url, script);
      const orange = frame.nodes.some(
        (n) => n.paint.fill === 'rgb(232, 89, 12)',
      );
      return orange
        ? { ...frame, nodes: frame.nodes.filter((n) => n.text !== 'Studio') }
        : frame;
    },
  };
}

it('does not write a change that does something else too, and says what', async () => {
  const { dir, code, design, replaceIn } = await linkedProject();
  await replaceIn(design, '#5b3df5', '#e8590c');
  const before = await readFile(code, 'utf8');
  const { exitCode, lines } = await applyProject(dir, losingStudio(dir));
  expect(await readFile(code, 'utf8')).toBe(before);
  expect(exitCode).toBe(1);
  expect(lines.join('\n')).toContain('also removed');
});

it('hands a refused token to an agent when no layer of the design shows it', async () => {
  const { dir, code, design, replaceIn } = await linkedProject();
  await replaceIn(design, '#5b3df5', '#e8590c');
  const text = await readFile(design, 'utf8');
  const rest = text.split('\n').filter((l) => !l.includes('name="button"'));
  await writeFile(design, rest.join('\n'));
  const before = await readFile(code, 'utf8');
  const { exitCode, lines } = await applyProject(dir, losingStudio(dir));
  expect(await readFile(code, 'utf8')).toBe(before);
  expect(exitCode).toBe(1);
  expect(lines.join('\n')).toContain('agent token color.accent');
});

it.each(['article 1', 'article 2'])(
  'leaves the code alone when %s is deleted from the design, and says that it is gone',
  async (card) => {
    const { dir, code, design } = await linkedProject();
    const text = await readFile(design, 'utf8');
    const rest = text.split('\n').filter((l) => !l.includes(`name="${card}"`));
    expect(rest).toHaveLength(text.split('\n').length - 1);
    await writeFile(design, rest.join('\n'));
    const before = await readFile(code, 'utf8');

    const { exitCode, lines } = await applyProject(dir, pricingHost(dir));
    expect(await readFile(code, 'utf8')).toBe(before);
    expect(exitCode).toBe(0);
    expect(lines.join('\n').trim()).toBe(
      `not carried to the code  ${card}: the layer was deleted`,
    );
  },
);

it.each([
  [
    'the deleted card only',
    "'Studio'",
    "'Team'",
    'Nothing was written to the design.',
  ],
  [
    'the other card too',
    '#5b3df5',
    '#1c7ed6',
    ".crystal/design.crystal now shows the code's changes",
  ],
])(
  'follow says what it had no place for when the code changed %s',
  async (_, from, to, written) => {
    const { dir, code, design, replaceIn } = await linkedProject();
    const text = await readFile(design, 'utf8');
    await writeFile(
      design,
      text
        .split('\n')
        .filter((l) => !l.includes('name="article 2"'))
        .join('\n'),
    );
    await replaceIn(code, from, to);

    const { lines } = await followProject(dir, pricingHost(dir));
    expect(lines).toEqual([
      written,
      expect.stringContaining(
        '1 change of the code has no place in the design',
      ),
      expect.stringContaining('then run `crystal connect`'),
    ]);
    // and it waits there for the card, or for a new link
    const { exitCode, lines: left } = await checkProject(dir, pricingHost(dir));
    expect(exitCode).toBe(1);
    expect(left.join('\n')).toContain('CODE AHEAD — the design follows (1)');
  },
);

it('follow calls no layer deleted for a size inside a card', async () => {
  const { dir, code, replaceIn } = await linkedProject(
    APP.replace('radius: 14', 'radius: 14, button: 200'),
  );
  await replaceIn(code, 'button: 200', 'button: 180');
  const { lines } = await followProject(dir, pricingHost(dir));
  expect(lines).toEqual([
    ".crystal/design.crystal now shows the code's changes",
    expect.stringContaining(
      '2 changes of the code are values the design does not set',
    ),
    expect.stringContaining('in the component), then run `crystal connect`'),
  ]);
  // the design still says 200, so nothing passes for agreement
  const { exitCode, lines: left } = await checkProject(dir, pricingHost(dir));
  expect(exitCode).toBe(1);
  expect(left.join('\n')).toContain('CODE AHEAD — the design follows (2)');
});

describe('a change of the design that is not carried to the code', () => {
  async function hiddenCard() {
    const project = await linkedProject();
    const { design, replaceIn } = project;
    await replaceIn(
      design,
      'name="article 2"',
      'name="article 2" visible={false}',
    );
    return project;
  }
  const HIDDEN = 'article 2: the layer is hidden';

  it('is listed by check, which says that it does not fail for it', async () => {
    const { dir } = await hiddenCard();
    const { exitCode, lines } = await checkProject(dir, pricingHost(dir));
    expect(exitCode).toBe(0);
    expect(lines.join('\n')).toContain(HIDDEN);
    expect(lines.join('\n')).toContain('do not fail the check');
    expect(lines.join('\n')).not.toContain('have the same text');
  });

  it('is listed by apply next to what it wrote', async () => {
    const { dir, code, design, replaceIn } = await hiddenCard();
    await replaceIn(design, '#5b3df5', '#e8590c');
    const { exitCode, lines } = await applyProject(dir, pricingHost(dir));
    expect(await readFile(code, 'utf8')).toContain("accent: '#e8590c'");
    expect(exitCode).toBe(0);
    expect(lines.join('\n')).toContain('edit src/app.js:1');
    expect(lines.join('\n')).toContain(HIDDEN);
  });

  it('is not spoken of when there is none', async () => {
    const { dir, design, replaceIn } = await linkedProject();
    const agreed = await checkProject(dir, pricingHost(dir));
    expect(agreed.exitCode).toBe(0);
    expect(agreed.lines.at(-1)).toBe(
      'The linked values are the same in the design and the code. What was added only in the code is not looked for.',
    );
    await replaceIn(design, '#5b3df5', '#e8590c');
    const applied = await applyProject(dir, pricingHost(dir));
    expect([...agreed.lines, ...applied.lines].join('\n')).not.toMatch(
      /not carried|do not fail|also used/i,
    );
  });
});

describe('check', () => {
  it('says what to change in the code where the design is ahead, and changes nothing', async () => {
    const { dir, code, design, replaceIn } = await linkedProject();
    await replaceIn(design, '#5b3df5', '#e8590c');
    const before = await readFile(code, 'utf8');
    const { exitCode, lines } = await checkProject(dir, pricingHost(dir));
    expect(exitCode).toBe(1);
    expect(lines.join('\n')).toMatch(
      /TO SHOW THE DESIGN.*\n +edit src\/app\.js:\d+ {2}#5b3df5 → #e8590c/,
    );
    expect(await readFile(code, 'utf8')).toBe(before);
  });

  it('asks for no change of the code where the code is ahead', async () => {
    const { dir, code, replaceIn } = await linkedProject();
    await replaceIn(code, '#5b3df5', '#e8590c');
    const { exitCode, lines } = await checkProject(dir, pricingHost(dir));
    expect(exitCode).toBe(1);
    expect(lines.join('\n')).not.toContain('TO SHOW THE DESIGN');
  });

  it('asks a person to settle a conflict', async () => {
    const { dir, code, design, replaceIn } = await linkedProject();
    await replaceIn(design, '#5b3df5', '#e8590c');
    await replaceIn(code, '#5b3df5', '#1c7ed6');
    const { exitCode, lines } = await checkProject(dir, pricingHost(dir));
    expect(exitCode).toBe(1);
    expect(lines.join('\n')).toContain('Settle each conflict');
    expect(lines.join('\n')).not.toContain('TO SHOW THE DESIGN');
  });

  it('passes once the code shows the design, and follow records it', async () => {
    const { dir, code, design, replaceIn } = await linkedProject();
    await replaceIn(design, '#5b3df5', '#e8590c');
    await replaceIn(code, '#5b3df5', '#e8590c');
    const same = await checkProject(dir, pricingHost(dir));
    expect(same.exitCode).toBe(0);
    expect(same.lines.join('\n')).toContain('`crystal follow` records');
    await followProject(dir, pricingHost(dir));
    await replaceIn(design, '#e8590c', '#2f9e44');
    const next = await checkProject(dir, pricingHost(dir));
    expect(next.lines.join('\n')).toMatch(/edit .*#e8590c → #2f9e44/);
    expect(next.lines.join('\n')).not.toContain('CONFLICT');
  });
});

it('names where else a written constant is used', async () => {
  const { dir, design, replaceIn } = await linkedProject();
  await replaceIn(design, '#5b3df5', '#e8590c');
  const plan = sync.planDesignToCode;
  vi.spyOn(sync, 'planDesignToCode').mockImplementation((...args) => {
    const planned = plan(...args);
    const alsoUsedBy = ['.mobile-bar (src/styles.css, line 3)', 'and 2 more'];
    return {
      ...planned,
      edits: planned.edits.map((e) => ({ ...e, alsoUsedBy })),
    };
  });
  const { exitCode, lines } = await applyProject(dir, pricingHost(dir));
  expect(exitCode).toBe(0);
  expect(lines.join('\n')).toContain(
    'src/app.js:1 is also used by .mobile-bar (src/styles.css, line 3), and 2 more',
  );
});

it('writes nothing when the changed copy could not be looked at', async () => {
  const { dir, code, design, replaceIn } = await linkedProject();
  await replaceIn(design, '#5b3df5', '#e8590c');
  const before = await readFile(code, 'utf8');
  let looks = 0;
  const busy = pricingHost(dir, async () => {
    if (++looks > 1) throw new CaptureBusyError('No page is free.');
  });
  await expect(applyProject(dir, busy)).rejects.toThrow('No page is free.');
  expect(await readFile(code, 'utf8')).toBe(before);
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

it('refuses to apply a design saved while its change was tried', async () => {
  const { dir, code, design, replaceIn } = await linkedProject();
  await replaceIn(design, '#5b3df5', '#e8590c');
  const before = await readFile(code, 'utf8');
  let looks = 0;
  const host = pricingHost(dir, async () => {
    if (++looks === 2) await replaceIn(design, '#e8590c', '#5b3df5');
  });
  await expect(applyProject(dir, host)).rejects.toThrow(
    '.crystal/design.crystal changed while this ran, so nothing was written',
  );
  expect(await readFile(code, 'utf8')).toBe(before);
});

it('names the files it wrote before it goes on', async () => {
  const { dir, design, replaceIn } = await linkedProject();
  await replaceIn(design, '#5b3df5', '#e8590c');
  const steps: string[] = [];
  await applyProject(dir, pricingHost(dir), (step) => steps.push(step));
  expect(steps.at(-1)).toContain('src/app.js');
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

it.each(['contract.json', 'design.crystal', 'crystal.json'])(
  'refuses a .crystal/%s that is a link to a source, before it writes anything',
  async (name) => {
    const dir = await pricingProject(APP);
    dirs.push(dir);
    const code = join(dir, 'src/app.js');
    const before = await readFile(code, 'utf8');
    await mkdir(join(dir, '.crystal'), { recursive: true });
    await rm(join(dir, '.crystal', name), { force: true });
    await symlink(code, join(dir, '.crystal', name));
    const state = await readdir(join(dir, '.crystal'));
    await expect(init(dir, pricingHost(dir), VIEWPORT)).rejects.toThrow(
      `.crystal/${name} is a link`,
    );
    await expect(writeState(dir, `.crystal/${name}`, '{}')).rejects.toThrow(
      'is a link',
    );
    expect(await readFile(code, 'utf8')).toBe(before);
    expect(await readdir(join(dir, '.crystal'))).toEqual(state);
  },
);

it('refuses a .crystal that is a link to a folder of the project', async () => {
  const dir = await pricingProject(APP);
  dirs.push(dir);
  await rm(join(dir, '.crystal'), { recursive: true, force: true });
  await symlink(join(dir, 'src'), join(dir, '.crystal'));
  const before = await readdir(join(dir, 'src'));
  await expect(init(dir, pricingHost(dir), VIEWPORT)).rejects.toThrow(
    '.crystal is a link',
  );
  expect(await readdir(join(dir, 'src'))).toEqual(before);
});

it('never replaces a design that is already in the project', async () => {
  const { dir, design } = await linkedProject();
  await writeFile(design, 'the designer’s own');

  await expect(init(dir, pricingHost(dir), VIEWPORT)).rejects.toThrow(
    '.crystal/design.crystal already exists',
  );
  expect(await readFile(design, 'utf8')).toBe('the designer’s own');
});

it('refuses a source that is not UTF-8 by name, and leaves its bytes alone', async () => {
  const { dir, code, design, replaceIn } = await linkedProject();
  await replaceIn(design, '#5b3df5', '#e8590c');
  const latin1 = Buffer.concat([
    Buffer.from('// caf\xe9\n', 'latin1'),
    await readFile(code),
  ]);
  await writeFile(code, latin1);

  await expect(applyProject(dir, pricingHost(dir))).rejects.toThrow(
    'src/app.js is not UTF-8',
  );
  expect(await readFile(code)).toEqual(latin1);
});

it('keeps the byte order mark of a source it writes', async () => {
  const { dir, code, design, replaceIn } = await linkedProject();
  await writeFile(code, `\uFEFF${await readFile(code, 'utf8')}`);
  await replaceIn(design, '#5b3df5', '#e8590c');

  await applyProject(dir, pricingHost(dir));

  const written = await readFile(code);
  expect([...written.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(written.toString('utf8')).toContain("accent: '#e8590c'");
});

it('says which files a run that could not finish did and did not write', async () => {
  const { dir, code, design } = await linkedProject();
  await chmod(design, 0o444);
  const files = await Promise.all(
    ['src/app.js', '.crystal/design.crystal'].map(async (path) => {
      const expected = await readFile(join(dir, path), 'utf8');
      return { path, text: `${expected}\n`, expected };
    }),
  );

  await expect(replaceFiles(dir, files)).rejects.toThrow(
    /\.crystal\/design\.crystal could not be written.*Already written: src\/app\.js/s,
  );
  expect(await readFile(code, 'utf8')).toBe(files[0]!.text);
});

describe.each([
  ['check', checkProject],
  ['apply', applyProject],
  ['follow', followProject],
])('%s', (_, run) => {
  it.each([
    [
      'of an older version',
      (text: string) =>
        text.replace(
          `"version": ${CONTRACT_VERSION}`,
          `"version": ${CONTRACT_VERSION - 1}`,
        ),
      'made by an older version of Crystal. Link the design and the code again',
    ],
    [
      'that is cut short',
      (text: string) => text.slice(0, 200),
      'is damaged. Link the design and the code again',
    ],
  ])('refuses a contract %s before it runs the project', async (_, to, why) => {
    const { dir, code, design, replaceIn } = await linkedProject();
    await replaceIn(design, '#5b3df5', '#e8590c');
    await replaceIn(code, 'radius: 14', 'radius: 22');
    const contract = join(dir, '.crystal/contract.json');
    await writeFile(contract, to(await readFile(contract, 'utf8')));
    const files = [code, design, contract];
    const read = () => Promise.all(files.map((f) => readFile(f, 'utf8')));
    const before = await read();
    const host = pricingHost(dir);
    const start = vi.spyOn(host, 'start');

    await expect(run(dir, host)).rejects.toThrow(why);
    expect(start).not.toHaveBeenCalled();
    expect(await read()).toEqual(before);
  });
});
