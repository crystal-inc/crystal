/**
 * Every figure the docs show, captured from the real editor by capture.mjs.
 * A figure's `run` sets the editor up on the example file (its layer ids are
 * example.crystal.txt's) and returns the box to crop, in CSS pixels.
 */
export const FIGURES = [
  // ——— Frames and auto layout
  {
    id: 'auto-layout-canvas',
    async run(editor) {
      await editor.onPage('Layout');
      await editor.select('card');
      return editor.grow(await editor.centred(), [36, 48, 36, 48]);
    },
  },
  {
    id: 'auto-layout-spacing',
    async run(editor) {
      await editor.onPage('Layout');
      await editor.select('card');
      const card = await editor.centred();
      // Hovering a selected auto layout frame shows its gaps and padding.
      await editor.page.mouse.move(
        card.x + card.width * 0.7,
        card.y + card.height * 0.32,
      );
      await editor.page.waitForTimeout(500);
      return editor.grow(card, [36, 48, 36, 48]);
    },
  },
  {
    id: 'auto-layout-panel',
    async run(editor) {
      await editor.onPage('Layout');
      await editor.select('card');
      return editor.box(editor.section('Layout'));
    },
  },
  {
    id: 'auto-layout-sizing',
    async run(editor) {
      await editor.onPage('Layout');
      await editor.select('card');
      const section = editor.section('Layout');
      await editor.page
        .getByRole('combobox', { name: 'Height sizing' })
        .click();
      await editor.page.waitForTimeout(400);
      const menu = editor.page.getByRole('listbox').last();
      const panel = await editor.box(section);
      const both = editor.union(panel, await editor.box(menu));
      return { ...both, width: panel.x + panel.width - both.x };
    },
  },

  // ——— Components
  {
    id: 'component-set-canvas',
    async run(editor) {
      await editor.onPage('Components');
      await editor.select('button');
      return editor.grow(await editor.centred(), [36, 48, 36, 48]);
    },
  },
  {
    id: 'instance-panel',
    async run(editor) {
      await editor.onPage('Components');
      await editor.select('dialog.ok', ['dialog', 'dialog.actions']);
      return editor.panel(460);
    },
  },

  {
    id: 'components-panel',
    async run(editor) {
      await editor.onPage('Components');
      return editor.sidebar('Components', 210);
    },
  },

  // ——— Design tokens
  {
    id: 'token-bound-fill',
    async run(editor) {
      await editor.onPage('Tokens');
      await editor.select('tcard');
      return editor.box(editor.section('Fill'));
    },
  },
  {
    id: 'theme-picker',
    async run(editor) {
      await editor.onPage('Tokens');
      await editor.select('tcard');
      return editor.box(editor.section('Appearance'));
    },
  },

  {
    id: 'tokens-panel',
    async run(editor) {
      await editor.onPage('Tokens');
      return editor.sidebar('Tokens', 470);
    },
  },

  // ——— Programs
  {
    id: 'program-fill',
    async run(editor) {
      await editor.onPage('Programs');
      await editor.select('hero');
      return editor.box(editor.section('Fill'));
    },
  },
  {
    id: 'program-knobs',
    async run(editor) {
      await editor.onPage('Programs');
      await editor.select('hero');
      // The program's inputs open under its fill row.
      await editor.section('Fill').getByText('Aurora').click();
      await editor.page.waitForTimeout(600);
      return editor.box(editor.section('Fill'));
    },
  },
  {
    id: 'program-canvas',
    async run(editor) {
      await editor.onPage('Programs');
      await editor.select('hero');
      return editor.grow(await editor.centred(), [36, 48, 36, 48]);
    },
  },

  // ——— Vectors
  {
    id: 'toolbar',
    async run(editor) {
      await editor.onPage('Shapes');
      return editor.grow(
        await editor.box(
          editor.page.getByRole('toolbar', { name: 'Editor tools' }),
        ),
        12,
      );
    },
  },
  {
    id: 'shapes-menu',
    async run(editor) {
      await editor.onPage('Shapes');
      await editor.emptyCanvas();
      await editor.page.getByRole('button', { name: 'Shapes menu' }).click();
      await editor.page.waitForTimeout(500);
      const menu = editor.page.getByRole('menu').last();
      return editor.grow(
        editor.union(
          await editor.box(
            editor.page.getByRole('toolbar', { name: 'Editor tools' }),
          ),
          await editor.box(menu),
        ),
        12,
      );
    },
  },
  {
    id: 'pen-path',
    async run(editor) {
      await editor.onPage('Shapes');
      await editor.emptyCanvas();
      await drawLens(editor);
      return editor.grow(await editor.centred(), [36, 48, 36, 48]);
    },
  },
  {
    id: 'path-edit',
    async run(editor) {
      await editor.onPage('Shapes');
      await editor.emptyCanvas();
      await drawLens(editor);
      // Double-clicking a path opens its points for editing.
      await editor.page.mouse.dblclick(700, 460);
      await editor.page.waitForTimeout(600);
      return editor.grow(await editor.centred(), [36, 48, 36, 48]);
    },
  },

  // ——— Files and pages
  {
    id: 'page-tabs',
    async run(editor) {
      await editor.onPage('Layout');
      return editor.grow(
        editor.union(
          await editor.box(
            editor.page.getByRole('tab', { name: 'Layout', exact: true }),
          ),
          await editor.box(
            editor.page.getByRole('button', { name: 'New page' }),
          ),
        ),
        [8, 12, 8, 12],
      );
    },
  },
  {
    id: 'page-menu',
    async run(editor) {
      await editor.onPage('Layout');
      await editor.page.getByRole('button', { name: 'Layout options' }).click();
      await editor.page.waitForTimeout(500);
      return editor.grow(
        editor.union(
          await editor.box(
            editor.page.getByRole('tab', { name: 'Layout', exact: true }),
          ),
          await editor.box(editor.page.getByRole('menu').last()),
        ),
        12,
      );
    },
  },
  {
    id: 'file-menu',
    async run(editor) {
      await editor.onPage('Layout');
      await editor.page
        .getByRole('button', { name: 'Example', exact: true })
        .click();
      await editor.page.waitForTimeout(500);
      // The file's own actions; the Recent list above them is the account's.
      const menu = await editor.box(editor.page.getByRole('menu').last());
      const first = await editor.box(
        editor.page.getByRole('menuitem', { name: /New file/ }),
      );
      return editor.grow(
        { ...menu, y: first.y - 8, height: menu.y + menu.height - first.y + 8 },
        12,
      );
    },
  },

  {
    id: 'import-menu',
    async run(editor) {
      const { page } = editor;
      await page.getByRole('button', { name: 'Go to dashboard' }).click();
      const button = page.getByRole('button', { name: 'Import' }).first();
      await button.click();
      await page.waitForTimeout(500);
      const menu = await editor.box(
        page.getByText('Into Drafts').locator('xpath=..'),
      );
      // The menu alone: the buttons around Import would be cut mid-word.
      return editor.grow(menu, 12);
    },
  },

  // ——— Export
  {
    id: 'export-section',
    async run(editor) {
      await editor.onPage('Layout');
      await editor.select('card');
      const section = editor.section('Export');
      await section.scrollIntoViewIfNeeded();
      if ((await editor.box(section)).height < 60) {
        await section.getByRole('button').first().click();
        await editor.page.waitForTimeout(300);
      }
      if (!(await section.getByRole('button', { name: /^Export / }).count())) {
        await editor.page.getByRole('button', { name: 'Add export' }).click();
        await editor.page.waitForTimeout(400);
      }
      return editor.box(section);
    },
  },
];

/**
 * A closed lens drawn with the Pen on empty canvas, left selected: two
 * corner points and two smooth ones, their handles dragged out.
 */
async function drawLens(editor) {
  const { page } = editor;
  // Start from the page as the example has it: no path from an earlier figure.
  const drawn = page.getByRole('treeitem', { name: /^Path/ });
  while (await drawn.count()) {
    await drawn.first().click();
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(300);
  }
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  const drag = async (x, y, dx) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 6 });
    await page.mouse.up();
  };
  await page.mouse.click(520, 460);
  await drag(700, 360, 80);
  await page.mouse.click(880, 460);
  await drag(700, 560, -80);
  // Clicking the first point again closes the path.
  await page.mouse.click(520, 460);
  await page.keyboard.press('Escape');
  // Closing the path ends the Pen with nothing selected.
  await drawn.first().click();
  await page.waitForTimeout(600);
}
