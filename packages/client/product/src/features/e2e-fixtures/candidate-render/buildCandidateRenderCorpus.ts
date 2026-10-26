import { buildTextDocFragment, createNode } from '@repo/engine/nodes';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  type NativeSceneResourceBundleV2,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { hexToRgba, solidFill } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import type { CanonicalMaterializationForRenderV1 } from '@repo/renderer';
import interVariableUrl from '@/assets/fonts/InterVariable.ttf?url';
import interVariableItalicUrl from '@/assets/fonts/InterVariable-Italic.ttf?url';

export type CandidateRenderE2EScenario =
  | 'capability-corpus'
  | 'missing-font-readiness';

export const CANDIDATE_RENDER_CAPABILITY_ROOT_ID =
  'frontier-render-capability-root';
export const CANDIDATE_RENDER_IMAGE_RESOURCE_ID =
  'frontier-render-image-checker';
export const CANDIDATE_RENDER_MISSING_FONT_FAMILY =
  'Frontier Render Missing Font';

const IMAGE_BYTES = Object.freeze([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0,
  0, 0, 2, 8, 6, 0, 0, 0, 114, 182, 13, 36, 0, 0, 0, 27, 73, 68, 65, 84, 120,
  94, 99, 248, 175, 160, 240, 95, 225, 78, 194, 127, 6, 133, 132, 255, 255, 255,
  63, 80, 248, 15, 0, 83, 73, 10, 22, 221, 118, 230, 79, 0, 0, 0, 0, 73, 69, 78,
  68, 174, 66, 96, 130,
]);

export interface CandidateRenderCorpus {
  readonly rootId: typeof CANDIDATE_RENDER_CAPABILITY_ROOT_ID;
  readonly materialization: CanonicalMaterializationForRenderV1;
}

async function fetchBundledFont(url: string, label: string): Promise<number[]> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Bundled Inter ${label} fetch failed with ${response.status}`,
    );
  }
  return [...new Uint8Array(await response.arrayBuffer())];
}

function buildResources(
  regular: readonly number[],
  italic: readonly number[],
): NativeSceneResourceBundleV2 {
  return createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [
      {
        id: 'font:inter:400:normal',
        family: 'Inter',
        weight: 400,
        style: 'normal',
        bytes: regular,
      },
      {
        id: 'font:inter:700:normal',
        family: 'Inter',
        weight: 700,
        style: 'normal',
        bytes: regular,
      },
      {
        id: 'font:inter:400:italic',
        family: 'Inter',
        weight: 400,
        style: 'italic',
        bytes: italic,
      },
    ],
    images: [
      {
        id: CANDIDATE_RENDER_IMAGE_RESOURCE_ID,
        mimeType: 'image/png',
        width: 2,
        height: 2,
        bytes: IMAGE_BYTES,
      },
    ],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
}

function addCapabilities(
  scenario: CandidateRenderE2EScenario,
): ReturnType<typeof createStandaloneSceneGraph> {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: 0, y: 0, width: 960, height: 640, rotation: 0 },
    children: { clipContent: true },
    fills: {
      fills: [solidFill({ r: 0.965, g: 0.976, b: 0.992, a: 1 })],
    },
  });
  root.id = CANDIDATE_RENDER_CAPABILITY_ROOT_ID;
  root.name = 'Frontier render capability corpus';
  graph.addNode(root);

  const text = createNode('text', {
    transform: { x: 40, y: 36, width: 880, height: 72, rotation: 0 },
    text: {
      autoResize: 'fixed',
      verticalAlign: 'middle',
      textTruncation: 'none',
      maxLines: null,
      leadingTrim: 'none',
      hangingPunctuation: false,
      hangingList: false,
      doc: buildTextDocFragment([
        {
          runs: [
            {
              text: 'Regular  ',
              marks: [
                {
                  type: 'fontFamily',
                  attrs: {
                    value:
                      scenario === 'missing-font-readiness'
                        ? CANDIDATE_RENDER_MISSING_FONT_FAMILY
                        : 'Inter',
                  },
                },
                { type: 'fontWeight', attrs: { value: 400 } },
                { type: 'fontSize', attrs: { value: 28 } },
                {
                  type: 'fills',
                  attrs: { value: [solidFill(hexToRgba('#111827'))] },
                },
              ],
            },
            {
              text: 'Bold  ',
              marks: [
                { type: 'fontFamily', attrs: { value: 'Inter' } },
                { type: 'fontWeight', attrs: { value: 700 } },
                { type: 'fontSize', attrs: { value: 28 } },
                {
                  type: 'fills',
                  attrs: { value: [solidFill(hexToRgba('#f97316'))] },
                },
              ],
            },
            {
              text: 'Italic',
              marks: [
                { type: 'fontFamily', attrs: { value: 'Inter' } },
                { type: 'fontWeight', attrs: { value: 400 } },
                { type: 'fontStyle', attrs: { value: 'italic' } },
                { type: 'fontSize', attrs: { value: 28 } },
                {
                  type: 'fills',
                  attrs: { value: [solidFill(hexToRgba('#2563eb'))] },
                },
              ],
            },
          ],
        },
      ]),
    },
  });
  text.id = 'frontier-render-text';
  text.name = 'Typography: mixed runs';
  graph.addNode(text, root.id);

  const radial = createNode('ellipse', {
    transform: { x: 40, y: 140, width: 250, height: 180, rotation: 0 },
    fills: {
      fills: [
        {
          paint: {
            type: 'radial-gradient',
            center: { x: 0.35, y: 0.3 },
            radius: { x: 0.7, y: 0.8 },
            stops: [
              {
                id: 'frontier-radial-0',
                position: 0,
                color: { r: 1, g: 0.95, b: 0.35, a: 1 },
              },
              {
                id: 'frontier-radial-1',
                position: 0.55,
                color: { r: 0.96, g: 0.25, b: 0.45, a: 1 },
              },
              {
                id: 'frontier-radial-2',
                position: 1,
                color: { r: 0.25, g: 0.16, b: 0.75, a: 1 },
              },
            ],
          },
          opacity: 1,
          visible: true,
        },
      ],
    },
  });
  radial.id = 'frontier-render-radial-gradient';
  radial.name = 'Radial gradient';
  graph.addNode(radial, root.id);

  const image = createNode('image', {
    transform: { x: 330, y: 140, width: 250, height: 180, rotation: 0 },
    image: { src: CANDIDATE_RENDER_IMAGE_RESOURCE_ID, fit: 'cover' },
    cornerRadius: { cornerRadius: uniformValue(20) },
  });
  image.id = 'frontier-render-image';
  image.name = 'Image paint';
  graph.addNode(image, root.id);

  const innerShadow = createNode('rect', {
    transform: { x: 620, y: 140, width: 300, height: 180, rotation: 0 },
    fills: {
      fills: [solidFill({ r: 0.92, g: 0.95, b: 1, a: 1 })],
    },
    cornerRadius: { cornerRadius: uniformValue(28) },
    effects: {
      effects: [
        {
          type: 'innerShadow',
          visible: true,
          color: { r: 0.05, g: 0.1, b: 0.25, a: 0.65 },
          offset: { x: 8, y: 10 },
          radius: 18,
          spread: 4,
        },
      ],
    },
  });
  innerShadow.id = 'frontier-render-inner-shadow';
  innerShadow.name = 'Inner shadow';
  graph.addNode(innerShadow, root.id);

  const blurDetailA = createNode('rect', {
    transform: { x: 40, y: 360, width: 430, height: 220, rotation: 0 },
    fills: { fills: [solidFill({ r: 0.05, g: 0.75, b: 0.7, a: 1 })] },
  });
  blurDetailA.id = 'frontier-render-blur-detail-a';
  blurDetailA.name = 'Background blur detail A';
  graph.addNode(blurDetailA, root.id);
  const blurDetailB = createNode('ellipse', {
    transform: { x: 240, y: 385, width: 190, height: 170, rotation: 0 },
    fills: { fills: [solidFill({ r: 1, g: 0.2, b: 0.45, a: 1 })] },
  });
  blurDetailB.id = 'frontier-render-blur-detail-b';
  blurDetailB.name = 'Background blur detail B';
  graph.addNode(blurDetailB, root.id);
  const blur = createNode('rect', {
    transform: { x: 105, y: 395, width: 300, height: 150, rotation: 0 },
    appearance: { opacity: 0.82, blendMode: 'normal' },
    fills: { fills: [solidFill({ r: 1, g: 1, b: 1, a: 0.38 })] },
    cornerRadius: { cornerRadius: uniformValue(24) },
    effects: {
      effects: [{ type: 'backgroundBlur', visible: true, radius: 18 }],
    },
  });
  blur.id = 'frontier-render-background-blur';
  blur.name = 'Background blur overlay';
  graph.addNode(blur, root.id);

  const smoothing = createNode('rect', {
    transform: { x: 540, y: 360, width: 380, height: 220, rotation: 0 },
    fills: { fills: [solidFill({ r: 0.15, g: 0.25, b: 0.8, a: 1 })] },
    cornerRadius: { cornerRadius: uniformValue(64) },
    cornerSmoothing: { cornerSmoothing: 0.72 },
  });
  smoothing.id = 'frontier-render-corner-smoothing';
  smoothing.name = 'Corner smoothing';
  graph.addNode(smoothing, root.id);

  return graph;
}

export async function buildCandidateRenderCorpus(
  scenario: CandidateRenderE2EScenario,
): Promise<CandidateRenderCorpus> {
  const [regular, italic] = await Promise.all([
    fetchBundledFont(interVariableUrl, 'regular'),
    fetchBundledFont(interVariableItalicUrl, 'italic'),
  ]);
  const graph = addCapabilities(scenario);
  const snapshot = encodeNativeSceneSnapshot(graph, [
    CANDIDATE_RENDER_CAPABILITY_ROOT_ID,
  ]);
  const materialization = Object.freeze({
    snapshot,
    resources: buildResources(regular, italic),
    snapshotHash: hashNativeSceneSnapshot(snapshot),
  });
  return Object.freeze({
    rootId: CANDIDATE_RENDER_CAPABILITY_ROOT_ID,
    materialization,
  });
}
