import assert from 'node:assert/strict';
import { webkit, type Page } from 'playwright';
import {
  createCanvasAnimationFixture,
  exportCanvasAnimations,
  validateCanvasAnimationCss,
  setCanvasAnimationPhase,
  validateCanvasAnimationCatalog,
  validateCanvasAnimationFixtureAnimations,
  type CanvasAnimationCatalogExport,
  type CanvasAnimationSources,
} from './exportCanvasAnimations';

export interface CanvasAnimationRenderVerification {
  readonly comparisons: number;
  readonly unsupportedAnimationChecks: number;
  readonly maximumMeanChannelError: number;
  readonly maximumDifferentPixelRatio: number;
  readonly repeatedPhasesMatch: boolean;
}

/** Negative browser regressions belong to explicit verification, never the unit gate. */
async function verifyCanvasAnimationGuards(
  page: Page,
  input: CanvasAnimationSources,
): Promise<number> {
  let checks = 0;
  const rejects = async (promise: Promise<unknown>, pattern: RegExp) => {
    await assert.rejects(promise, pattern);
    checks++;
  };
  const pulse = `
    @media (prefers-reduced-motion: no-preference) {
      .agent-canvas-working-frame {
        animation: agent-frame-breathe 2200ms ease-in-out infinite,
          review-probe-stroke 2200ms linear infinite;
      }
    }
    @keyframes review-probe-stroke {
      0%, 25%, 30%, 100% { stroke: currentColor; }
      27% { stroke: red; }
    }
  `;
  // This pulse is legal static CSS and falls between sparse oracle phases.
  // Prove real source red at594ms, then require structural rejection atphase0.
  validateCanvasAnimationCss(input.css + pulse);
  await createCanvasAnimationFixture(page, {
    ...input,
    css: input.css + pulse,
  });
  await setCanvasAnimationPhase(page, 594);
  assert.equal(
    await page
      .locator('.agent-canvas-working-frame')
      .evaluate((element) => getComputedStyle(element).stroke),
    'rgb(255, 0, 0)',
  );
  await setCanvasAnimationPhase(page, 0);
  await rejects(
    validateCanvasAnimationFixtureAnimations(page),
    /Unsupported animated property: stroke/,
  );
  await rejects(
    exportCanvasAnimations({ ...input, css: input.css + pulse }),
    /Unsupported animated property: stroke/,
  );

  for (const geometry of [
    'border-radius: .5px 1px',
    'border-radius: 2px',
    'transform: scale(.5)',
  ]) {
    await rejects(
      exportCanvasAnimations({
        ...input,
        css: input.css + `.agent-canvas-loader i { ${geometry}; }`,
      }),
      /Unsupported.*(geometry|radii)/,
    );
  }

  const opacityPulse =
    '@keyframes guard-owner-pulse { from { opacity: 1; } to { opacity: 0.5; } }';
  await createCanvasAnimationFixture(page, {
    ...input,
    css:
      input.css +
      opacityPulse +
      '.agent-canvas-overlay { animation: guard-owner-pulse 2200ms infinite; }',
  });
  await rejects(
    validateCanvasAnimationFixtureAnimations(page),
    /Unsupported animation owner/,
  );
  await createCanvasAnimationFixture(page, {
    ...input,
    css:
      input.css +
      opacityPulse +
      '.agent-canvas-motion > rect { animation: guard-owner-pulse 2200ms infinite; }',
  });
  await page.evaluate(() => {
    const motion = Reflect.get(window, 'createSourceMotion')(
      document.querySelector('defs'),
      'target',
      'read',
    );
    document.querySelector('svg')!.append(motion.element);
  });
  await rejects(
    validateCanvasAnimationFixtureAnimations(page),
    /Unsupported animation owner/,
  );
  await createCanvasAnimationFixture(page, {
    ...input,
    css:
      input.css +
      opacityPulse +
      '@media (prefers-reduced-motion: reduce) { .agent-canvas-loader i { animation: guard-owner-pulse 2200ms infinite; } }',
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await rejects(
    validateCanvasAnimationFixtureAnimations(page),
    /Unsupported animation owner/,
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await createCanvasAnimationFixture(page, input);
  await page.evaluate(() => {
    for (const operation of ['read', 'look', 'review']) {
      const motion = Reflect.get(window, 'createSourceMotion')(
        document.querySelector('defs'),
        `guard-${operation}`,
        operation,
      );
      document.querySelector('svg')!.append(motion.element);
    }
  });
  await validateCanvasAnimationFixtureAnimations(page);
  return checks;
}

/** Compare source DOM pixels to generic exported SVG strokes and Canvas2D masks. */
export async function verifyCanvasAnimationRender(
  input: CanvasAnimationSources,
  exported: CanvasAnimationCatalogExport,
): Promise<CanvasAnimationRenderVerification> {
  validateCanvasAnimationCatalog(exported.catalog);
  const browser = await webkit.launch();
  let comparisons = 0;
  let maximumMeanChannelError = 0;
  let maximumDifferentPixelRatio = 0;
  try {
    const page = await browser.newPage({
      viewport: { width: 2048, height: 1536 },
      reducedMotion: 'no-preference',
    });
    const unsupportedAnimationChecks = await verifyCanvasAnimationGuards(
      page,
      input,
    );
    await createCanvasAnimationFixture(page, input);
    const images = Object.fromEntries(
      exported.catalog.images.map((image) => [
        image.id,
        `data:image/png;base64,${Buffer.from(exported.files.get(image.src)!).toString('base64')}`,
      ]),
    );
    for (const theme of ['light', 'dark']) {
      for (const clip of exported.catalog.clips) {
        const targets =
          clip.space === 'screen'
            ? [[1, 0, 0, 1, 20, 20]]
            : [
                [0.12, 0, 0, 0.09, 30, 30],
                [1.5, 0, 0, 0.95, 40, 40],
                [0.95, 0.3, -0.24, 0.65, 350, 80],
              ];
        for (const target of targets) {
          for (const fraction of [
            0,
            0.375,
            0.8125,
            ...(clip.introDurationMs
              ? [1, 1.375, 1.8125]
              : clip.loop
                ? []
                : [1]),
          ]) {
            const timeMs =
              (Math.round(
                (fraction * clip.durationMs * exported.catalog.sampleRateHz) /
                  1000,
              ) *
                1000) /
              exported.catalog.sampleRateHz;
            for (const reduced of [false, true]) {
              if (reduced && fraction !== 0) continue;
              await page.emulateMedia({
                reducedMotion: reduced ? 'reduce' : 'no-preference',
              });
              await page.evaluate(
                ({ clip, target, theme }) => {
                  const root = document.querySelector(
                    '.agent-canvas-overlay',
                  ) as HTMLElement;
                  root.style.visibility = 'visible';
                  root.style.setProperty(
                    '--selection',
                    theme === 'light' ? '#2563eb' : '#94b7ff',
                  );
                  root.style.setProperty('--agent-look-light', '#dcecff');
                  root.style.setProperty('--agent-review-light', '#f3f7ff');
                  document.body.style.background =
                    theme === 'light' ? '#fafafa' : '#17191f';
                  document.querySelector('canvas')?.remove();
                  document.querySelector('[data-export-vector]')?.remove();
                  document.querySelector('[data-agent-motion]')?.remove();
                  const loader = document.querySelector(
                    '.agent-canvas-loader',
                  ) as HTMLElement;
                  loader.style.display = clip.id === 'loader' ? 'grid' : 'none';
                  loader.style.transform = `matrix(${target.join(',')})`;
                  const outline = document.querySelector(
                    '.agent-canvas-working-frame',
                  ) as SVGElement;
                  outline.style.display = clip.id === 'breathe' ? '' : 'none';
                  const point = (x: number, y: number) => ({
                    x: target[0] * x + target[2] * y + target[4],
                    y: target[1] * x + target[3] * y + target[5],
                  });
                  const quad = [
                    point(0, 0),
                    point(1000, 0),
                    point(1000, 1000),
                    point(0, 1000),
                  ];
                  const points = quad
                    .map((point) => `${point.x},${point.y}`)
                    .join(' ');
                  outline.setAttribute('points', points);
                  const path = document.querySelector('#target')!;
                  path.innerHTML = `<polygon points="${points}"/>`;
                  if (['read', 'look', 'review'].includes(clip.id)) {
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
                    document.querySelector('#target-light')?.remove();
                    const motion = (window as SourceWindow).createSourceMotion(
                      document.querySelector('defs')!,
                      'target',
                      clip.id,
                    );
                    motion.paint(quad);
                    document.querySelector('svg')!.append(motion.element);
                  }
                },
                { clip, target, theme },
              );
              await validateCanvasAnimationFixtureAnimations(page);
              await setCanvasAnimationPhase(
                page,
                Math.min(timeMs, clip.introDurationMs + clip.durationMs),
              );
              const source = await page.screenshot({
                omitBackground: false,
                animations: 'allow',
              });
              // Repeated time assignment must yield byte-identical source pixels.
              await setCanvasAnimationPhase(
                page,
                Math.min(timeMs, clip.introDurationMs + clip.durationMs),
              );
              const repeated = await page.screenshot({
                omitBackground: false,
                animations: 'allow',
              });
              if (!source.equals(repeated))
                throw new Error(`Non-deterministic source phase: ${clip.id}`);
              await page.evaluate(
                async ({ clip, target, theme, timeMs, images, reduced }) => {
                  const canvas = document.createElement('canvas');
                  canvas.width = 2048;
                  canvas.height = 1536;
                  const context = canvas.getContext('2d')!;
                  const colors = [
                    theme === 'light' ? '#2563eb' : '#94b7ff',
                    '#dcecff',
                    '#f3f7ff',
                  ];
                  const matrix = new DOMMatrix(target);
                  const point = (x: number, y: number, matrix: DOMMatrix) =>
                    new DOMPoint(x, y).matrixTransform(matrix);
                  context.save();
                  if (clip.clip) {
                    const [x, y, w, h] = clip.clip;
                    const corners = [
                      point(x, y, matrix),
                      point(x + w, y, matrix),
                      point(x + w, y + h, matrix),
                      point(x, y + h, matrix),
                    ];
                    context.beginPath();
                    context.moveTo(corners[0].x, corners[0].y);
                    for (const corner of corners.slice(1))
                      context.lineTo(corner.x, corner.y);
                    context.closePath();
                    context.clip();
                  }
                  const primitives = reduced
                    ? clip.reducedMotion.primitives
                    : clip.primitives;
                  for (const primitive of primitives) {
                    let sample = primitive.samples[0];
                    for (const candidate of primitive.samples)
                      if (candidate.timeMs <= timeMs + 0.00001)
                        sample = candidate;
                    const combined = matrix.multiply(
                      new DOMMatrix([...sample.transform]),
                    );
                    context.globalAlpha = sample.opacity;
                    if (primitive.kind === 'stroke') {
                      // Reconstruct only generic exported geometry. WebKit's SVG
                      // rasterizer avoids conflating representation fidelity with
                      // Skia vector-edge antialiasing, a separate integration gate.
                      const points = primitive.points
                        .map(([x, y]) => {
                          const p = point(x, y, combined);
                          return `${p.x},${p.y}`;
                        })
                        .join(' ');
                      const tag = primitive.closed ? 'polygon' : 'polyline';
                      const clipping = clip.clip
                        ? `<defs><clipPath id="replay-clip"><polygon points="${[point(0, 0, matrix), point(1000, 0, matrix), point(1000, 1000, matrix), point(0, 1000, matrix)].map((p) => `${p.x},${p.y}`).join(' ')}"/></clipPath></defs>`
                        : '';
                      const vector = document.createElementNS(
                        'http://www.w3.org/2000/svg',
                        'svg',
                      );
                      vector.setAttribute('width', '2048');
                      vector.setAttribute('height', '1536');
                      vector.dataset.exportVector = '';
                      vector.style.position = 'absolute';
                      vector.style.inset = '0';
                      vector.innerHTML =
                        clipping +
                        `<g${clip.clip ? ' clip-path="url(#replay-clip)"' : ''}><${tag} points="${points}" fill="none" stroke="${colors[primitive.tintSlot]}" stroke-width="${primitive.widthCssPx}" opacity="${sample.opacity}"/></g>`;
                      document.body.append(vector);
                    } else if (primitive.kind === 'roundedRect') {
                      context.save();
                      context.setTransform(combined);
                      context.fillStyle = colors[primitive.tintSlot];
                      context.beginPath();
                      context.roundRect(...primitive.bounds, primitive.radius);
                      context.fill();
                      context.restore();
                    } else {
                      const variant = primitive.variants[0];
                      let frame = variant.frames[0];
                      for (const candidate of variant.frames)
                        if (candidate.timeMs <= timeMs + 0.00001)
                          frame = candidate;
                      const image = new Image();
                      image.src = images[variant.imageId];
                      await image.decode();
                      const [sx, sy, sw, sh] = frame.rect;
                      const tint = document.createElement('canvas');
                      tint.width = sw;
                      tint.height = sh;
                      const tinted = tint.getContext('2d')!;
                      tinted.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
                      if (primitive.kind === 'mask') {
                        tinted.globalCompositeOperation = 'source-in';
                        tinted.fillStyle = colors[primitive.tintSlot];
                        tinted.fillRect(0, 0, sw, sh);
                      }
                      context.save();
                      context.setTransform(combined);
                      context.drawImage(tint, ...primitive.bounds);
                      context.restore();
                    }
                  }
                  context.restore();
                  (
                    document.querySelector(
                      '.agent-canvas-overlay',
                    ) as HTMLElement
                  ).style.visibility = 'hidden';
                  canvas.style.position = 'absolute';
                  canvas.style.inset = '0';
                  document.body.append(canvas);
                },
                {
                  clip,
                  target,
                  theme,
                  timeMs: Math.min(
                    timeMs,
                    clip.introDurationMs + clip.durationMs,
                  ),
                  images,
                  reduced,
                },
              );
              const reconstructed = await page.screenshot({
                omitBackground: false,
                animations: 'allow',
              });
              const difference = await page.evaluate(
                async ({ source, reconstructed }) => {
                  const pixels = async (src: string) => {
                    const image = new Image();
                    image.src = src;
                    await image.decode();
                    const canvas = document.createElement('canvas');
                    canvas.width = image.width;
                    canvas.height = image.height;
                    const context = canvas.getContext('2d')!;
                    context.drawImage(image, 0, 0);
                    return context.getImageData(
                      0,
                      0,
                      canvas.width,
                      canvas.height,
                    ).data;
                  };
                  const a = await pixels(source);
                  const b = await pixels(reconstructed);
                  let error = 0;
                  let different = 0;
                  let painted = 0;
                  // Background exclusion keeps the metric honest for a small 8px loader in a large viewport.
                  const background = [a[0], a[1], a[2]];
                  for (let i = 0; i < a.length; i += 4) {
                    let delta = 0;
                    let active = false;
                    for (let c = 0; c < 3; c++) {
                      delta += Math.abs(a[i + c] - b[i + c]);
                      if (
                        a[i + c] !== background[c] ||
                        b[i + c] !== background[c]
                      )
                        active = true;
                    }
                    if (active) {
                      painted++;
                      error += delta;
                      if (delta > 24) different++;
                    }
                  }
                  return {
                    mean: error / Math.max(1, painted * 3),
                    ratio: different / Math.max(1, painted),
                  };
                },
                {
                  source: `data:image/png;base64,${source.toString('base64')}`,
                  reconstructed: `data:image/png;base64,${reconstructed.toString('base64')}`,
                },
              );
              comparisons++;
              maximumMeanChannelError = Math.max(
                maximumMeanChannelError,
                difference.mean,
              );
              maximumDifferentPixelRatio = Math.max(
                maximumDifferentPixelRatio,
                difference.ratio,
              );
              if (difference.mean > 2 || difference.ratio > 0.03) {
                throw new Error(
                  `Source/export fidelity mismatch ${clip.id} ${theme} phase=${timeMs} reduced=${reduced} target=${target}: ${JSON.stringify(difference)}`,
                );
              }
            }
          }
        }
      }
    }
    return {
      comparisons,
      unsupportedAnimationChecks,
      maximumMeanChannelError,
      maximumDifferentPixelRatio,
      repeatedPhasesMatch: true,
    };
  } finally {
    await browser.close();
  }
}
