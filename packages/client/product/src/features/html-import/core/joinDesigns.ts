import type {
  SourceImportIR,
  SourceImportTokenBinding,
} from '@repo/engine/import';
import type { ProgramDefinition } from '@repo/paint';

/** A design converted on its own, with the box it had on its page where that is known. */
export interface PlacedDesign {
  readonly ir: SourceImportIR;
  readonly x: number | null;
  readonly y: number | null;
}

export interface DesignPage {
  readonly name: string;
  readonly designs: readonly PlacedDesign[];
}

/** The room between designs that say nowhere where they stood. */
const GAP = 100;

/** Joins designs that share their tokens into the pages of one file. */
export function joinDesigns(pages: readonly DesignPage[]): SourceImportIR {
  const designs = pages.flatMap((page) => page.designs.map(({ ir }) => ir));
  const programs = new Map<string, ProgramDefinition>();
  const bindings: SourceImportTokenBinding[] = [];
  let tokens: SourceImportIR['tokens'];
  for (const ir of designs) {
    for (const program of ir.programs ?? []) programs.set(program.id, program);
    if (!ir.tokens) continue;
    tokens ??= ir.tokens;
    for (const binding of ir.tokens.bindings) bindings.push(binding);
  }
  return {
    pages: pages.map(({ name, designs: placed }) => ({
      meta: { name },
      ...joinPage(placed),
    })),
    assets: new Map(designs.flatMap((ir) => [...ir.assets])),
    ...(programs.size ? { programs: [...programs.values()] } : {}),
    ...(tokens ? { tokens: { ...tokens, bindings } } : {}),
    fonts: [
      ...new Map(
        designs.flatMap((ir) => ir.fonts ?? []).map((font) => [font.id, font]),
      ).values(),
    ],
    warnings: designs.flatMap((ir) => ir.warnings),
  };
}

function joinPage(
  designs: readonly PlacedDesign[],
): Omit<SourceImportIR['pages'][number], 'meta'> {
  const places = placesOf(
    designs.map(({ ir, x, y }) => {
      const page = ir.pages[0]!;
      const { width, height } = page.nodes.find(
        ({ id }) => id === page.rootIds[0],
      )!.components.transform;
      return { x, y, width, height };
    }),
  );
  return {
    nodes: designs.flatMap(({ ir }, at) =>
      ir.pages[0]!.nodes.map((node) =>
        node.parentId === null
          ? {
              ...node,
              components: {
                ...node.components,
                transform: { ...node.components.transform, ...places[at] },
              },
            }
          : node,
      ),
    ),
    rootIds: designs.flatMap(({ ir }) => ir.pages[0]!.rootIds),
    imageNodeAssets: new Map(
      designs.flatMap(({ ir }) => [...ir.pages[0]!.imageNodeAssets]),
    ),
  };
}

interface Box {
  readonly x: number | null;
  readonly y: number | null;
  readonly width: number;
  readonly height: number;
}

/** Where each stands: as it stood, or in rows of a near square block right of those that did. */
export function placesOf(boxes: readonly Box[]): { x: number; y: number }[] {
  const known = boxes.flatMap(({ x, y, width }) =>
    x === null || y === null ? [] : { y, right: x + width },
  );
  const loose = boxes.length - known.length;
  const perRow = Math.ceil(Math.sqrt(loose));
  const left = known.length
    ? Math.max(...known.map(({ right }) => right)) + GAP
    : 0;
  const top = known.length ? Math.min(...known.map(({ y }) => y)) : 0;
  let [x, y, row, placed] = [left, top, 0, 0];
  return boxes.map((box) => {
    if (box.x !== null && box.y !== null) return { x: box.x, y: box.y };
    if (placed > 0 && placed % perRow === 0) {
      y += row + GAP;
      [x, row] = [left, 0];
    }
    const place = { x, y };
    x += box.width + GAP;
    row = Math.max(row, box.height);
    placed += 1;
    return place;
  });
}
