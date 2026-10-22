import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { webkit, type Page } from 'playwright';
import ts from 'typescript';
import { parse, walk } from 'css-tree';
import { AGENT_WORK_CELL_DELAYS_MS } from '../../src/features/agent/ui/agentWorkIndicatorTiming';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
  CanvasAnimationImage,
  CanvasAnimationPrimitive,
  CanvasAnimationSample,
} from '@repo/renderer';

export const CANVAS_ANIMATION_EXPORT_VERSION = 2;
const SAMPLE_RATE = 120;
const PADDING = 2;
export type CanvasAnimationSources = { css: string; motionModule: string };
export interface CanvasAnimationCatalogExport {
  readonly catalog: CanvasAnimationCatalog;
  readonly files: ReadonlyMap<string, Uint8Array>;
}

/** Includes tooling changes so an old catalogue never passes after an exporter edit. */
export function canvasAnimationFingerprint(
  input: CanvasAnimationSources,
): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        CANVAS_ANIMATION_EXPORT_VERSION,
        input.css,
        input.motionModule,
        AGENT_WORK_CELL_DELAYS_MS,
        readFileSync(new URL('./exportCanvasAnimations.ts', import.meta.url)),
        readFileSync(new URL('./generate.ts', import.meta.url)),
        readFileSync(
          new URL(
            '../../src/features/agent/ui/agentWorkIndicatorTiming.ts',
            import.meta.url,
          ),
        ),
      ]),
    )
    .digest('hex');
}

/** This is an allowlist for this fixture, deliberately not a general CSS compiler. */
export function validateCanvasAnimationCss(css: string): void {
  const properties = new Set([
    '--agent-color',
    '--agent-review-light',
    '--agent-look-light',
    'position',
    'inset',
    'pointer-events',
    'overflow',
    'color',
    'z-index',
    'left',
    'top',
    'transform-origin',
    'will-change',
    'width',
    'height',
    'display',
    'grid-template-columns',
    'grid-template-rows',
    'gap',
    'border-radius',
    'background',
    'opacity',
    'animation',
    'fill',
    'stroke',
    'stroke-width',
    'animation-timing-function',
    'animation-fill-mode',
    'animation-name',
    'transform',
    'flex-shrink',
    'margin-left',
  ]);
  walk(parse(css), (node) => {
    if (node.type === 'Declaration' && !properties.has(node.property)) {
      throw new Error(`Unsupported CSS primitive: ${node.property}`);
    }
  });
}

export function validateCanvasAnimationCatalog(
  catalog: CanvasAnimationCatalog,
): void {
  if (
    !Number.isFinite(catalog.sampleRateHz) ||
    catalog.sampleRateHz <= 0 ||
    catalog.sampleRateHz > 120
  )
    throw new Error('Invalid sample rate');
  if (catalog.formatVersion !== 2)
    throw new Error('Unsupported animation format version');
  if (!/^[a-f0-9]{64}$/.test(catalog.sourceFingerprint))
    throw new Error('Invalid source fingerprint');
  const finite = (numbers: readonly number[]) => numbers.every(Number.isFinite);
  const rect = (value: readonly number[]) =>
    value.length === 4 && finite(value) && value[2] > 0 && value[3] > 0;
  const images = new Map<string, CanvasAnimationImage>();
  for (const image of catalog.images) {
    if (
      images.has(image.id) ||
      !/^[\w-]+\.png$/.test(image.src) ||
      !Number.isInteger(image.width) ||
      !Number.isInteger(image.height) ||
      image.width < 1 ||
      image.height < 1 ||
      image.width > 4096 ||
      image.height > 4096 ||
      image.padding !== PADDING
    )
      throw new Error('Invalid animation image');
    images.set(image.id, image);
  }
  const clipIds = new Set<string>();
  for (const clip of catalog.clips) {
    if (
      clipIds.has(clip.id) ||
      !Number.isFinite(clip.durationMs) ||
      clip.durationMs <= 0 ||
      !rect(clip.bounds) ||
      (clip.clip !== null && !rect(clip.clip))
    )
      throw new Error('Invalid clip bounds/duration');
    if (!Number.isFinite(clip.introDurationMs) || clip.introDurationMs < 0)
      throw new Error('Invalid clip intro duration');
    const endMs = clip.introDurationMs + clip.durationMs;
    clipIds.add(clip.id);
    for (const primitive of [
      ...clip.primitives,
      ...clip.reducedMotion.primitives,
    ]) {
      if (!rect(primitive.bounds)) throw new Error('Invalid primitive bounds');
      let previous = -1;
      for (const sample of primitive.samples) {
        if (
          !finite([sample.timeMs, sample.opacity, ...sample.transform]) ||
          sample.transform.length !== 6 ||
          sample.opacity < 0 ||
          sample.opacity > 1 ||
          sample.timeMs <= previous ||
          sample.timeMs > endMs ||
          (clip.loop && sample.timeMs === endMs)
        )
          throw new Error('Invalid sample bounds');
        previous = sample.timeMs;
      }
      if (primitive.samples.length === 0 || primitive.samples[0].timeMs !== 0)
        throw new Error('Missing initial sample');
      if (primitive.kind === 'stroke') {
        if (
          !Number.isFinite(primitive.widthCssPx) ||
          primitive.widthCssPx <= 0 ||
          primitive.points.length < 2 ||
          primitive.points.some((point) => point.length !== 2 || !finite(point))
        )
          throw new Error('Invalid stroke');
      } else if (primitive.kind === 'roundedRect') {
        if (
          !Number.isFinite(primitive.radius) ||
          primitive.radius < 0 ||
          primitive.radius >
            Math.min(primitive.bounds[2], primitive.bounds[3]) / 2
        )
          throw new Error('Invalid rounded rectangle');
      } else {
        for (const variant of primitive.variants) {
          const image = images.get(variant.imageId);
          if (
            !image ||
            !Number.isFinite(variant.density) ||
            variant.density <= 0
          )
            throw new Error('Invalid image reference');
          previous = -1;
          for (const frame of variant.frames) {
            const [x, y, width, height] = frame.rect;
            if (
              !rect(frame.rect) ||
              x < image.padding ||
              y < image.padding ||
              x + width + image.padding > image.width ||
              y + height + image.padding > image.height
            )
              throw new Error('Invalid image UV/padding');
            if (
              !Number.isFinite(frame.timeMs) ||
              frame.timeMs <= previous ||
              frame.timeMs > endMs ||
              (clip.loop && frame.timeMs === endMs)
            )
              throw new Error('Invalid image frame time');
            previous = frame.timeMs;
          }
          if (variant.frames.length === 0 || variant.frames[0].timeMs !== 0)
            throw new Error('Missing image frame');
        }
      }
    }
  }
}

function javascript(source: string): string {
  return ts
    .transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    })
    .outputText.replace(/^export /gm, '');
}

export async function createCanvasAnimationFixture(
  page: Page,
  input: CanvasAnimationSources,
): Promise<void> {
  await page.setContent(`<style>html,body{margin:0;background:transparent}*{box-sizing:border-box}${input.css}</style>
    <div class="agent-canvas-overlay" style="--selection:#ffffff;--agent-look-light:#ffffff;--agent-review-light:#ffffff;width:2048px;height:1536px">
      <div class="agent-canvas-loader"></div><svg width="2048" height="1536" xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="target"><rect width="1000" height="1000"/></clipPath></defs></svg>
    </div>`);
  await page.addScriptTag({ content: 'globalThis.__name = (fn) => fn;' });
  await page.addScriptTag({
    content:
      javascript(input.motionModule) +
      `
    window.createSourceMotion = createAgentCanvasMotion;
    window.sourceDurations = AGENT_CANVAS_SCAN_MS;
  `,
  });
  await page.evaluate(
    async (delays) => {
      const loader = document.querySelector('.agent-canvas-loader')!;
      for (const delay of delays) {
        const cell = document.createElement('i');
        cell.style.setProperty('--cell-delay', `${delay}ms`);
        loader.append(cell);
      }
      const svg = document.querySelector('svg')!;
      const outline = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'polygon',
      );
      outline.classList.add('agent-canvas-working-frame');
      outline.setAttribute('points', '0,0 1000,0 1000,1000 0,1000');
      outline.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.append(outline);
      for (const animation of document.getAnimations()) {
        animation.pause();
        await animation.ready;
        animation.currentTime = 0;
      }
    },
    [...AGENT_WORK_CELL_DELAYS_MS],
  );
}

/** Reject animation data that the selected primitive would silently omit.
 * Static masks and strokes cannot encode animated descendants or ancestors.
 * Inspect all keyframes, rather than relying on the sparse visual oracle.
 */
export async function validateCanvasAnimationFixtureAnimations(
  page: Page,
): Promise<void> {
  await page.evaluate(() => {
    const metadata = new Set([
      'offset',
      'computedOffset',
      'easing',
      'composite',
    ]);
    const loader = document.querySelector('.agent-canvas-loader');
    const outline = document.querySelector('.agent-canvas-working-frame');
    const motions = [
      ...document.querySelectorAll(
        '[data-agent-motion] > g > .agent-canvas-motion',
      ),
    ];
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const counts = new Map<Element, number>();
    for (const animation of document.getAnimations()) {
      const effect = animation.effect;
      if (
        !(effect instanceof KeyframeEffect) ||
        !(effect.target instanceof Element)
      ) {
        throw new Error('Unsupported animation effect');
      }
      const target = effect.target;
      const loaderCell =
        target.tagName === 'I' && target.parentElement === loader;
      const tracked = target === outline || motions.includes(target);
      if (reduced || effect.pseudoElement || (!loaderCell && !tracked)) {
        throw new Error(
          `Unsupported animation owner: ${target.tagName}.${target.getAttribute('class') ?? ''}`,
        );
      }
      const properties = loaderCell
        ? new Set(['opacity'])
        : new Set([
            'opacity',
            'transform',
            'transformOrigin',
            'transformOriginX',
            'transformOriginY',
          ]);
      for (const frame of effect.getKeyframes()) {
        for (const property of Object.keys(frame)) {
          // WebKit expands the supported 2D transform-origin into X/Y/Z.
          // Its implicit zero Z contributes nothing to the sampled 2D matrix.
          if (
            !loaderCell &&
            property === 'transformOriginZ' &&
            Reflect.get(frame, property) === '0px'
          )
            continue;
          if (!metadata.has(property) && !properties.has(property)) {
            throw new Error(`Unsupported animated property: ${property}`);
          }
        }
      }
      counts.set(target, (counts.get(target) ?? 0) + 1);
    }
    // Existing primitives have one source timing domain. Independent animation
    // cycles would require another timeline rather than this clip's duration.
    if ([...counts.values()].some((count) => count !== 1)) {
      throw new Error('Unsupported multiple animations on one primitive');
    }
  });
}

/** Capture one phase without advancing any wall-clock driven fixture state. */
export async function setCanvasAnimationPhase(
  page: Page,
  timeMs: number,
): Promise<void> {
  await page.evaluate(async (time) => {
    for (const animation of document.getAnimations()) {
      animation.pause();
      await animation.ready;
      animation.currentTime = time;
    }
  }, timeMs);
}

async function samples(
  page: Page,
  selector: string,
  durationMs: number,
  loop: boolean,
): Promise<CanvasAnimationSample[]> {
  await validateCanvasAnimationFixtureAnimations(page);
  return page.evaluate(
    async ({ selector, durationMs, loop, rate }) => {
      const element = document.querySelector(selector)!;
      const animations = element.getAnimations();
      for (const animation of animations) {
        animation.pause();
        await animation.ready;
      }
      const count = Math.ceil((durationMs * rate) / 1000);
      const result = [];
      for (let index = 0; index < count + (loop ? 0 : 1); index++) {
        const timeMs = Math.min((index * 1000) / rate, durationMs);
        for (const animation of animations) animation.currentTime = timeMs;
        const style = getComputedStyle(element);
        const matrix = new DOMMatrix(style.transform);
        const origin = style.transformOrigin.split(' ').map(parseFloat);
        const transformed = new DOMMatrix()
          .translate(origin[0], origin[1])
          .multiply(matrix)
          .translate(-origin[0], -origin[1]);
        if (!transformed.is2D) throw new Error('Unsupported 3D transform');
        result.push({
          timeMs,
          transform: [
            transformed.a,
            transformed.b,
            transformed.c,
            transformed.d,
            transformed.e,
            transformed.f,
          ] as [number, number, number, number, number, number],
          opacity: Number(style.opacity),
        });
      }
      return result;
    },
    { selector, durationMs, loop, rate: SAMPLE_RATE },
  );
}

export async function exportCanvasAnimations(
  input: CanvasAnimationSources,
): Promise<CanvasAnimationCatalogExport> {
  validateCanvasAnimationCss(input.css);
  const browser = await webkit.launch();
  const files = new Map<string, Uint8Array>();
  const images: CanvasAnimationImage[] = [];
  const clips: CanvasAnimationClip[] = [];
  const addImage = (
    id: string,
    packed: { png: string; width: number; height: number },
  ) => {
    const bytes = Buffer.from(packed.png.split(',')[1], 'base64');
    const src = `${id}-${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}.png`;
    files.set(src, bytes);
    images.push({
      id,
      src,
      width: packed.width,
      height: packed.height,
      padding: PADDING,
    });
  };
  try {
    const page = await browser.newPage({
      viewport: { width: 2048, height: 1536 },
      reducedMotion: 'no-preference',
    });
    await createCanvasAnimationFixture(page, input);
    await validateCanvasAnimationFixtureAnimations(page);
    const timing = await page.evaluate(() => {
      const loader = document
        .querySelector('.agent-canvas-loader i')!
        .getAnimations()[0]
        .effect!.getTiming();
      const breathe = document
        .querySelector('.agent-canvas-working-frame')!
        .getAnimations()[0]
        .effect!.getTiming();
      const bounds = document
        .querySelector('.agent-canvas-loader')!
        .getBoundingClientRect();
      const cells = [...document.querySelectorAll('.agent-canvas-loader i')];
      if (
        cells.length !== 9 ||
        cells.some((cell) => {
          const box = cell.getBoundingClientRect(),
            style = getComputedStyle(cell);
          return (
            box.left < bounds.left ||
            box.top < bounds.top ||
            box.right > bounds.right ||
            box.bottom > bounds.bottom ||
            style.backgroundImage !== 'none' ||
            style.backgroundColor !== 'rgb(255, 255, 255)'
          );
        })
      )
        throw new Error('Unsupported loader cells or color behavior');
      if (bounds.width !== 8 || bounds.height !== 8)
        throw new Error(
          'Unsupported loader geometry; source must remain 8 CSS px',
        );
      return {
        loader: Number(loader.duration),
        breathe: Number(breathe.duration),
      };
    });
    const identity: CanvasAnimationSample[] = [
      { timeMs: 0, transform: [1, 0, 0, 1, 0, 0], opacity: 1 },
    ];
    const loaderGeometry = () =>
      page.evaluate(() => {
        const parent = document.querySelector('.agent-canvas-loader')!;
        const parentBox = parent.getBoundingClientRect();
        if (getComputedStyle(parent).transform !== 'none')
          throw new Error('Unsupported loader transform');
        return [...parent.querySelectorAll('i')].map((cell) => {
          const style = getComputedStyle(cell),
            box = cell.getBoundingClientRect();
          const radii = [
            style.borderTopLeftRadius,
            style.borderTopRightRadius,
            style.borderBottomRightRadius,
            style.borderBottomLeftRadius,
          ];
          if (
            style.transform !== 'none' ||
            !radii.every((r) => r === radii[0] && /^\d*\.?\d+px$/.test(r)) ||
            style.backgroundImage !== 'none' ||
            style.backgroundColor !== 'rgb(255, 255, 255)'
          )
            throw new Error('Unsupported loader rounded rectangle geometry');
          const radius = parseFloat(radii[0]);
          if (radius > Math.min(box.width, box.height) / 2)
            throw new Error('Unsupported overlapping loader radii');
          return {
            bounds: [
              box.x - parentBox.x,
              box.y - parentBox.y,
              box.width,
              box.height,
            ] as [number, number, number, number],
            radius,
            opacity: Number(style.opacity),
          };
        });
      });
    const cells = await loaderGeometry();
    const primitives: CanvasAnimationPrimitive[] = [];
    for (const [index, cell] of cells.entries()) {
      primitives.push({
        kind: 'roundedRect',
        bounds: cell.bounds,
        radius: cell.radius,
        tintSlot: 0,
        samples: await samples(
          page,
          `.agent-canvas-loader i:nth-child(${index + 1})`,
          2 * timing.loader,
          true,
        ),
      });
    }
    // The initial delayed ramp is separate from the repeating steady cycle.
    // Validate the source at the exact wrap, not just the sampled last frame.
    await setCanvasAnimationPhase(page, 2 * timing.loader);
    const wrap = await loaderGeometry();
    for (const [index, cell] of wrap.entries()) {
      const steady = primitives[index].samples.find(
        (sample) => sample.timeMs === timing.loader,
      );
      if (!steady || Math.abs(steady.opacity - cell.opacity) > 1e-5)
        throw new Error('Unsupported loader loop wrap');
    }
    if (
      !primitives.some((primitive) =>
        primitive.samples.some(
          (sample) =>
            sample.timeMs < timing.loader &&
            Math.abs(
              sample.opacity -
                (primitive.samples.find(
                  (next) =>
                    Math.abs(next.timeMs - sample.timeMs - timing.loader) <
                    1e-5,
                )?.opacity ?? sample.opacity),
            ) > 1e-5,
        ),
      )
    )
      throw new Error('Unsupported loader initial ramp');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await validateCanvasAnimationFixtureAnimations(page);
    const reducedCells = await loaderGeometry();
    const reducedPrimitives: CanvasAnimationPrimitive[] = reducedCells.map(
      (cell) => ({
        kind: 'roundedRect',
        bounds: cell.bounds,
        radius: cell.radius,
        tintSlot: 0,
        samples: [
          { timeMs: 0, transform: [1, 0, 0, 1, 0, 0], opacity: cell.opacity },
        ],
      }),
    );
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    clips.push({
      id: 'loader',
      durationMs: timing.loader,
      introDurationMs: timing.loader,
      loop: true,
      fill: 'both',
      space: 'screen',
      bounds: [0, 0, 8, 8],
      clip: null,
      primitives,
      reducedMotion: { primitives: reducedPrimitives },
    });
    const breathe = await samples(
      page,
      '.agent-canvas-working-frame',
      timing.breathe,
      true,
    );
    const outline = await page
      .locator('.agent-canvas-working-frame')
      .evaluate((element) =>
        Number(getComputedStyle(element).strokeWidth.replace('px', '')),
      );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await validateCanvasAnimationFixtureAnimations(page);
    const reducedOpacity = await page
      .locator('.agent-canvas-working-frame')
      .evaluate((element) => Number(getComputedStyle(element).opacity));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    clips.push({
      id: 'breathe',
      durationMs: timing.breathe,
      introDurationMs: 0,
      loop: true,
      fill: 'both',
      space: 'world',
      bounds: [0, 0, 1000, 1000],
      clip: null,
      primitives: [
        {
          kind: 'stroke',
          bounds: [0, 0, 1000, 1000],
          tintSlot: 0,
          samples: breathe,
          points: [
            [0, 0],
            [1000, 0],
            [1000, 1000],
            [0, 1000],
          ],
          closed: true,
          widthCssPx: outline,
        },
      ],
      reducedMotion: {
        primitives: [
          {
            kind: 'stroke',
            bounds: [0, 0, 1000, 1000],
            tintSlot: 0,
            samples: [{ ...identity[0], opacity: reducedOpacity }],
            points: [
              [0, 0],
              [1000, 0],
              [1000, 1000],
              [0, 1000],
            ],
            closed: true,
            widthCssPx: outline,
          },
        ],
      },
    });
    for (const operation of ['read', 'look', 'review'] as const) {
      const description = await page.evaluate((operation) => {
        type SourceWindow = Window &
          typeof globalThis & {
            createSourceMotion: (
              defs: SVGDefsElement,
              clip: string,
              operation: string,
            ) => {
              element: SVGGElement;
              paint: (quad: { x: number; y: number }[]) => void;
            };
          };
        const source = (window as SourceWindow).createSourceMotion(
          document.querySelector('defs')!,
          'target',
          operation,
        );
        source.paint([
          { x: 0, y: 0 },
          { x: 1000, y: 0 },
          { x: 1000, y: 1000 },
          { x: 0, y: 1000 },
        ]);
        document.querySelector('svg')!.append(source.element);
        const motion = source.element.querySelector('.agent-canvas-motion')!;
        const allowed = new Set(['g', 'rect', 'line', 'ellipse']);
        const attributes = new Set([
          'clip-path',
          'data-agent-motion',
          'transform',
          'color',
          'class',
          'data-operation',
          'style',
          'fill',
          'x',
          'y',
          'width',
          'height',
          'cx',
          'cy',
          'rx',
          'ry',
          'x1',
          'x2',
          'y1',
          'y2',
          'stroke',
          'stroke-width',
          'vector-effect',
          'opacity',
        ]);
        for (const element of [
          source.element,
          ...source.element.querySelectorAll('*'),
        ]) {
          if (!allowed.has(element.tagName))
            throw new Error(`Unsupported SVG primitive ${element.tagName}`);
          for (const attribute of element.getAttributeNames())
            if (!attributes.has(attribute))
              throw new Error(`Unsupported SVG attribute ${attribute}`);
          const style = getComputedStyle(element);
          if (style.filter !== 'none' || style.mixBlendMode !== 'normal')
            throw new Error('Unsupported SVG visual behavior');
        }
        if (
          motion.querySelectorAll('rect,ellipse').length !== 1 ||
          motion.querySelectorAll('line').length > 1
        )
          throw new Error('Unsupported number of visual primitives');
        for (const stop of document.querySelectorAll('defs stop')) {
          if (
            getComputedStyle(stop).stopColor !== 'rgb(255, 255, 255)' ||
            stop.getAnimations().length
          )
            throw new Error('Unsupported gradient color role or animated stop');
        }
        const light = motion.querySelector(
          'rect,ellipse',
        ) as SVGGraphicsElement;
        const bounds = light.getBBox();
        const line = motion.querySelector('line');
        return {
          durationMs: Number(
            motion.getAnimations()[0].effect!.getTiming().duration,
          ),
          bounds: [bounds.x, bounds.y, bounds.width, bounds.height] as [
            number,
            number,
            number,
            number,
          ],
          line: line
            ? {
                points: [
                  [
                    Number(line.getAttribute('x1')),
                    Number(line.getAttribute('y1') ?? 0),
                  ],
                  [
                    Number(line.getAttribute('x2')),
                    Number(line.getAttribute('y2') ?? 0),
                  ],
                ] as [number, number][],
                width: Number(line.getAttribute('stroke-width')),
                opacity: Number(line.getAttribute('opacity')),
              }
            : null,
        };
      }, operation);
      const track = await samples(
        page,
        `[data-operation="${operation}"]`,
        description.durationMs,
        false,
      );
      const mask = await page.evaluate(
        async ({ operation, bounds, padding }) => {
          const motion = document.querySelector(
            `[data-operation="${operation}"]`,
          )!;
          const shape = motion
            .querySelector('rect,ellipse')!
            .cloneNode(true) as SVGElement;
          const defs = document
            .querySelector('defs')!
            .cloneNode(true) as SVGDefsElement;
          for (const stop of defs.querySelectorAll('stop'))
            stop.setAttribute('stop-color', 'white');
          // Dense along the gradient, cheap along an axis with constant alpha.
          const width =
            operation === 'read' ? 4 : operation === 'look' ? 1024 : 512;
          const height =
            operation === 'read'
              ? 512
              : operation === 'look'
                ? Math.ceil((1024 * bounds[3]) / bounds[2])
                : 4;
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" preserveAspectRatio="none" viewBox="${bounds.join(' ')}">${defs.outerHTML}${shape.outerHTML}</svg>`;
          const image = new Image();
          image.src = 'data:image/svg+xml;base64,' + btoa(svg);
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = width + 2 * padding;
          canvas.height = height + 2 * padding;
          canvas.getContext('2d')!.drawImage(image, padding, padding);
          return {
            png: canvas.toDataURL('image/png'),
            width: canvas.width,
            height: canvas.height,
            contentWidth: width,
            contentHeight: height,
          };
        },
        { operation, bounds: description.bounds, padding: PADDING },
      );
      const imageId = `${operation}-mask`;
      addImage(imageId, mask);
      const primitives: CanvasAnimationPrimitive[] = [];
      if (description.line)
        primitives.push({
          kind: 'stroke',
          bounds: [0, 0, 1000, 1],
          tintSlot: 0,
          samples: track.map((sample) => ({
            ...sample,
            opacity: sample.opacity * description.line!.opacity,
          })),
          points: description.line.points,
          closed: false,
          widthCssPx: description.line.width,
        });
      primitives.push({
        kind: 'mask',
        bounds: description.bounds,
        tintSlot: operation === 'read' ? 0 : operation === 'look' ? 1 : 2,
        samples: track,
        variants: [
          {
            density: 1,
            imageId,
            frames: [
              {
                timeMs: 0,
                rect: [2, 2, mask.contentWidth, mask.contentHeight],
              },
            ],
          },
        ],
      });
      clips.push({
        id: operation,
        durationMs: description.durationMs,
        introDurationMs: 0,
        loop: false,
        fill: 'both',
        space: 'world',
        bounds: [0, 0, 1000, 1000],
        clip: [0, 0, 1000, 1000],
        primitives,
        reducedMotion: { primitives: [] },
      });
      await page
        .locator(`[data-agent-motion="${operation}"]`)
        .evaluate((element) => element.remove());
      await page
        .locator('#target-light')
        .evaluate((element) => element.remove());
    }
    const catalog: CanvasAnimationCatalog = {
      formatVersion: 2,
      sourceFingerprint: canvasAnimationFingerprint(input),
      sampleRateHz: SAMPLE_RATE,
      images,
      clips,
    };
    validateCanvasAnimationCatalog(catalog);
    return { catalog, files };
  } finally {
    await browser.close();
  }
}
