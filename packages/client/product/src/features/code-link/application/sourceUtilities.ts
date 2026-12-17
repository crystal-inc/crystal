import type { WebNode, WebSourceScreen } from '@repo/code-link/source-web';

const tailwindSyntax =
  /@(?:tailwind|apply|theme|utility|custom-variant|variant|plugin|config)\b|@(?:import|reference)\s+(?:url\(\s*)?['"]?tailwindcss(?:['")/;\s]|$)/i;

function classCandidates(nodes: WebNode[]): string[] {
  const names = new Set<string>();
  function visit(node: WebNode) {
    for (const token of (node.attrs?.class ?? '').split(/\s+/)) {
      if (!token) continue;
      if (token.length > 1024 || (names.size >= 8192 && !names.has(token)))
        throw new Error('Tailwind class limit reached');
      names.add(token);
    }
    node.children?.forEach(visit);
  }
  nodes.forEach(visit);
  return [...names];
}

/** Compile CSS from the source tree with Crystal's bundled Tailwind and its bundled styles. */
export async function resolveSourceUtilities(
  screen: WebSourceScreen,
  issue: (message: string) => void,
): Promise<WebSourceScreen> {
  if (!screen.styles.some((css) => tailwindSyntax.test(css))) return screen;
  const input = screen.styles.join('\n');
  try {
    if (input.length > 2_000_000)
      throw new Error('Tailwind stylesheet limit reached');
    const [cssTree, tailwind] = await Promise.all([
      import('css-tree'),
      import('tailwindcss'),
    ]);
    const ast = cssTree.parse(input, { positions: true });
    const edits: { start: number; end: number; replacement: string }[] = [];
    let hasTheme = false;
    let legacy = false;
    cssTree.walk(ast, {
      visit: 'Atrule',
      enter(node) {
        if (!node.loc) return;
        const { start, end } = node.loc;
        const replace = (replacement: string) =>
          edits.push({ start: start.offset, end: end.offset, replacement });
        if (['plugin', 'config', 'source'].includes(node.name)) {
          issue(
            screen.file +
              ': Skipped Tailwind @' +
              node.name +
              ' directive in source import.',
          );
          replace('');
          return this.skip;
        }
        const prelude = node.prelude;
        if (
          (node.name === 'import' || node.name === 'reference') &&
          prelude?.type === 'AtrulePrelude'
        ) {
          const id = prelude.children.first;
          if (
            (id?.type === 'String' || id?.type === 'Url') &&
            /^tailwindcss(?:$|\/(?:theme|index)(?:\.css)?$)/.test(id.value)
          )
            hasTheme = true;
          if (
            id?.type === 'Url' &&
            /^tailwindcss(?:$|\/)/.test(id.value) &&
            id.loc
          ) {
            edits.push({
              start: id.loc.start.offset,
              end: id.loc.end.offset,
              replacement: JSON.stringify(id.value),
            });
          }
        }
        if (node.name === 'tailwind' && prelude) {
          const directive = cssTree.generate(prelude);
          legacy = true;
          if (directive === 'base')
            replace('@import "tailwindcss/preflight" layer(base);');
          else if (directive === 'components') replace('');
        }
      },
    });
    if (legacy)
      issue(
        screen.file +
          ': Legacy Tailwind directives use Crystal’s bundled v4 theme.',
      );
    let css = input;
    for (const edit of edits.reverse())
      css = css.slice(0, edit.start) + edit.replacement + css.slice(edit.end);
    if (!hasTheme) css = '@import "tailwindcss/theme" layer(theme);\n' + css;
    const compiler = await tailwind.compile(css, {
      loadStylesheet: async (id) => {
        let content: string;
        switch (id) {
          case 'tailwindcss':
          case 'tailwindcss/index':
          case 'tailwindcss/index.css':
            content = (await import('tailwindcss/index.css?raw')).default;
            break;
          case 'tailwindcss/theme':
          case 'tailwindcss/theme.css':
            content = (await import('tailwindcss/theme.css?raw')).default;
            break;
          case 'tailwindcss/preflight':
          case 'tailwindcss/preflight.css':
            content = (await import('tailwindcss/preflight.css?raw')).default;
            break;
          case 'tailwindcss/utilities':
          case 'tailwindcss/utilities.css':
            content = (await import('tailwindcss/utilities.css?raw')).default;
            break;
          default:
            throw new Error('Unavailable Tailwind stylesheet: ' + id);
        }
        return { path: id, base: '', content };
      },
      // Plugin and configuration modules are never resolved or loaded from the project.
      loadModule: async () => {
        throw new Error('Tailwind JavaScript configuration is unavailable');
      },
    });
    return {
      ...screen,
      styles: [compiler.build(classCandidates(screen.nodes))],
    };
  } catch (error) {
    issue(
      screen.file +
        ': ' +
        (error instanceof Error
          ? error.message
          : 'Unable to compile Tailwind utilities.'),
    );
    return screen;
  }
}
