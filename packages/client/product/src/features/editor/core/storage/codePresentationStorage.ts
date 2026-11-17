import { z } from 'zod';
import type { SavedCodePresentation } from '../code-mode/codeModePresentation';
import type { CodeProjectReference } from '../code-projects/codeProjectPreviews';
import { PIP_ANCHORS } from '../code-mode/codeModeGeometry';
import { editorStorage, EDITOR_STORAGE_KEYS } from './editorStorage';

const id = z.string().min(1);
const browser = z.object({ kind: z.literal('browser'), id: id.nullable() });
const canvas = z.object({ kind: z.literal('design'), id: id.nullable() });
const view = z.discriminatedUnion('kind', [browser, canvas]);
const point = z.object({ x: z.number(), y: z.number() });
const size = z.object({
  width: z.number().positive(),
  height: z.number().positive(),
});
const schema = z.object({
  version: z.literal(1),
  mode: z.enum(['code', 'design']),
  mainScreen: z.enum(['app', 'canvas']),
  dock: z.object({
    closed: z.boolean(),
    designTabs: z.array(id),
    canvasSourceId: id.nullable(),
    activeDesignTabId: id.nullable(),
    alternateBrowser: browser.nullable(),
    views: z.object({ app: view, canvas: view }).optional().catch(undefined),
    tabActivationHistory: z.array(id).optional().catch(undefined),
  }),
  pip: z.object({
    anchor: z.enum(PIP_ANCHORS).nullable(),
    size,
    offset: point,
    tucked: z
      .object({ edge: z.enum(['left', 'right']), centerY: z.number() })
      .nullable(),
  }),
  projectPreview: z
    .object({
      id,
      name: id,
      workspaceId: id,
      previewRecipe: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
      previewAttemptId: id.max(200).optional(),
    })
    .optional()
    .catch(undefined),
  camera: z
    .object({
      pageId: id,
      viewport: point.extend({ scale: z.number().positive() }),
      size,
    })
    .optional(),
});

export type SavedCodeCamera = NonNullable<z.infer<typeof schema>['camera']>;

export function createCodePresentationStorage(
  ownerId: string,
  documentKey: string,
) {
  const key = `${EDITOR_STORAGE_KEYS.codePresentation}:${encodeURIComponent(ownerId)}:${encodeURIComponent(documentKey)}`;
  return {
    read() {
      const parsed = schema.safeParse(editorStorage.get<unknown>(key, null));
      return parsed.success ? parsed.data : undefined;
    },
    write(
      snapshot: SavedCodePresentation,
      camera?: SavedCodeCamera,
      projectPreview?: CodeProjectReference,
    ) {
      editorStorage.set(key, {
        version: 1,
        ...snapshot,
        camera,
        projectPreview,
      });
    },
  };
}
