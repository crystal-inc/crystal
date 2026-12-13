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

/** Where a packet's registrations and font ids come from: a canvas output, or the scene's own faces. */
interface FontOutput extends BoundOutput {
  internFont(family: string, weight: number, italic: boolean): number;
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

interface SceneFontLog {
  readonly log: FontLog;
  /** Logical `(family, weight, italic)` ids; a canonical face registers under its family's id. */
  readonly familyIds: Map<string, number>;
  /** Unicode-subset faces, in the high half of u32 so they never equal a family id. */
  readonly subsetIds: Map<string, number>;
  /** What each physical face id holds now, so a face already replayed is not sent again. */
  readonly installed: Map<number, string>;
  nextSubsetId: number;
}

/**
 * The fonts geometry is measured with when no canvas is open (a file an agent works on in the
 * background): the scene's own resident faces, numbered as a detached render numbers them
 * (`WireFontIds`), in a replay log of their own that grows as later scenes need more faces.
 *
 * Owner: this module, one per realm. Valid until a scene's faces no longer fit the replay
 * budget beside the faces already logged; the log then starts again with only that scene's
 * faces, under a new id, so the worker rebuilds its core; likewise once it names more than
 * `MAX_SCENE_FONT_IDS` tuples. Released when the geometry worker holding its replay retires
 * (`releaseSceneGeometryFonts`): a new worker replays from the start anyway, and the log
 * would otherwise keep font buffers the registry has since evicted. Capacity: the candidate
 * render's resource budget for registrations and bytes, and that many ids.
 */
const sceneFontScope = createCacheScope();
/** Tuples a log may name, missing ones included, before it starts again. */
const MAX_SCENE_FONT_IDS = 4 * CANDIDATE_RENDER_LIMITS.maxResources;
const sceneFonts = sceneFontScope.slot<SceneFontLog | null>(null);

/** The worker that replayed the scene faces is gone: drop their log and the bytes it holds. */
export function releaseSceneGeometryFonts(): void {
  sceneFontScope.clear();
}

function freshSceneFontLog(): SceneFontLog {
  return {
    log: { id: nextLog++, entries: [], buffers: new Set(), bytes: 0 },
    familyIds: new Map(),
    subsetIds: new Map(),
    installed: new Map(),
    nextSubsetId: 0x8000_0000,
  };
}

function sceneFamilyId(
  state: SceneFontLog,
  family: string,
  weight: number,
  italic: boolean,
): number {
  const key = fontTupleKey(family, weight, italic);
  let id = state.familyIds.get(key);
  if (id === undefined)
    state.familyIds.set(key, (id = state.familyIds.size + 1));
  return id;
}

/** Log every face of the scene; `false` when the log's budget cannot hold them. */
function admitSceneFaces(state: SceneFontLog, fonts: SceneFonts): boolean {
  for (const face of fonts.faces) {
    const familyId = sceneFamilyId(
      state,
      face.family,
      face.weight,
      face.italic,
    );
    let faceId = familyId;
    if (face.subsetTag !== undefined) {
      const key = `${fontTupleKey(face.family, face.weight, face.italic)}|${face.subsetTag}`;
      const known = state.subsetIds.get(key);
      faceId = known ?? state.nextSubsetId++;
      if (known === undefined) state.subsetIds.set(key, faceId);
    }
    const held = `${face.hash}|${face.isFallback ? 1 : 0}`;
    if (state.installed.get(faceId) === held) continue;
    const options = {
      weight: face.weight,
      italic: face.italic,
      ...(face.isFallback ? { isFallback: true } : {}),
    };
    if (!append(state.log, { familyId, faceId, bytes: face.bytes, options }))
      return false;
    state.installed.set(faceId, held);
  }
  return true;
}

function sceneFontOutput(fonts: SceneFonts): FontOutput | null {
  let state = sceneFonts.current;
  if (
    !state ||
    state.familyIds.size > MAX_SCENE_FONT_IDS ||
    !admitSceneFaces(state, fonts)
  ) {
    state = freshSceneFontLog();
    if (!admitSceneFaces(state, fonts)) {
      sceneFontScope.clear();
      return null;
    }
  }
  sceneFonts.current = state;
  const current = state;
  return {
    readLog: () => (sceneFonts.current === current ? current.log : null),
    readFontIds: () => current.familyIds,
    internFont: (family, weight, italic) =>
      sceneFamilyId(current, family, weight, italic),
    whenReady: () => Promise.resolve(),
  };
}

/**
 * Capture fonts after the UI has settled the requested glyphs and subsets. With the canvas's
 * `provider`, the packet replays that canvas's registrations; with none, the scene's own faces.
 */
export async function captureNativeGeometryFonts(
  provider: TextLayoutMetricsProvider | null,
  usages: readonly UsedFontUsage[],
  fonts: SceneFonts,
  previous?: NativeGeometryFontCursor | null,
): Promise<NativeGeometryFontPacket | null> {
  if (fonts.faces.length > CANDIDATE_RENDER_LIMITS.maxResources) return null;
  const bound = provider && outputFor.get(provider);
  const output: FontOutput | null = provider
    ? bound
      ? { ...bound, internFont: provider.internFont }
      : null
    : sceneFontOutput(fonts);
  if (!output) return null;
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
      output.internFont(family, weight, italic),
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
