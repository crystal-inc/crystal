import { createCacheScope, devTrace } from '@repo/shared';
import { fontTupleKey, type UsedFontUsage } from '@repo/engine/nodes';
import type {
  LocalEditorFontFace,
  SceneFonts,
} from '@repo/product/isolated-geometry';
import { CANDIDATE_RENDER_LIMITS } from '@repo/renderer/render-core/candidateRenderLimits';
import { createTextLayoutMetricsChannel } from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import {
  createNativeTextMeasurementCore,
  getCompiledMeasurementModule,
  instantiateMeasurementModule,
  type NativeTextMeasurementCore,
} from './textMeasurementCore';

type FontOptions = Parameters<NativeTextMeasurementCore['registerFont']>[3];
interface Installation {
  readonly familyId: number;
  readonly faceId: number;
  readonly bytes: Uint8Array;
  readonly options: FontOptions;
}

export interface NativeGeometryFontCursor {
  readonly source: number;
  readonly revision: number;
  readonly sceneHashes: readonly string[];
}

interface SceneFontDescriptor extends Omit<
  LocalEditorFontFace,
  'bytes' | 'resourceBytes'
> {
  readonly bytes?: Uint8Array;
}

export interface NativeGeometryFontPacket {
  readonly cursor: NativeGeometryFontCursor;
  readonly fromRevision: number;
  readonly module?: WebAssembly.Module;
  readonly installations: readonly Installation[];
  readonly fontIds: ReadonlyMap<string, number>;
  readonly faces: readonly SceneFontDescriptor[];
  readonly missing: SceneFonts['missing'];
}

/** One output's complete, ordered replay. Its identity starts a fresh worker core. */
interface FontLog {
  readonly id: number;
  readonly entries: Installation[];
  readonly buffers: Set<ArrayBufferLike>;
  bytes: number;
}

interface BoundOutput {
  readLog(): FontLog | null;
  readFontIds(): ReadonlyMap<string, number>;
  whenReady(): Promise<void>;
}

let nextLog = 1;
// A provider belongs to one canvas binding. Teardown releases its replay
// immediately, even if an in-flight request still holds a reference to the provider.
const outputFor = new WeakMap<TextLayoutMetricsProvider, BoundOutput>();

/** Admit one registration within a candidate render's resource budget. */
function append(log: FontLog, entry: Installation): boolean {
  // The same adjacent push is idempotent, including its effects on fallback
  // and emoji selection. An intervening push can change either selection.
  const last = log.entries.at(-1);
  if (
    last &&
    last.familyId === entry.familyId &&
    last.faceId === entry.faceId &&
    last.bytes.buffer === entry.bytes.buffer &&
    last.bytes.byteOffset === entry.bytes.byteOffset &&
    last.bytes.byteLength === entry.bytes.byteLength &&
    last.options.weight === entry.options.weight &&
    last.options.italic === entry.options.italic &&
    !!last.options.isFallback === !!entry.options.isFallback &&
    !!last.options.isEmoji === !!entry.options.isEmoji
  )
    return true;
  const added = log.buffers.has(entry.bytes.buffer)
    ? 0
    : entry.bytes.buffer.byteLength;
  if (
    log.entries.length >= CANDIDATE_RENDER_LIMITS.maxResources ||
    log.bytes + added > CANDIDATE_RENDER_LIMITS.maxInputResourceBytes
  )
    return false;
  log.entries.push(entry);
  log.buffers.add(entry.bytes.buffer);
  log.bytes += added;
  return true;
}

/**
 * Record the registrations received by this output in their original order.
 * The native store keeps faces after JS registry eviction, and changing the
 * fallback or emoji flag on an existing face has ordered effects across faces.
 * Replaying only the current registry, or only the last push per face, is lossy.
 *
 * The output owns the log and holds the immutable registration buffers by reference.
 * On exceeding either replay budget, release the history: selected registry faces
 * cannot recover evicted native faces or the order in which fallback roles changed.
 * The canonical provider can still measure text; textless geometry needs no replay.
 */
export function createNativeGeometryFontSource(
  core: NativeTextMeasurementCore,
) {
  const scope = createCacheScope();
  const log = scope.slot<FontLog | null>(null);
  log.current = { id: nextLog++, entries: [], buffers: new Set(), bytes: 0 };
  return {
    install(
      familyId: number,
      faceId: number,
      bytes: Uint8Array,
      options: FontOptions,
    ) {
      const current = log.current;
      if (
        current &&
        !append(current, { familyId, faceId, bytes, options: { ...options } })
      ) {
        const { length: registrations } = current.entries;
        const retainedBytes = current.bytes;
        scope.clear();
        devTrace('design-agent.geometry-font-replay-exhausted', () => ({
          registrations,
          retainedBytes,
        }));
      }
      core.registerFont(familyId, faceId, bytes, options);
    },
    bind(
      provider: TextLayoutMetricsProvider,
      readFontIds: BoundOutput['readFontIds'],
    ) {
      outputFor.set(provider, {
        readLog: () => log.current,
        readFontIds,
        whenReady: core.whenReady,
      });
    },
    dispose() {
      scope.dispose();
    },
  };
}

/** Capture fonts after the UI has settled the requested glyphs and subsets. */
export async function captureNativeGeometryFonts(
  provider: TextLayoutMetricsProvider | null,
  usages: readonly UsedFontUsage[],
  fonts: SceneFonts,
  previous?: NativeGeometryFontCursor | null,
): Promise<NativeGeometryFontPacket | null> {
  const output = provider && outputFor.get(provider);
  if (!output || fonts.faces.length > CANDIDATE_RENDER_LIMITS.maxResources)
    return null;
  await output.whenReady();
  let log = output.readLog();
  if (!log) return null;
  let module: WebAssembly.Module | undefined;
  if (previous?.source !== log.id) {
    module = await getCompiledMeasurementModule();
    // Registrations may have exhausted the log, or the output may have closed.
    log = output.readLog();
    if (!log) return null;
  }
  const sameSource = previous?.source === log.id;
  const fromRevision = sameSource ? previous.revision : 0;
  if (fromRevision > log.entries.length) return null;
  const held = new Set(sameSource ? previous.sceneHashes : []);
  const current = new Set<string>();
  const faces: SceneFontDescriptor[] = [];
  let bytes = 0;
  for (const face of fonts.faces) {
    if (!current.has(face.hash)) bytes += face.bytes.byteLength;
    if (bytes > CANDIDATE_RENDER_LIMITS.maxInputResourceBytes) return null;
    faces.push({
      family: face.family,
      weight: face.weight,
      italic: face.italic,
      hash: face.hash,
      subsetTag: face.subsetTag,
      isFallback: face.isFallback,
      ...(held.has(face.hash) || current.has(face.hash)
        ? {}
        : { bytes: face.bytes }),
    });
    current.add(face.hash);
  }
  const fontIds = new Map<string, number>();
  // Also include installed tuples outside the explicit scan (e.g. inherited
  // empty-paragraph marks). Any other tuple cannot name a registered face.
  const installedIds = new Set(log.entries.map((entry) => entry.familyId));
  for (const [key, fontId] of output.readFontIds()) {
    if (installedIds.has(fontId)) fontIds.set(key, fontId);
  }
  for (const { family, weight, italic } of usages) {
    fontIds.set(
      fontTupleKey(family, weight, italic),
      provider.internFont(family, weight, italic),
    );
  }
  return {
    cursor: {
      source: log.id,
      revision: log.entries.length,
      sceneHashes: [...current],
    },
    fromRevision,
    module,
    installations: log.entries.slice(fromRevision),
    fontIds,
    faces,
    missing: fonts.missing,
  };
}

/** One worker's surfaceless SkParagraph heap and selected geometry font bytes. */
export function createWorkerGeometryFonts() {
  let core: NativeTextMeasurementCore | null = null;
  let applied: NativeGeometryFontCursor | null = null;
  // One acknowledged selection per worker source, bounded by the same face and
  // byte budgets as a packet. A subsequent packet can omit these exact bodies.
  // The provider lives as long as the fonts it measures with: its measurement
  // cache stays valid until a registration or a font id changes.
  const scope = createCacheScope();
  const selected = scope.slot<ReadonlyMap<string, Uint8Array>>(new Map());
  const measuring = scope.slot<{
    provider: TextLayoutMetricsProvider;
    fontIds: ReadonlyMap<string, number>;
  } | null>(null);
  const releaseCore = () => {
    core?.teardown();
    core = null;
    applied = null;
  };
  const sameIds = (
    a: ReadonlyMap<string, number>,
    b: ReadonlyMap<string, number>,
  ) => a.size === b.size && [...a].every(([key, id]) => b.get(key) === id);
  return {
    /** The font state this worker holds, as of its last successful `prepare`. */
    cursor: () => applied,
    async prepare(packet: NativeGeometryFontPacket) {
      if (scope.disposed) throw new Error('Native font replay was disposed.');
      if (packet.cursor.source !== applied?.source) {
        if (packet.fromRevision !== 0)
          throw new Error('Native font replay is missing a registration.');
        releaseCore();
        scope.clear();
        const compiled = packet.module;
        if (!compiled)
          throw new Error('Missing native measurement module for this output.');
        core = createNativeTextMeasurementCore(() =>
          instantiateMeasurementModule(compiled),
        );
      } else if (applied.revision !== packet.fromRevision) {
        throw new Error('Native font replay is missing a registration.');
      }
      const currentCore = core!;
      const generation = scope.capture();
      await currentCore.whenReady();
      if (!scope.isCurrent(generation) || currentCore !== core)
        throw new Error('Native font replay was disposed.');
      for (const entry of packet.installations) {
        currentCore.registerFont(
          entry.familyId,
          entry.faceId,
          entry.bytes,
          entry.options,
        );
      }
      const next = new Map<string, Uint8Array>();
      const faces = packet.faces.map(({ bytes: supplied, ...desc }) => {
        const bytes =
          supplied ?? next.get(desc.hash) ?? selected.current.get(desc.hash);
        if (!bytes)
          throw new Error('Missing selected font bytes for native geometry.');
        next.set(desc.hash, bytes);
        return { ...desc, bytes };
      });
      selected.current = next;
      applied = packet.cursor;
      let current = measuring.current;
      if (
        !current ||
        packet.installations.length ||
        !sameIds(current.fontIds, packet.fontIds)
      ) {
        const fontIds = new Map(packet.fontIds);
        current = measuring.current = {
          fontIds,
          provider: createTextLayoutMetricsChannel(
            currentCore.textLayoutMetrics,
            (family, weight, italic) =>
              fontIds.get(fontTupleKey(family, weight, italic)) ?? 0,
          ),
        };
      }
      return {
        provider: current.provider,
        fonts: { faces, missing: packet.missing },
      };
    },
    dispose() {
      releaseCore();
      scope.dispose();
    },
  };
}
