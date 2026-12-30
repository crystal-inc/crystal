import { z } from 'zod';
import {
  MAX_PROGRAM_COMPILE_MESSAGE_CHARS,
  validateProgramDefinition,
  type ProgramDefinition,
} from '@repo/paint';
import { AgentCanvasCommitReceiptSchema } from '../agent/canvas-commit';
import { RealtimeAuthorSchema } from '../workspace-realtime/author';
import {
  HostedAgentDocumentHeadSchema,
  HostedAgentDocumentProjectionSchema,
  HostedDocumentRequestSchema,
  HostedAgentDocumentResultSchema,
} from '../agent/hosted-document';
import { StockImageWireSchema } from '../image-search/contract';
import {
  AgentLocalFileSchema,
  LocalFilePathSchema,
  LocalFileRequestSchema,
} from './files';
import { BrowserCallSchema, BrowserExecutionWireSchema } from './browser-wire';
import { LocalAiAssignmentFenceSchema } from './execution';
import { CodeProjectWireResultSchema } from './code-project-wire';
import {
  CodeProjectLocalInputSchema,
  CodeProjectSchema,
  type CodeProject,
  type CodeProjectLocalInput,
} from './code-project';
import { AgentCatalogSchema } from './agents/catalog';
import {
  AgentConnectionRequestSchema,
  AgentConnectionResultSchema,
} from './agents/connection';
import { AcpAgentIdSchema } from './agents/identity';
import { AgentBindingsSchema, AgentInstallPlanSchema } from './agents/install';
import { ManagedProviderSchema } from './providers/identity';
import { LOCAL_AI_LIMITS, LocalAiEnvelopeSchema } from './execution';
import { LocalAiIdSchema } from './id';
import {
  UserMcpConnectionRequestSchema,
  UserMcpConnectionResultSchema,
  UserMcpPreferenceChangeSchema,
  UserMcpPreferencesSchema,
  UserMcpServerIdSchema,
  UserMcpServerListSchema,
  UserMcpServerStatusListSchema,
} from './user-mcp';
import {
  ProviderConnectionRequestSchema,
  ProviderConnectionResultSchema,
} from './provider-connection';

import {
  LocalProjectErrorCodeSchema,
  LocalProjectRequestSchema,
  LocalProjectSchema,
} from './projects';

export * from './provider-connection';
export * from './projects';
export * from './code-project';

/**
 * Bounds of the on-device design agent's helper IPC. Sizes are DECODED bytes; byte fields
 * travel as base64. A document snapshot or an agent RPC body may be far larger than the
 * execution envelope, so those two kinds get their own frame cap.
 */
export const LOCAL_AGENT_LIMITS = {
  /** A `document-open` snapshot, an agent RPC request body, or one whole (reassembled) update. */
  documentBytes: 128 * 1024 * 1024,
  /** One `document-update` / `document-agent-update` frame's update (or part of one). */
  updateBytes: 16 * 1024 * 1024,
  /** Senders split an update larger than this into `part`s of at most this size. */
  updatePartBytes: 8 * 1024 * 1024,
  /** A `document-sync` / `document-sync-result` Yjs state vector. */
  stateVectorBytes: 1024 * 1024,
  /** One `agent-rpc-chunk` of a response body. */
  chunkBytes: 1024 * 1024,
  /**
   * A whole line carrying a document snapshot or update, or an agent RPC body (base64 of
   * 128 MiB + JSON). The helper reads lines up to this size and answers a larger one TOO_LARGE.
   */
  frameBytes: 192 * 1024 * 1024,
  /** The decoded PNG of one `editor-response` (a rendered look); the frame is read up to `frameBytes`. */
  editorResponseBytes: 24 * 1024 * 1024,
  headers: 64,
} as const;

/** The most parts one update may be split into. */
const MAX_UPDATE_PARTS = Math.ceil(
  LOCAL_AGENT_LIMITS.documentBytes / LOCAL_AGENT_LIMITS.updatePartBytes,
);

/**
 * One part of an update too large for one frame: parts of one `id` arrive in order, and the
 * update is their concatenation. A Yjs update cannot be applied in pieces, so a receiver keeps
 * the parts until the last one (`createLocalAgentUpdateAssembler`).
 */
const UpdatePartSchema = z
  .object({
    id: LocalAiIdSchema,
    index: z.number().int().min(0),
    count: z.number().int().min(2).max(MAX_UPDATE_PARTS),
  })
  .strict()
  .refine((part) => part.index < part.count, 'Part index out of range');
/** The editor only keeps this copy ready. Absent: somebody uses it, as in every released frame. */
const UnusedCopySchema = z.literal(true).optional();
// Present on the last frame of a live commit, absent for catch-up deltas.
export const LocalAgentDocumentCommitSchema =
  AgentCanvasCommitReceiptSchema.extend({
    author: RealtimeAuthorSchema,
  });
export type LocalAgentDocumentCommit = z.infer<
  typeof LocalAgentDocumentCommitSchema
>;

export type LocalAgentUpdatePart = z.infer<typeof UpdatePartSchema>;

/** `update` cut into parts of at most `partBytes` (views, not copies); one part when it fits. */
export function localAgentUpdateParts(
  update: Uint8Array,
  partBytes: number = LOCAL_AGENT_LIMITS.updatePartBytes,
): Uint8Array[] {
  if (update.byteLength <= partBytes) return [update];
  const parts: Uint8Array[] = [];
  for (let offset = 0; offset < update.byteLength; offset += partBytes)
    parts.push(update.subarray(offset, offset + partBytes));
  return parts;
}

/**
 * Reassembles parted updates per document. A new update for a document replaces an unfinished
 * one (its sender gave up on it); a part out of order throws `LOCAL_AGENT_UPDATE_PART_ORDER`.
 * What is held is bounded by `documentBytes` per document; `forget` drops a document's.
 */
export function createLocalAgentUpdateAssembler() {
  const pending = new Map<
    string,
    { id: string; count: number; parts: Uint8Array[]; bytes: number }
  >();
  return {
    accept(
      documentId: string,
      part: LocalAgentUpdatePart,
      bytes: Uint8Array,
    ): Uint8Array | null {
      let entry = pending.get(documentId);
      if (part.index === 0) {
        entry = { id: part.id, count: part.count, parts: [], bytes: 0 };
        pending.set(documentId, entry);
      }
      // A late part of an update already superseded leaves the newer one alone.
      if (!entry || entry.id !== part.id)
        throw new Error('LOCAL_AGENT_UPDATE_PART_ORDER');
      if (entry.count !== part.count || entry.parts.length !== part.index) {
        pending.delete(documentId);
        throw new Error('LOCAL_AGENT_UPDATE_PART_ORDER');
      }
      entry.bytes += bytes.byteLength;
      if (entry.bytes > LOCAL_AGENT_LIMITS.documentBytes) {
        pending.delete(documentId);
        throw new Error('LOCAL_AGENT_UPDATE_TOO_LARGE');
      }
      entry.parts.push(bytes.slice());
      if (entry.parts.length < entry.count) return null;
      pending.delete(documentId);
      const whole = new Uint8Array(entry.bytes);
      let offset = 0;
      for (const piece of entry.parts) {
        whole.set(piece, offset);
        offset += piece.byteLength;
      }
      return whole;
    },
    forget(documentId: string): void {
      pending.delete(documentId);
    },
    clear(): void {
      pending.clear();
    },
  };
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Exact decoded length of a padded base64 string. */
export function base64DecodedBytes(value: string): number {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return (value.length / 4) * 3 - padding;
}

/** Base64 whose encoded length cannot exceed what `maxBytes` decoded bytes encode to. */
const base64 = (maxBytes: number) =>
  z
    .string()
    .max(Math.ceil(maxBytes / 3) * 4)
    .refine(
      (value) => value.length % 4 === 0 && BASE64.test(value),
      'Expected padded base64',
    );

const AgentRpcHeadersSchema = z
  .record(z.string().min(1).max(256), z.string().max(8192))
  .refine(
    (headers) => Object.keys(headers).length <= LOCAL_AGENT_LIMITS.headers,
    'Too many headers',
  );

/**
 * True when a local agent payload is well formed but carries more decoded bytes than the
 * helper accepts; the helper answers it `{ kind: 'error', code: 'TOO_LARGE' }`.
 */
export function exceedsLocalAgentLimit(
  payload: LocalAiHelperEnvelope['payload'],
): boolean {
  switch (payload.kind) {
    case 'agent-rpc':
      return (
        base64DecodedBytes(payload.body) > LOCAL_AGENT_LIMITS.documentBytes
      );
    case 'document-open':
      return (
        [payload.snapshot, ...(payload.updates ?? [])].reduce(
          (bytes, record) => bytes + base64DecodedBytes(record),
          0,
        ) > LOCAL_AGENT_LIMITS.documentBytes
      );
    case 'document-update':
    case 'document-agent-update':
      return (
        base64DecodedBytes(payload.update) > LOCAL_AGENT_LIMITS.updateBytes
      );
    case 'document-sync':
      return (
        base64DecodedBytes(payload.stateVector) >
        LOCAL_AGENT_LIMITS.stateVectorBytes
      );
    default:
      return false;
  }
}

/** Kinds whose frame may exceed the execution envelope, up to `LOCAL_AGENT_LIMITS.frameBytes`. */
const LARGE_FRAME_KINDS: ReadonlySet<string> = new Set([
  'document-open',
  'document-update',
  'document-agent-update',
  'agent-rpc',
  'editor-request',
  'editor-response',
]);

/** The largest line a helper envelope of this kind may take. */
export function localAiHelperFrameBytes(kind: string): number {
  return LARGE_FRAME_KINDS.has(kind)
    ? LOCAL_AGENT_LIMITS.frameBytes
    : LOCAL_AI_LIMITS.envelopeBytes;
}

const finiteNumber = z.number().finite();
const RectSchema = z
  .object({
    x: finiteNumber,
    y: finiteNumber,
    width: finiteNumber,
    height: finiteNumber,
  })
  .strict();
const RotatedRectSchema = RectSchema.extend({
  rotation: finiteNumber,
}).strict();
const EditorTextSchema = z.string().max(2000);
const EditorIdSchema = z.string().min(1).max(512);
const FontSlotSchema = z
  .object({
    family: z.string().max(512),
    weight: finiteNumber,
    italic: z.boolean(),
  })
  .strict();

export const CrystalLocalBoxWireSchema = z
  .object({
    x: finiteNumber,
    y: finiteNumber,
    width: finiteNumber,
    height: finiteNumber,
    rotation: finiteNumber,
    skew: finiteNumber,
    flipHorizontal: z.boolean(),
  })
  .strict();
export type CrystalLocalBoxWire = z.infer<typeof CrystalLocalBoxWireSchema>;

/**
 * How long the helper waits for the editor's answer to one `editor-request`. The editor holds
 * itself to the same budget, so work the helper has given up on stops instead of holding the
 * editor's shared renderer.
 */
export const LOCAL_AGENT_EDITOR_TIMEOUTS = {
  accessMs: 30_000,
  snapshotMs: 30_000,
  hostedImageMs: 60_000,
  hostedDocumentMs: 60_000,
  writeReceiptMs: 15_000,
  geometryMs: 20_000,
  renderMs: 60_000,
  captureMs: 120_000,
  browserMs: 35_000,
  projectPreviewMs: 35_000,
  imageSearchMs: 20_000,
  compileProgramsMs: 15_000,
} as const;

/** Program definitions one `compile-programs` request carries, and failures its answer may list. */
export const LOCAL_AGENT_COMPILE_PROGRAMS_LIMITS = {
  /** As many as one `edit` may change; the server pins this to its own per-edit bound. */
  programs: 32,
  messageChars: MAX_PROGRAM_COMPILE_MESSAGE_CHARS,
} as const;

const CompileProgramDefinitionSchema = z.custom<ProgramDefinition>(
  (value) => validateProgramDefinition(value).ok,
  { message: 'not a valid program definition' },
);

/** The most programs one `render` answer reports as not drawn. */
export const LOCAL_AGENT_RENDER_RESULT_LIMITS = {
  programsNotDrawn: 256,
} as const;

/** Decoded request-owned image resources, independent of the open document. */
export const LOCAL_AGENT_RENDER_IMAGE_LIMITS = {
  count: 128,
  entryBytes: 6 * 1024 * 1024,
  totalBytes: 16 * 1024 * 1024,
} as const;
const RenderImagesSchema = z
  .array(
    z
      .object({
        key: z.string().min(1).max(512),
        base64: base64(LOCAL_AGENT_RENDER_IMAGE_LIMITS.entryBytes),
      })
      .strict(),
  )
  .max(LOCAL_AGENT_RENDER_IMAGE_LIMITS.count)
  .superRefine((images, ctx) => {
    let bytes = 0;
    const keys = new Set<string>();
    for (const [index, image] of images.entries()) {
      const size = base64DecodedBytes(image.base64);
      bytes += size;
      if (size > LOCAL_AGENT_RENDER_IMAGE_LIMITS.entryBytes)
        ctx.addIssue({
          code: 'custom',
          path: [index, 'base64'],
          message: 'image resource is too large',
        });
      if (keys.has(image.key))
        ctx.addIssue({
          code: 'custom',
          path: [index, 'key'],
          message: 'duplicate image resource',
        });
      keys.add(image.key);
    }
    if (bytes > LOCAL_AGENT_RENDER_IMAGE_LIMITS.totalBytes)
      ctx.addIssue({
        code: 'custom',
        message: 'image resource total is too large',
      });
  });

/**
 * `WorkspaceDoc.getRevision()` of the helper's replica when it printed `crystal` from its
 * current state. An editor document at the same revision holds that design exactly, so it
 * may answer from its open canvas without reading `crystal`. Absent from helpers before it.
 */
const DocumentStateRevisionSchema = z.string().min(1).max(128);

/** What the helper asks of the editor on the `document-subscribe` stream. */
export const LocalAgentEditorRequestSchema = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('hosted-snapshot'),
      documentId: LocalAiIdSchema,
      libraryId: LocalAiIdSchema.optional(),
      knownRevision: z.string().max(128).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('hosted-document'),
      documentId: LocalAiIdSchema,
      libraryId: LocalAiIdSchema.optional(),
      request: HostedDocumentRequestSchema,
    })
    .strict(),
  z
    .object({
      op: z.literal('hosted-access'),
      documentId: LocalAiIdSchema,
      libraryId: LocalAiIdSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('hosted-image'),
      documentId: LocalAiIdSchema,
      libraryId: LocalAiIdSchema.optional(),
      hash: z.string().min(1).max(512),
    })
    .strict(),
  z
    .object({
      op: z.literal('image-search'),
      documentId: LocalAiIdSchema,
      libraryId: LocalAiIdSchema.optional(),
      query: z.string().trim().min(1).max(120),
    })
    .strict(),
  z
    .object({
      op: z.literal('browser'),
      documentId: LocalAiIdSchema,
      libraryId: LocalAiIdSchema.optional(),
      input: BrowserCallSchema.shape.input,
      operationId: BrowserCallSchema.shape.operationId,
    })
    .strict(),
  z
    .object({
      op: z.literal('project-preview'),
      documentId: LocalAiIdSchema,
      libraryId: LocalAiIdSchema.optional(),
      project: z.custom<CodeProject>(
        (value) => CodeProjectSchema.safeParse(value).success,
      ),
    })
    .strict(),
  z
    .object({
      op: z.literal('capture-page'),
      documentId: LocalAiIdSchema,
      libraryId: LocalAiIdSchema.optional(),
      url: z.string().min(1).max(8192),
    })
    .strict(),
  z
    .object({
      op: z.literal('compile-programs'),
      documentId: LocalAiIdSchema,
      libraryId: LocalAiIdSchema.optional(),
      /** Each a `ProgramDefinition`, checked by `validateProgramDefinition`; ids unique. */
      programs: z
        .array(CompileProgramDefinitionSchema)
        .min(1)
        .max(LOCAL_AGENT_COMPILE_PROGRAMS_LIMITS.programs)
        .superRefine((programs, context) => {
          const ids = programs.map((program) => program.id);
          if (new Set(ids).size !== ids.length)
            context.addIssue({
              code: 'custom',
              message: 'program ids must be unique',
            });
        }),
    })
    .strict(),
  z
    .object({
      op: z.literal('geometry'),
      documentId: LocalAiIdSchema,
      libraryId: LocalAiIdSchema.optional(),
      crystal: z.string().max(LOCAL_AGENT_LIMITS.documentBytes),
      rootIds: z.array(EditorIdSchema).max(2000),
      revision: DocumentStateRevisionSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('render'),
      images: RenderImagesSchema.optional(),
      documentId: LocalAiIdSchema,
      libraryId: LocalAiIdSchema.optional(),
      crystal: z.string().max(LOCAL_AGENT_LIMITS.documentBytes),
      pageId: EditorIdSchema.optional(),
      rootIds: z.array(EditorIdSchema).max(2000),
      revision: DocumentStateRevisionSchema.optional(),
      maxEdgePx: z.number().int().min(64).max(4096),
      maxScale: finiteNumber.gt(0).max(4),
      background: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .nullable(),
    })
    .strict(),
]);
export type LocalAgentEditorRequest = z.infer<
  typeof LocalAgentEditorRequestSchema
>;

export const LocalAgentGeometryResultSchema = z
  .object({
    op: z.literal('geometry'),
    boxes: z
      .array(z.tuple([EditorIdSchema, CrystalLocalBoxWireSchema]))
      .max(100_000),
    textExtents: z
      .array(
        z.tuple([
          EditorIdSchema,
          z.object({ width: finiteNumber, height: finiteNumber }).strict(),
        ]),
      )
      .max(100_000),
    substitutedFontIds: z.array(z.string().max(512)).max(10_000),
    diagnostics: z.array(EditorTextSchema).max(1000),
  })
  .strict();
export type LocalAgentGeometryResult = z.infer<
  typeof LocalAgentGeometryResultSchema
>;

export const LocalAgentRenderResultSchema = z.discriminatedUnion('ok', [
  z
    .object({
      op: z.literal('render'),
      ok: z.literal(true),
      pngBase64: base64(LOCAL_AGENT_LIMITS.editorResponseBytes),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      scale: finiteNumber.positive(),
      bounds: RectSchema,
      roots: z
        .array(
          z
            .object({
              id: EditorIdSchema,
              bounds: RectSchema,
              pixels: RectSchema,
            })
            .strict(),
        )
        .max(2000),
      unpaintedRoots: z.array(EditorIdSchema).max(2000),
      geometry: z
        .array(z.tuple([EditorIdSchema, RotatedRectSchema]))
        .max(100_000),
      geometryChangedIds: z.array(EditorIdSchema).max(100_000),
      fontSubstitutions: z
        .array(
          z
            .object({
              requested: FontSlotSchema,
              used: FontSlotSchema,
              reason: z.enum([
                'unknown-family',
                'weight-unavailable',
                'italic-unavailable',
                'fetch-failed',
              ]),
            })
            .strict(),
        )
        .max(10_000),
      missingImages: z.array(z.string().max(512)).max(10_000),
      /**
       * Programs the look drew nothing for (the renderer refused them, they have no definition, or
       * the look carried too many) and why. Absent when none.
       */
      programsNotDrawn: z
        .array(
          z
            .object({
              programId: z.string().min(1).max(512),
              reason: z.string().max(500),
            })
            .strict(),
        )
        .max(LOCAL_AGENT_RENDER_RESULT_LIMITS.programsNotDrawn)
        .optional(),
      diagnostics: z.array(EditorTextSchema).max(1000),
    })
    .strict(),
  z
    .object({
      op: z.literal('render'),
      ok: z.literal(false),
      reason: z.enum([
        'empty-scope',
        'nothing-painted',
        'too-large',
        'renderer-unavailable',
        'render-failed',
        'timeout',
        'busy',
      ]),
      detail: EditorTextSchema,
    })
    .strict(),
]);
export type LocalAgentRenderResult = z.infer<
  typeof LocalAgentRenderResultSchema
>;

/** Bounds match durable reference captures; byte counts are decoded, never base64 length. */
export const LOCAL_AGENT_CAPTURE_LIMITS = {
  crystalChars: 8 * 1024 * 1024,
  screenshotBytes: 16 * 1024 * 1024,
  totalBytes: 24 * 1024 * 1024,
  warnings: 10,
  warningChars: 512,
} as const;

export const LocalAgentCaptureImageSchema = z
  .object({
    mediaType: z.enum(['image/png', 'image/jpeg']),
    base64: base64(LOCAL_AGENT_CAPTURE_LIMITS.screenshotBytes).refine(
      (value) =>
        value.length > 0 &&
        base64DecodedBytes(value) <= LOCAL_AGENT_CAPTURE_LIMITS.screenshotBytes,
      'Capture screenshot is empty or exceeds byte limit',
    ),
  })
  .strict();
export const LocalAgentCaptureResultSchema = z
  .object({
    op: z.literal('capture-page'),
    crystal: z.string().max(LOCAL_AGENT_CAPTURE_LIMITS.crystalChars),
    screenshot: LocalAgentCaptureImageSchema.nullable(),
    warnings: z
      .array(z.string().max(LOCAL_AGENT_CAPTURE_LIMITS.warningChars))
      .max(LOCAL_AGENT_CAPTURE_LIMITS.warnings),
  })
  .strict()
  .refine(
    (result) =>
      new TextEncoder().encode(
        JSON.stringify({
          ...result,
          screenshot: result.screenshot
            ? { ...result.screenshot, base64: '' }
            : null,
        }),
      ).byteLength +
        (result.screenshot
          ? base64DecodedBytes(result.screenshot.base64)
          : 0) <=
      LOCAL_AGENT_CAPTURE_LIMITS.totalBytes,
    'Capture response exceeds decoded byte limit',
  );
export type LocalAgentCaptureResult = z.infer<
  typeof LocalAgentCaptureResultSchema
>;

export const LocalAgentBrowserResultSchema = z
  .object({
    op: z.literal('browser'),
    execution: BrowserExecutionWireSchema,
  })
  .strict();
export const LocalAgentProjectPreviewResultSchema = z
  .object({
    op: z.literal('project-preview'),
    opened: z.literal(true),
  })
  .strict();

export const LocalAgentImageSearchResultSchema = z
  .object({
    op: z.literal('image-search'),
    images: z.array(StockImageWireSchema).max(80),
  })
  .strict();
export type LocalAgentImageSearchResult = z.infer<
  typeof LocalAgentImageSearchResultSchema
>;

/** One entry per definition the editor's render-core refused; an empty list means all compiled. */
export const LocalAgentCompileProgramsResultSchema = z
  .object({
    op: z.literal('compile-programs'),
    failures: z
      .array(
        z
          .object({
            programId: EditorIdSchema,
            message: z
              .string()
              .min(1)
              .max(LOCAL_AGENT_COMPILE_PROGRAMS_LIMITS.messageChars),
          })
          .strict(),
      )
      .max(LOCAL_AGENT_COMPILE_PROGRAMS_LIMITS.programs),
  })
  .strict();
export type LocalAgentCompileProgramsResult = z.infer<
  typeof LocalAgentCompileProgramsResultSchema
>;

export const LocalAgentEditorResultSchema = z.union([
  z
    .object({
      op: z.literal('hosted-snapshot'),
      revision: z.string().max(128),
      head: HostedAgentDocumentHeadSchema.nullable(),
      document: HostedAgentDocumentProjectionSchema.nullable(),
    })
    .strict(),
  z
    .object({
      op: z.literal('hosted-document'),
      result: HostedAgentDocumentResultSchema,
    })
    .strict(),
  z
    .object({
      op: z.literal('hosted-access'),
      role: z.enum(['viewer', 'editor']).nullable(),
    })
    .strict(),
  z
    .object({
      op: z.literal('hosted-image'),
      bytesBase64: base64(LOCAL_AGENT_LIMITS.editorResponseBytes).nullable(),
    })
    .strict(),
  LocalAgentImageSearchResultSchema,
  LocalAgentBrowserResultSchema,
  LocalAgentProjectPreviewResultSchema,
  LocalAgentGeometryResultSchema,
  LocalAgentRenderResultSchema,
  LocalAgentCaptureResultSchema,
  LocalAgentCompileProgramsResultSchema,
]);
export type LocalAgentEditorResult = z.infer<
  typeof LocalAgentEditorResultSchema
>;

export const LocalAgentEditorErrorSchema = z
  .object({
    code: z.enum([
      'unavailable',
      'busy',
      'failed',
      'too-large',
      'timeout',
      'capture-refused',
      'capture-busy',
      'capture-failed',
      'capture-timeout',
      'image-search-unavailable',
      'image-search-rate-limited',
      'image-search-failed',
      'document-conflict',
      'document-access-denied',
      'document-write-rejected',
    ]),
    detail: EditorTextSchema,
  })
  .strict();
export type LocalAgentEditorError = z.infer<typeof LocalAgentEditorErrorSchema>;

/** Local webview/Rust/helper IPC only. Never mount this schema on a server route. */
const ProviderControlEnvelopeSchema = z
  .object({
    version: z.literal(1),
    requestId: LocalAiIdSchema,
    sequence: z.number().int().nonnegative().safe(),
    payload: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('local-file'),
          request: LocalFileRequestSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('local-file-result'),
          file: AgentLocalFileSchema.nullable(),
        })
        .strict(),
      BrowserCallSchema.extend({
        kind: z.literal('browser-request'),
        requestToken: LocalAiIdSchema,
        fence: LocalAiAssignmentFenceSchema,
      }),
      z
        .object({
          kind: z.literal('browser-response'),
          requestToken: LocalAiIdSchema,
          result: BrowserExecutionWireSchema.nullable(),
          error: z.string().max(2000).nullable(),
        })
        .strict(),
      z
        .object({
          kind: z.literal('code-project'),
          workspaceId: z.string().min(1).max(512),
          operationId: LocalAiIdSchema,
          input: z.custom<CodeProjectLocalInput>(
            (value) => CodeProjectLocalInputSchema.safeParse(value).success,
          ),
        })
        .strict(),
      z
        .object({
          kind: z.literal('code-project-result'),
          result: CodeProjectWireResultSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('code-project-error'),
          message: z.string().max(2000),
        })
        .strict(),
      LocalProjectRequestSchema.extend({
        kind: z.literal('local-project-create'),
      }),
      z
        .object({
          kind: z.literal('local-project-created'),
          project: LocalProjectSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('local-project-error'),
          code: LocalProjectErrorCodeSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('provider-connect'),
          provider: ManagedProviderSchema,
          request: ProviderConnectionRequestSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('provider-connection'),
          result: ProviderConnectionResultSchema,
        })
        .strict(),
      // Internal native/helper binding; paths come only from the native verifier.
      z.object({ kind: z.literal('provider-auth-startup') }).strict(),
      z
        .object({
          kind: z.literal('provider-binaries'),
          codex: LocalFilePathSchema.optional(),
          claude: LocalFilePathSchema.optional(),
        })
        .strict(),
      // The local agent catalog: asked of the helper, answered with the list.
      z.object({ kind: z.literal('agent-catalog') }).strict(),
      z
        .object({
          kind: z.literal('agent-catalog-result'),
          catalog: AgentCatalogSchema,
        })
        .strict(),
      // ACP agent install: the helper decides what to run, native installs and binds it.
      z
        .object({
          kind: z.literal('agent-install-plan'),
          agentId: AcpAgentIdSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('agent-install-plan-result'),
          plan: AgentInstallPlanSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('agent-binaries'),
          agents: AgentBindingsSchema,
        })
        .strict(),
      // An ACP agent's sign-in, checked again or repeated: device data, answered before a principal.
      z
        .object({
          kind: z.literal('agent-connect'),
          agentId: AcpAgentIdSchema,
          request: AgentConnectionRequestSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('agent-connection'),
          result: AgentConnectionResultSchema,
        })
        .strict(),
      z.object({ kind: z.literal('user-mcp-servers') }).strict(),
      z.strictObject({
        kind: z.literal('user-mcp-server-status'),
        refresh: z.boolean(),
        refreshId: UserMcpServerIdSchema.optional(),
        providerDetails: z.literal(true).optional(),
      }),
      z.strictObject({
        kind: z.literal('user-mcp-server-status-result'),
        list: UserMcpServerStatusListSchema,
      }),
      z.strictObject({
        kind: z.literal('user-mcp-preferences'),
        change: UserMcpPreferenceChangeSchema.optional(),
      }),
      z.strictObject({
        kind: z.literal('user-mcp-preferences-result'),
        preferences: UserMcpPreferencesSchema,
      }),
      z
        .object({
          kind: z.literal('user-mcp-servers-result'),
          list: UserMcpServerListSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('user-mcp-connect'),
          serverId: UserMcpServerIdSchema,
          request: UserMcpConnectionRequestSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('user-mcp-connection'),
          result: UserMcpConnectionResultSchema,
        })
        .strict(),
      // The on-device design agent: its oRPC contract, served by the helper and streamed back.
      z
        .object({
          kind: z.literal('agent-rpc'),
          libraryId: LocalAiIdSchema.optional(),
          method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
          // Appended to the helper's `/rpc` prefix; may carry a query (oRPC GET input).
          path: z
            .string()
            .max(8192)
            .regex(/^\/[^\s#]*$/),
          headers: AgentRpcHeadersSchema,
          // Encoded bound is the frame cap; the decoded limit answers TOO_LARGE.
          body: base64(LOCAL_AGENT_LIMITS.frameBytes),
        })
        .strict(),
      z
        .object({
          kind: z.literal('agent-rpc-head'),
          status: z.number().int().min(100).max(599),
          headers: AgentRpcHeadersSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('agent-rpc-chunk'),
          data: base64(LOCAL_AGENT_LIMITS.chunkBytes).refine(
            (value) =>
              base64DecodedBytes(value) <= LOCAL_AGENT_LIMITS.chunkBytes,
            'Agent RPC chunk exceeds byte limit',
          ),
        })
        .strict(),
      z.object({ kind: z.literal('agent-rpc-end') }).strict(),
      z
        .object({
          kind: z.literal('agent-rpc-cancel'),
          requestId: LocalAiIdSchema,
        })
        .strict(),
      // The editor's Yjs replica of an open document, mirrored in the helper.
      z
        .object({
          kind: z.literal('document-open'),
          documentId: LocalAiIdSchema,
          libraryId: LocalAiIdSchema.optional(),
          snapshot: base64(LOCAL_AGENT_LIMITS.frameBytes),
          /** What follows the snapshot, in order. The replica is built from all of it at once. */
          updates: z
            .array(base64(LOCAL_AGENT_LIMITS.frameBytes).min(1))
            .min(1)
            .optional(),
          hosted: z.literal(true).optional(),
          unused: UnusedCopySchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('document-update'),
          documentId: LocalAiIdSchema,
          libraryId: LocalAiIdSchema.optional(),
          // Encoded bound is the frame cap; the decoded limit answers TOO_LARGE.
          update: base64(LOCAL_AGENT_LIMITS.frameBytes).refine(
            (value) => value.length > 0,
            'Update is empty',
          ),
          part: UpdatePartSchema.optional(),
        })
        .strict(),
      // Two-way catch-up of a replica that may have missed writes: the editor sends its state
      // vector; the helper streams what the editor lacks as agent updates and answers its own.
      z
        .object({
          kind: z.literal('document-sync'),
          documentId: LocalAiIdSchema,
          libraryId: LocalAiIdSchema.optional(),
          stateVector: base64(LOCAL_AGENT_LIMITS.stateVectorBytes).refine(
            (value) => value.length > 0,
            'State vector is empty',
          ),
          unused: UnusedCopySchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('document-sync-result'),
          legacyHistoryRetained: z.literal(true).optional(),
          stateVector: base64(LOCAL_AGENT_LIMITS.stateVectorBytes),
        })
        .strict(),
      z
        .object({
          kind: z.literal('document-close'),
          documentId: LocalAiIdSchema,
          libraryId: LocalAiIdSchema.optional(),
          preserveTurns: z.literal(true).optional(),
        })
        .strict(),
      // Long-lived: agent writes stream back until the helper retires or a new subscriber replaces it.
      z.object({ kind: z.literal('document-subscribe') }).strict(),
      z
        .object({
          kind: z.literal('document-agent-update'),
          documentId: LocalAiIdSchema,
          libraryId: LocalAiIdSchema.optional(),
          update: base64(LOCAL_AGENT_LIMITS.frameBytes),
          part: UpdatePartSchema.optional(),
          commit: LocalAgentDocumentCommitSchema.optional(),
        })
        .strict(),
      z.object({ kind: z.literal('document-subscription-end') }).strict(),
      // helper -> editor, pushed on the document-subscribe stream; the editor answers editor-response.
      z
        .object({
          kind: z.literal('editor-request-cancel'),
          libraryId: LocalAiIdSchema.optional(),
          requestToken: LocalAiIdSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('editor-request'),
          /** Diagnostic metadata; helper admission/deadline remains authoritative. */
          timeoutMs: z.number().int().min(0).max(2_147_483_647).optional(),
          libraryId: LocalAiIdSchema.optional(),
          // Helper-assigned raw turn identity; models never supply admission ownership.
          ownerId: LocalAiIdSchema.optional(),
          requestToken: LocalAiIdSchema,
          request: LocalAgentEditorRequestSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('editor-response'),
          libraryId: LocalAiIdSchema.optional(),
          requestToken: LocalAiIdSchema,
          result: LocalAgentEditorResultSchema.nullable(),
          error: LocalAgentEditorErrorSchema.nullable(),
        })
        .strict(),
      // An agent write for this document was lost (never sent); the editor answers document-sync.
      z
        .object({
          kind: z.literal('document-resync-required'),
          documentId: LocalAiIdSchema,
          libraryId: LocalAiIdSchema.optional(),
        })
        .strict(),
    ]),
  })
  .strict()
  .refine(
    (value) =>
      value.payload.kind !== 'provider-binaries' ||
      value.payload.codex !== undefined ||
      value.payload.claude !== undefined,
    'At least one verified provider binding is required',
  )
  .refine(
    ({ payload }) =>
      payload.kind !== 'document-open' ||
      (payload.hosted ? payload.snapshot === '' : payload.snapshot.length > 0),
    'Local documents need a snapshot and Hosted documents use the live authority.',
  )
  .refine(
    (value) =>
      value.payload.kind !== 'editor-response' ||
      (value.payload.result === null) !== (value.payload.error === null),
    'Exactly one of result and error is required',
  )
  .refine(
    (value) =>
      new TextEncoder().encode(JSON.stringify(value)).byteLength <=
      localAiHelperFrameBytes(value.payload.kind),
    'Local AI envelope exceeds byte limit',
  );

export const LocalAiHelperEnvelopeSchema = z.union([
  LocalAiEnvelopeSchema,
  ProviderControlEnvelopeSchema,
]);
export type LocalAiHelperEnvelope = z.infer<typeof LocalAiHelperEnvelopeSchema>;

/** Payload-free observations scoped to one editor request; never change its lifetime. */
export type LocalAgentEditorWorkStage =
  | 'geometry'
  | 'parse'
  | 'build'
  | 'fonts'
  | 'images'
  | 'snapshot'
  | 'live-capture'
  | 'resources'
  | 'export'
  | 'png'
  | 'disposal'
  | 'preflight'
  | 'session'
  | 'apply'
  | 'settle';
export type LocalAgentEditorWorkObservation = {
  stage: LocalAgentEditorWorkStage;
  state: 'started' | 'progress' | 'completed' | 'failed' | 'cancelled';
  elapsedMs: number;
  execution?: 'sync' | 'async';
  itemCount?: number;
  itemIndex?: number;
  byteCount?: number;
  pixelCount?: number;
  slowestItemMs?: number;
  budgetMs?: number;
  remainingMs?: number;
  invocationMs?: number;
  awaitedMs?: number;
};
export type LocalAgentEditorWorkObserver = (
  event: LocalAgentEditorWorkObservation,
) => void;
