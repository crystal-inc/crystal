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

/**
 * An ordered replay of font registrations. Its id is the worker's source identity, so a
 * new log always starts a fresh worker core. A complete log holds every registration of its
 * output; a partial one only the registrations of faces measured scenes asked for.
 */
interface FontLog {
  readonly id: number;
  readonly complete: boolean;
  readonly entries: Installation[];
  readonly members: Set<Installation>;
  readonly buffers: Set<ArrayBufferLike>;
  bytes: number;
}

interface BoundOutput {
  /** The log a capture replays, after adding any registration `faces` need. */
  select(faces: readonly LocalEditorFontFace[]): FontLog | null;
  readFontIds(): ReadonlyMap<string, number>;
  whenReady(): Promise<void>;
}

let nextLog = 1;
// A provider belongs to one canvas binding. Teardown releases its replay
// immediately, even if an in-flight request still holds a reference to the provider.
const outputFor = new WeakMap<TextLayoutMetricsProvider, BoundOutput>();

function createLog(complete: boolean): FontLog {
  return {
    id: nextLog++,
    complete,
    entries: [],
    members: new Set(),
    buffers: new Set(),
    bytes: 0,
  };
}

/** Admit one registration within a candidate render's resource budget. */
function append(log: FontLog, entry: Installation): boolean {
  const added = log.buffers.has(entry.bytes.buffer)
    ? 0
    : entry.bytes.buffer.byteLength;
  if (
    log.entries.length >= CANDIDATE_RENDER_LIMITS.maxResources ||
    log.bytes + added > CANDIDATE_RENDER_LIMITS.maxInputResourceBytes
  )
    return false;
  log.entries.push(entry);
  log.members.add(entry);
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
 * Font bytes are the registry's immutable buffers, so the log holds references, never
 * copies. Past its budget it falls back to replaying, on demand, only the registrations of
 * faces a measured scene uses (located by buffer identity), instead of disabling replay.
 */
export function createNativeGeometryFontSource(
  core: NativeTextMeasurementCore,
) {
  let log: FontLog | null = createLog(true);
  const registered = new WeakMap<ArrayBufferLike, Map<string, Installation>>();
  const restart = () => {
    const previous = log;
    log = createLog(false);
    devTrace('design-agent.geometry-font-replay-partial', () => ({
      previousRegistrations: previous?.entries.length ?? 0,
      previousBytes: previous?.bytes ?? 0,
    }));
    return log;
  };
  const select = (faces: readonly LocalEditorFontFace[]) => {
    if (!log || log.complete) return log;
    const wanted = faces.flatMap((face) => [
      ...(registered.get(face.bytes.buffer)?.values() ?? []),
    ]);
    const missing = (target: FontLog) =>
      wanted.filter((entry) => !target.members.has(entry));
    let target = log;
    if (!missing(target).every((entry) => append(target, entry))) {
      target = restart();
      if (!missing(target).every((entry) => append(target, entry))) return null;
    }
    return target;
  };
  return {
    install(
      familyId: number,
      faceId: number,
      bytes: Uint8Array,
      options: FontOptions,
    ) {
      const entry = { familyId, faceId, bytes, options: { ...options } };
      let byFace = registered.get(bytes.buffer);
      if (!byFace) registered.set(bytes.buffer, (byFace = new Map()));
      byFace.set(`${familyId}:${faceId}`, entry);
      if (log?.complete && !append(log, entry)) restart();
      core.registerFont(familyId, faceId, bytes, options);
    },
    bind(
      provider: TextLayoutMetricsProvider,
      readFontIds: BoundOutput['readFontIds'],
    ) {
      outputFor.set(provider, {
        select,
        readFontIds,
        whenReady: core.whenReady,
      });
    },
    dispose() {
      log = null;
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
  let log = output.select(fonts.faces);
  if (!log) return null;
  let module: WebAssembly.Module | undefined;
  if (previous?.source !== log.id) {
    module = await getCompiledMeasurementModule();
    // Registrations may have arrived meanwhile. A changed log is still a new source.
    log = output.select(fonts.faces);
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
