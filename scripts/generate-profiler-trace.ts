/** Generates the v2 causal trace contract from its checked-in schema. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

type IdMap = Record<string, number>;
interface Site {
  id: number;
  key: string;
  path: string;
  symbol: string;
  subsystem: string;
  action: string;
  semanticDescription: string;
  allowedReasons: string[];
  allowedSubjects: string[];
}
interface Schema {
  schemaVersion: number;
  binaryMagic: number;
  binaryVersion: number;
  maxJsonSafeInteger: number;
  maxCauseRefs: number;
  maxSubjectSamples: number;
  maxSitePathBytes: number;
  producers: string[];
  producerIds: IdMap;
  probes: string[];
  probeIds: IdMap;
  clocks: string[];
  clockIds: IdMap;
  lossSources: string[];
  lossSourceIds: IdMap;
  recordKinds: string[];
  recordKindIds: IdMap;
  actions: string[];
  actionIds: IdMap;
  subjects: string[];
  subjectIds: IdMap;
  reasons: string[];
  reasonIds: IdMap;
  confidence: string[];
  confidenceIds: IdMap;
  priorities: string[];
  priorityIds: IdMap;
  compatibility: Record<string, IdMap>;
  sites: Site[];
  diagnosticMetrics?: Record<
    string,
    { id: number; name: string; unit: string }[]
  >;
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = join(
  root,
  'packages/render-core/schema/profiler-trace-v2.json',
);
const tsOutputPath = join(
  root,
  'packages/renderer/src/render-core/trace/generated/profilerTraceV2.ts',
);
const rustOutputPath = join(
  root,
  'packages/render-core/src/trace/generated_schema_v2.rs',
);
const header =
  '// GENERATED — edit packages/render-core/schema/profiler-trace-v2.json';

const schema: Schema = JSON.parse(readFileSync(schemaPath, 'utf8'));

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`profiler trace schema: ${message}`);
}

function validateIds(name: string, names: readonly string[], ids: IdMap): void {
  assert(
    Object.keys(ids).length === names.length,
    `${name} IDs must have one entry per vocabulary member`,
  );
  const seen = new Set<number>();
  for (const value of names) {
    const id = ids[value];
    assert(
      Number.isSafeInteger(id) && id > 0,
      `${name} ${value} needs a positive explicit numeric ID`,
    );
    assert(!seen.has(id), `${name} ID ${id} is duplicated`);
    seen.add(id);
  }
}

function validateSchema(): void {
  assert(schema.schemaVersion === 2, 'schemaVersion must be 2');
  assert(
    schema.binaryMagic === 1129468995,
    'binaryMagic must be CTRC little-endian',
  );
  assert(schema.binaryVersion === 2, 'binaryVersion must be 2');
  assert(
    schema.maxJsonSafeInteger === Number.MAX_SAFE_INTEGER,
    'maxJsonSafeInteger must match Number.MAX_SAFE_INTEGER',
  );
  assert(
    schema.maxCauseRefs === 8 &&
      schema.maxSubjectSamples === 16 &&
      schema.maxSitePathBytes === 512,
    'approved limits must not drift',
  );
  for (const [name, values, ids] of [
    ['producer', schema.producers, schema.producerIds],
    ['probe', schema.probes, schema.probeIds],
    ['clock', schema.clocks, schema.clockIds],
    ['loss source', schema.lossSources, schema.lossSourceIds],
    ['record kind', schema.recordKinds, schema.recordKindIds],
    ['action', schema.actions, schema.actionIds],
    ['subject', schema.subjects, schema.subjectIds],
    ['reason', schema.reasons, schema.reasonIds],
    ['confidence', schema.confidence, schema.confidenceIds],
    ['priority', schema.priorities, schema.priorityIds],
  ] as const)
    validateIds(name, values, ids);
  const siteIds = new Set<number>();
  const siteKeys = new Set<string>();
  for (const site of schema.sites) {
    assert(
      Number.isSafeInteger(site.id) && site.id > 0 && !siteIds.has(site.id),
      `site ${site.key} has a duplicate or invalid ID`,
    );
    assert(!siteKeys.has(site.key), `site key ${site.key} is duplicated`);
    siteIds.add(site.id);
    siteKeys.add(site.key);
    assert(site.path.length > 0, `site ${site.key} path is invalid`);
    assert(
      !/^[A-Za-z]:/.test(site.path),
      `site ${site.key} path must be repository-relative, not drive-prefixed`,
    );
    assert(
      !site.path.startsWith('\\\\') && !site.path.startsWith('//'),
      `site ${site.key} path must be repository-relative, not UNC`,
    );
    assert(
      !site.path.includes('\\'),
      `site ${site.key} path must be repository-relative and use forward slashes`,
    );
    assert(
      !site.path.startsWith('/'),
      `site ${site.key} path must be repository-relative, not absolute`,
    );
    const pathSegments = site.path.split('/');
    assert(
      pathSegments.every(
        (segment) => segment.length > 0 && segment !== '.' && segment !== '..',
      ),
      `site ${site.key} path must be a canonical repository-relative path without traversal`,
    );
    assert(
      site.path.length > 0 &&
        Buffer.byteLength(site.path) <= schema.maxSitePathBytes,
      `site ${site.key} path is invalid`,
    );
    assert(
      site.symbol.trim().length > 0,
      `site ${site.key} is missing a symbol`,
    );
    assert(
      site.subsystem.trim().length > 0 &&
        site.semanticDescription.trim().length > 0,
      `site ${site.key} is missing source metadata`,
    );
    assert(
      schema.actionIds[site.action] !== undefined,
      `site ${site.key} action is unknown`,
    );
    for (const reason of site.allowedReasons)
      assert(
        schema.reasonIds[reason] !== undefined,
        `site ${site.key} reason ${reason} is unknown`,
      );
    for (const subject of site.allowedSubjects)
      assert(
        schema.subjectIds[subject] !== undefined,
        `site ${site.key} subject ${subject} is unknown`,
      );
  }
  for (const [site, metrics] of Object.entries(
    schema.diagnosticMetrics ?? {},
  )) {
    assert(
      siteKeys.has(site),
      `diagnostic metrics reference unknown site ${site}`,
    );
    const ids = new Set<number>();
    const names = new Set<string>();
    for (const metric of metrics) {
      assert(
        Number.isSafeInteger(metric.id) && metric.id > 0 && !ids.has(metric.id),
        `invalid diagnostic metric ID in ${site}`,
      );
      assert(
        metric.name.length > 0 && !names.has(metric.name),
        `duplicate diagnostic metric name in ${site}`,
      );
      assert(
        ['us', 'count', 'milli', 'bytes'].includes(metric.unit),
        `unknown diagnostic unit in ${site}`,
      );
      ids.add(metric.id);
      names.add(metric.name);
    }
  }
  const currentCompatibility = compatibilityIds();
  assert(
    Object.keys(schema.compatibility).length ===
      Object.keys(currentCompatibility).length,
    'durable compatibility groups must match the current schema',
  );
  for (const [group, ids] of Object.entries(currentCompatibility)) {
    const baseline = schema.compatibility[group];
    assert(
      baseline !== undefined,
      `durable compatibility group ${group} is missing`,
    );
    assert(
      Object.keys(baseline).length === Object.keys(ids).length,
      `durable compatibility entries for ${group} were removed or added without a baseline update`,
    );
    for (const [key, id] of Object.entries(ids)) {
      assert(
        baseline[key] === id,
        `durable compatibility entry ${group}.${key} was removed or renumbered`,
      );
    }
  }
}

function compatibilityIds(): Record<string, IdMap> {
  return {
    producers: schema.producerIds,
    probes: schema.probeIds,
    clocks: schema.clockIds,
    lossSources: schema.lossSourceIds,
    recordKinds: schema.recordKindIds,
    actions: schema.actionIds,
    subjects: schema.subjectIds,
    reasons: schema.reasonIds,
    confidence: schema.confidenceIds,
    priorities: schema.priorityIds,
    sites: Object.fromEntries(schema.sites.map((site) => [site.key, site.id])),
  };
}

interface FixtureRecord {
  producerId: number;
  producerSeq: number;
  recordKindId: number;
  actionId: number;
  subjectId: number;
  reasonId: number;
  siteId: number;
  causeRefs: { producerId: number; producerSeq: number }[];
  sceneRevision?: number;
  viewportRevision?: number;
  inputSeq?: number;
  gestureSeq?: number;
  scenarioStepSeq?: number;
}
const optionalFlags = {
  cause: 1,
  scene: 2,
  viewport: 4,
  input: 8,
  gesture: 16,
  scenario: 32,
} as const;

function fixtureRecords(): FixtureRecord[] {
  return schema.subjects.map((subject, index) => {
    const n = index + 1;
    const cause = index % 2 === 0;
    return {
      producerId:
        schema.producerIds[schema.producers[index % schema.producers.length]!]!,
      producerSeq: 100 + n,
      recordKindId:
        schema.recordKindIds[
          schema.recordKinds[index % schema.recordKinds.length]!
        ]!,
      actionId:
        schema.actionIds[schema.actions[index % schema.actions.length]!]!,
      subjectId: schema.subjectIds[subject]!,
      reasonId:
        schema.reasonIds[schema.reasons[index % schema.reasons.length]!]!,
      siteId: schema.sites[index % schema.sites.length]!.id,
      causeRefs: cause
        ? [{ producerId: schema.producerIds.ts, producerSeq: n }]
        : [],
      ...(index % 3 === 0 ? { sceneRevision: 1000 + n } : {}),
      ...(index % 4 === 0 ? { viewportRevision: 2000 + n } : {}),
      ...(index % 5 === 0 ? { inputSeq: 3000 + n } : {}),
      ...(index % 6 === 0 ? { gestureSeq: 4000 + n } : {}),
      ...(index % 7 === 0 ? { scenarioStepSeq: 5000 + n } : {}),
    };
  });
}

function pushU16(bytes: number[], value: number): void {
  bytes.push(value & 0xff, (value >>> 8) & 0xff);
}
function pushU32(bytes: number[], value: number): void {
  bytes.push(
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  );
}
function pushU64(bytes: number[], value: number): void {
  const safe = BigInt(value);
  for (let i = 0n; i < 8n; i++) bytes.push(Number((safe >> (i * 8n)) & 0xffn));
}
function fixtureBytes(records: readonly FixtureRecord[]): number[] {
  const bytes: number[] = [];
  pushU32(bytes, schema.binaryMagic);
  pushU16(bytes, schema.binaryVersion);
  pushU16(bytes, records.length);
  for (const record of records) {
    let flags = record.causeRefs.length ? optionalFlags.cause : 0;
    if (record.sceneRevision !== undefined) flags |= optionalFlags.scene;
    if (record.viewportRevision !== undefined) flags |= optionalFlags.viewport;
    if (record.inputSeq !== undefined) flags |= optionalFlags.input;
    if (record.gestureSeq !== undefined) flags |= optionalFlags.gesture;
    if (record.scenarioStepSeq !== undefined) flags |= optionalFlags.scenario;
    pushU16(bytes, record.producerId);
    pushU64(bytes, record.producerSeq);
    pushU16(bytes, record.recordKindId);
    pushU16(bytes, record.actionId);
    pushU16(bytes, record.subjectId);
    pushU16(bytes, record.reasonId);
    pushU16(bytes, record.siteId);
    bytes.push(record.causeRefs.length, flags);
    for (const cause of record.causeRefs) {
      pushU16(bytes, cause.producerId);
      pushU64(bytes, cause.producerSeq);
    }
    for (const value of [
      record.sceneRevision,
      record.viewportRevision,
      record.inputSeq,
      record.gestureSeq,
      record.scenarioStepSeq,
    ])
      if (value !== undefined) pushU64(bytes, value);
  }
  return bytes;
}

function tsConst(name: string, map: IdMap): string {
  return `export const ${name} = ${JSON.stringify(map, null, 2)} as const;`;
}
function rustName(value: string): string {
  return value.replaceAll(/[^a-zA-Z0-9]+/g, '_').toUpperCase();
}
function rustConsts(prefix: string, map: IdMap, type = 'u16'): string {
  const constants = Object.entries(map)
    .map(
      ([name, id]) => `pub const ${prefix}_${rustName(name)}: ${type} = ${id};`,
    )
    .join('\n');
  if (prefix !== 'TRACE_PRIORITY') return constants;
  return `${constants}\n\n#[derive(Clone, Debug, PartialEq, Eq)]\npub struct TraceSiteV2 { pub id: u16, pub key: &'static str, pub path: &'static str, pub symbol: &'static str, pub subsystem: &'static str, pub action: u16, pub semantic_description: &'static str, pub allowed_reasons: &'static [u16], pub allowed_subjects: &'static [u16] }\npub const TRACE_SITE_CATALOG: &[TraceSiteV2] = &[\n${rustSites()}\n];`;
}
function rustStringArray(name: string, map: IdMap): string {
  return `pub const ${name}: &[&str] = &[${Object.keys(map)
    .map((value) => JSON.stringify(value))
    .join(', ')}];`;
}
function rustIdArray(name: string, prefix: string, map: IdMap): string {
  return `pub const ${name}: &[u16] = &[${Object.keys(map)
    .map((value) => `${prefix}_${rustName(value)}`)
    .join(', ')}];`;
}
function tsFixtureExpected(records: readonly FixtureRecord[]): string {
  const named = records.map((record) => ({
    producerId: record.producerId,
    producerSeq: record.producerSeq,
    recordKindId: record.recordKindId,
    actionId: record.actionId,
    subjectId: record.subjectId,
    reasonId: record.reasonId,
    siteId: record.siteId,
    causeRefs: record.causeRefs,
    context: {
      commitRef: {
        producerId: record.producerId,
        producerSeq: record.producerSeq,
      },
      ...(record.causeRefs[0] ? { causeRef: record.causeRefs[0] } : {}),
      ...(record.sceneRevision === undefined
        ? {}
        : { sceneRevision: record.sceneRevision }),
      ...(record.viewportRevision === undefined
        ? {}
        : { viewportRevision: record.viewportRevision }),
      ...(record.inputSeq === undefined ? {} : { inputSeq: record.inputSeq }),
      ...(record.gestureSeq === undefined
        ? {}
        : { gestureSeq: record.gestureSeq }),
      ...(record.scenarioStepSeq === undefined
        ? {}
        : { scenarioStepSeq: record.scenarioStepSeq }),
    },
  }));
  return JSON.stringify(named, null, 2);
}

function rustSites(): string {
  return schema.sites
    .map((site) => {
      const reasons = site.allowedReasons
        .map((reason) => schema.reasonIds[reason])
        .join(', ');
      const subjects = site.allowedSubjects
        .map((subject) => schema.subjectIds[subject])
        .join(', ');
      return `    TraceSiteV2 { id: ${site.id}, key: ${JSON.stringify(site.key)}, path: ${JSON.stringify(site.path)}, symbol: ${JSON.stringify(site.symbol)}, subsystem: ${JSON.stringify(site.subsystem)}, action: ${schema.actionIds[site.action]}, semantic_description: ${JSON.stringify(site.semanticDescription)}, allowed_reasons: &[${reasons}], allowed_subjects: &[${subjects}] },`;
    })
    .join('\n');
}

function tsCompactFrameCodec(): string {
  return `const COMPACT_FRAME_FLAGS = { CAUSE: 1, SCENE: 2, VIEWPORT: 4, INPUT: 8, GESTURE: 16, SCENARIO: 32 } as const;
const COMPACT_FRAME_FLAGS_MASK = 0x3f;
function requireCompactSafeInteger(value: unknown, field: string, allowZero: boolean): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) throw new TypeError('compact frame context ' + field + ' must be a ' + (allowZero ? 'non-negative' : 'positive') + ' safe integer');
  return value;
}
function requireCompactProducerId(value: unknown, field: string): TraceProducerId {
  const id = requireCompactSafeInteger(value, field, false);
  if (!Object.values(TRACE_PRODUCERS).includes(id as TraceProducerId)) throw new TypeError('compact frame context ' + field + ' is not a known producer ID');
  return id as TraceProducerId;
}
function compactFlags(context: CompactFrameContextV2): number {
  return (context.causeRef === undefined ? 0 : COMPACT_FRAME_FLAGS.CAUSE) |
    (context.sceneRevision === undefined ? 0 : COMPACT_FRAME_FLAGS.SCENE) |
    (context.viewportRevision === undefined ? 0 : COMPACT_FRAME_FLAGS.VIEWPORT) |
    (context.inputSeq === undefined ? 0 : COMPACT_FRAME_FLAGS.INPUT) |
    (context.gestureSeq === undefined ? 0 : COMPACT_FRAME_FLAGS.GESTURE) |
    (context.scenarioStepSeq === undefined ? 0 : COMPACT_FRAME_FLAGS.SCENARIO);
}
function writeCompactRef(view: DataView, offset: number, ref: TraceRefV2, field: string): number {
  view.setUint16(offset, requireCompactProducerId(ref.producerId, field + '.producerId'), true);
  view.setBigUint64(offset + 2, BigInt(requireCompactSafeInteger(ref.producerSeq, field + '.producerSeq', false)), true);
  return offset + 10;
}
export function encodeCompactFrameContextV2(context: CompactFrameContextV2): Uint8Array {
  const flags = compactFlags(context);
  const size = 11 + (context.causeRef === undefined ? 0 : 10) +
    [context.sceneRevision, context.viewportRevision, context.inputSeq, context.gestureSeq, context.scenarioStepSeq].filter((value) => value !== undefined).length * 8;
  const bytes = new Uint8Array(size); const view = new DataView(bytes.buffer); bytes[0] = flags; let offset = 1;
  offset = writeCompactRef(view, offset, context.commitRef, 'commitRef');
  if (context.causeRef !== undefined) offset = writeCompactRef(view, offset, context.causeRef, 'causeRef');
  for (const [field, value] of [['sceneRevision', context.sceneRevision], ['viewportRevision', context.viewportRevision], ['inputSeq', context.inputSeq], ['gestureSeq', context.gestureSeq], ['scenarioStepSeq', context.scenarioStepSeq]] as const) {
    if (value === undefined) continue;
    view.setBigUint64(offset, BigInt(requireCompactSafeInteger(value, field, true)), true); offset += 8;
  }
  return bytes;
}
export function decodeCompactFrameContextV2(bytes: Uint8Array): CompactFrameContextV2 {
  if (bytes.byteLength < 1) throw new Error('truncated compact frame context');
  const flags = bytes[0]!; if ((flags & ~COMPACT_FRAME_FLAGS_MASK) !== 0) throw new Error('unknown compact frame context flags');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let offset = 1;
  const readRef = (field: string): TraceRefV2 => { if (offset + 10 > bytes.byteLength) throw new Error('truncated compact frame context'); const producerId = requireCompactProducerId(view.getUint16(offset, true), field + '.producerId'); const producerSeq = requireCompactSafeInteger(safeNumber(view.getBigUint64(offset + 2, true), field + '.producerSeq'), field + '.producerSeq', false); offset += 10; return { producerId, producerSeq }; };
  const commitRef = readRef('commitRef'); const causeRef = (flags & COMPACT_FRAME_FLAGS.CAUSE) === 0 ? undefined : readRef('causeRef');
  const readOptional = (flag: number, field: string): number | undefined => { if ((flags & flag) === 0) return undefined; if (offset + 8 > bytes.byteLength) throw new Error('truncated compact frame context'); const value = requireCompactSafeInteger(safeNumber(view.getBigUint64(offset, true), field), field, true); offset += 8; return value; };
  const sceneRevision = readOptional(COMPACT_FRAME_FLAGS.SCENE, 'sceneRevision'); const viewportRevision = readOptional(COMPACT_FRAME_FLAGS.VIEWPORT, 'viewportRevision'); const inputSeq = readOptional(COMPACT_FRAME_FLAGS.INPUT, 'inputSeq'); const gestureSeq = readOptional(COMPACT_FRAME_FLAGS.GESTURE, 'gestureSeq'); const scenarioStepSeq = readOptional(COMPACT_FRAME_FLAGS.SCENARIO, 'scenarioStepSeq');
  if (offset !== bytes.byteLength) throw new Error('trailing compact frame context bytes');
  return { commitRef, ...(causeRef === undefined ? {} : { causeRef }), ...(sceneRevision === undefined ? {} : { sceneRevision }), ...(viewportRevision === undefined ? {} : { viewportRevision }), ...(inputSeq === undefined ? {} : { inputSeq }), ...(gestureSeq === undefined ? {} : { gestureSeq }), ...(scenarioStepSeq === undefined ? {} : { scenarioStepSeq }) };
}`;
}

function rustCompactFrameCodec(): string {
  const producerPatterns = Object.keys(schema.producerIds)
    .map((name) => `TRACE_PRODUCER_${rustName(name)}`)
    .join(' | ');
  return `#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CompactFrameContextError { UnknownFlags, InvalidProducerId, InvalidProducerSequence, UnsafeJsonInteger, Truncated, TrailingBytes }
const COMPACT_FRAME_FLAGS_MASK: u8 = 0x3f;
fn valid_trace_producer(id: u16) -> bool { matches!(id, ${producerPatterns}) }
fn compact_take<'a>(bytes: &'a [u8], offset: &mut usize, size: usize) -> Result<&'a [u8], CompactFrameContextError> { let end = offset.checked_add(size).ok_or(CompactFrameContextError::Truncated)?; let value = bytes.get(*offset..end).ok_or(CompactFrameContextError::Truncated)?; *offset = end; Ok(value) }
fn compact_read_u16(bytes: &[u8], offset: &mut usize) -> Result<u16, CompactFrameContextError> { let value = compact_take(bytes, offset, 2)?; Ok(u16::from_le_bytes([value[0], value[1]])) }
fn compact_read_u64(bytes: &[u8], offset: &mut usize) -> Result<u64, CompactFrameContextError> { let value = compact_take(bytes, offset, 8)?; let number = u64::from_le_bytes(value.try_into().unwrap()); if number > TRACE_V2_MAX_JSON_SAFE_INTEGER { return Err(CompactFrameContextError::UnsafeJsonInteger); } Ok(number) }
fn compact_read_ref(bytes: &[u8], offset: &mut usize) -> Result<TraceRefV2, CompactFrameContextError> { let producer_id = compact_read_u16(bytes, offset)?; if !valid_trace_producer(producer_id) { return Err(CompactFrameContextError::InvalidProducerId); } let producer_seq = compact_read_u64(bytes, offset)?; if producer_seq == 0 { return Err(CompactFrameContextError::InvalidProducerSequence); } Ok(TraceRefV2 { producer_id, producer_seq }) }
pub fn decode_compact_frame_context_v2(bytes: &[u8]) -> Result<CompactFrameContextV2, CompactFrameContextError> { let mut offset = 0; let flags = *compact_take(bytes, &mut offset, 1)?.first().unwrap(); if flags & !COMPACT_FRAME_FLAGS_MASK != 0 { return Err(CompactFrameContextError::UnknownFlags); } let commit_ref = compact_read_ref(bytes, &mut offset)?; let cause_ref = if flags & FLAG_CAUSE == 0 { None } else { Some(compact_read_ref(bytes, &mut offset)?) }; let mut optional = |flag| if flags & flag == 0 { Ok(None) } else { compact_read_u64(bytes, &mut offset).map(Some) }; let scene_revision = optional(FLAG_SCENE)?; let viewport_revision = optional(FLAG_VIEWPORT)?; let input_seq = optional(FLAG_INPUT)?; let gesture_seq = optional(FLAG_GESTURE)?; let scenario_step_seq = optional(FLAG_SCENARIO)?; if offset != bytes.len() { return Err(CompactFrameContextError::TrailingBytes); } Ok(CompactFrameContextV2 { commit_ref, cause_ref, scene_revision, viewport_revision, input_seq, gesture_seq, scenario_step_seq }) }
fn compact_push_ref(out: &mut Vec<u8>, value: &TraceRefV2) -> Result<(), CompactFrameContextError> { if !valid_trace_producer(value.producer_id) { return Err(CompactFrameContextError::InvalidProducerId); } if value.producer_seq == 0 { return Err(CompactFrameContextError::InvalidProducerSequence); } if value.producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER { return Err(CompactFrameContextError::UnsafeJsonInteger); } push_u16(out, value.producer_id); push_u64(out, value.producer_seq); Ok(()) }
pub fn encode_compact_frame_context_v2(context: &CompactFrameContextV2) -> Result<Vec<u8>, CompactFrameContextError> { let mut flags = 0; if context.cause_ref.is_some() { flags |= FLAG_CAUSE; } if context.scene_revision.is_some() { flags |= FLAG_SCENE; } if context.viewport_revision.is_some() { flags |= FLAG_VIEWPORT; } if context.input_seq.is_some() { flags |= FLAG_INPUT; } if context.gesture_seq.is_some() { flags |= FLAG_GESTURE; } if context.scenario_step_seq.is_some() { flags |= FLAG_SCENARIO; } let mut out = Vec::with_capacity(61); out.push(flags); compact_push_ref(&mut out, &context.commit_ref)?; if let Some(cause) = &context.cause_ref { compact_push_ref(&mut out, cause)?; } for value in [context.scene_revision, context.viewport_revision, context.input_seq, context.gesture_seq, context.scenario_step_seq].into_iter().flatten() { if value > TRACE_V2_MAX_JSON_SAFE_INTEGER { return Err(CompactFrameContextError::UnsafeJsonInteger); } push_u64(&mut out, value); } Ok(out) }`;
}

function emitTsBase(
  records: readonly FixtureRecord[],
  bytes: readonly number[],
  compatibility: Record<string, IdMap>,
): string {
  const sites = schema.sites
    .map((site) => `  [${site.id}, ${JSON.stringify(site)}],`)
    .join('\n');
  return `${header}\n/* PROFILER_TRACE_COMPATIBILITY: ${JSON.stringify(compatibility)} */\n\nexport const TRACE_V2_SCHEMA_VERSION = ${schema.schemaVersion};\nexport const TRACE_V2_MAGIC = ${schema.binaryMagic};\nexport const TRACE_V2_BINARY_VERSION = ${schema.binaryVersion};\nexport const TRACE_V2_MAX_JSON_SAFE_INTEGER = ${schema.maxJsonSafeInteger};\n\n${tsConst('TRACE_PRODUCERS', schema.producerIds)}\n${tsConst('TRACE_RECORD_KINDS', schema.recordKindIds)}\n${tsConst('TRACE_ACTIONS', schema.actionIds)}\n${tsConst('TRACE_SUBJECTS', schema.subjectIds)}\n${tsConst('TRACE_REASONS', schema.reasonIds)}\n${tsConst('TRACE_CONFIDENCE', schema.confidenceIds)}\n${tsConst('TRACE_PRIORITIES', schema.priorityIds)}\n\nexport type TraceProducerId = (typeof TRACE_PRODUCERS)[keyof typeof TRACE_PRODUCERS];\nexport type TraceRecordKindId = (typeof TRACE_RECORD_KINDS)[keyof typeof TRACE_RECORD_KINDS];\nexport type TraceActionId = (typeof TRACE_ACTIONS)[keyof typeof TRACE_ACTIONS];\nexport type TraceSubjectId = (typeof TRACE_SUBJECTS)[keyof typeof TRACE_SUBJECTS];\nexport type TraceReasonId = (typeof TRACE_REASONS)[keyof typeof TRACE_REASONS];\nexport type TraceSiteId = number;\n\nexport interface TraceRefV2 { producerId: TraceProducerId; producerSeq: number }\nexport interface CompactFrameContextV2 {\n  commitRef: TraceRefV2;\n  causeRef?: TraceRefV2;\n  sceneRevision?: number;\n  viewportRevision?: number;\n  inputSeq?: number;\n  gestureSeq?: number;\n  scenarioStepSeq?: number;\n}\nexport const TRACE_V2_LIMITS = {\n  maxCauseRefs: ${schema.maxCauseRefs},\n  maxSubjectSamples: ${schema.maxSubjectSamples},\n  maxSitePathBytes: ${schema.maxSitePathBytes},\n} as const;\nexport interface TraceSiteV2 { id: TraceSiteId; key: string; path: string; symbol: string }\nexport interface TraceSiteCatalogEntryV2 extends TraceSiteV2 { subsystem: string; action: keyof typeof TRACE_ACTIONS; semanticDescription: string; allowedReasons: readonly (keyof typeof TRACE_REASONS)[]; allowedSubjects: readonly (keyof typeof TRACE_SUBJECTS)[] }\nexport const TRACE_SITE_CATALOG: ReadonlyMap<TraceSiteId, TraceSiteCatalogEntryV2> = new Map([\n${sites}\n]);\n\nexport interface TraceFixtureRecordV2 {\n  producerId: TraceProducerId; producerSeq: number; recordKindId: TraceRecordKindId; actionId: TraceActionId; subjectId: TraceSubjectId; reasonId: TraceReasonId; siteId: TraceSiteId; causeRefs: TraceRefV2[]; context: CompactFrameContextV2;\n}\n\nconst FLAGS = { CAUSE: 1, SCENE: 2, VIEWPORT: 4, INPUT: 8, GESTURE: 16, SCENARIO: 32 } as const;\nfunction safeNumber(value: bigint, field: string): number { if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(\`trace v2 \${field} exceeds Number.MAX_SAFE_INTEGER\`); return Number(value); }\nfunction requireBytes(bytes: Uint8Array, offset: number, size: number): void { if (offset + size > bytes.byteLength) throw new Error('truncated trace v2 fixture'); }\nfunction readU16(bytes: Uint8Array, offset: number): number { requireBytes(bytes, offset, 2); return new DataView(bytes.buffer, bytes.byteOffset + offset, 2).getUint16(0, true); }\nfunction readU32(bytes: Uint8Array, offset: number): number { requireBytes(bytes, offset, 4); return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, true); }\nfunction readU64(bytes: Uint8Array, offset: number): number { requireBytes(bytes, offset, 8); return safeNumber(new DataView(bytes.buffer, bytes.byteOffset + offset, 8).getBigUint64(0, true), 'u64'); }\nexport function decodeTraceFixture(bytes: Uint8Array): TraceFixtureRecordV2[] {\n  if (readU32(bytes, 0) !== TRACE_V2_MAGIC) throw new Error('invalid trace v2 magic');\n  if (readU16(bytes, 4) !== TRACE_V2_BINARY_VERSION) throw new Error('unknown trace v2 major version');\n  const count = readU16(bytes, 6); let offset = 8; const records: TraceFixtureRecordV2[] = [];\n  for (let index = 0; index < count; index++) {\n    const producerId = readU16(bytes, offset) as TraceProducerId; offset += 2; const producerSeq = readU64(bytes, offset); offset += 8; const recordKindId = readU16(bytes, offset) as TraceRecordKindId; offset += 2; const actionId = readU16(bytes, offset) as TraceActionId; offset += 2; const subjectId = readU16(bytes, offset) as TraceSubjectId; offset += 2; const reasonId = readU16(bytes, offset) as TraceReasonId; offset += 2; const siteId = readU16(bytes, offset); offset += 2; requireBytes(bytes, offset, 2); const causeCount = bytes[offset]!; const flags = bytes[offset + 1]!; offset += 2;\n    if (causeCount > TRACE_V2_LIMITS.maxCauseRefs) throw new Error('too many trace v2 cause refs');\n    const causeRefs: TraceRefV2[] = []; for (let cause = 0; cause < causeCount; cause++) { causeRefs.push({ producerId: readU16(bytes, offset) as TraceProducerId, producerSeq: readU64(bytes, offset + 2) }); offset += 10; }\n    const readOptional = (flag: number): number | undefined => { if ((flags & flag) === 0) return undefined; const value = readU64(bytes, offset); offset += 8; return value; };\n    const sceneRevision = readOptional(FLAGS.SCENE); const viewportRevision = readOptional(FLAGS.VIEWPORT); const inputSeq = readOptional(FLAGS.INPUT); const gestureSeq = readOptional(FLAGS.GESTURE); const scenarioStepSeq = readOptional(FLAGS.SCENARIO);\n    if (((flags & FLAGS.CAUSE) === 0) !== (causeCount === 0)) throw new Error('inconsistent trace v2 cause presence');\n    records.push({ producerId, producerSeq, recordKindId, actionId, subjectId, reasonId, siteId, causeRefs, context: { commitRef: { producerId, producerSeq }, ...(causeRefs[0] ? { causeRef: causeRefs[0] } : {}), ...(sceneRevision === undefined ? {} : { sceneRevision }), ...(viewportRevision === undefined ? {} : { viewportRevision }), ...(inputSeq === undefined ? {} : { inputSeq }), ...(gestureSeq === undefined ? {} : { gestureSeq }), ...(scenarioStepSeq === undefined ? {} : { scenarioStepSeq }) } });\n  }\n  if (offset !== bytes.byteLength) throw new Error('trailing trace v2 fixture bytes'); return records;\n}\n\nexport const TRACE_V2_ROUND_TRIP_FIXTURE = new Uint8Array([${bytes.join(', ')}]);\nexport const TRACE_V2_ROUND_TRIP_EXPECTED: TraceFixtureRecordV2[] = ${tsFixtureExpected(records)};\n`;
}

function emitTs(
  records: readonly FixtureRecord[],
  bytes: readonly number[],
  compatibility: Record<string, IdMap>,
): string {
  return emitTsBase(records, bytes, compatibility)
    .replace(
      '\nexport const TRACE_RECORD_KINDS =',
      `\n${tsConst('TRACE_PROBES', schema.probeIds)}\n${tsConst('TRACE_CLOCKS', schema.clockIds)}\n${tsConst('TRACE_LOSS_SOURCES', schema.lossSourceIds)}\nexport const TRACE_RECORD_KINDS =`,
    )
    .replace(
      '\nexport type TraceRecordKindId =',
      '\nexport type TraceProbeId = (typeof TRACE_PROBES)[keyof typeof TRACE_PROBES];\nexport type TraceClockId = (typeof TRACE_CLOCKS)[keyof typeof TRACE_CLOCKS];\nexport type TraceLossSourceId = (typeof TRACE_LOSS_SOURCES)[keyof typeof TRACE_LOSS_SOURCES];\nexport type TraceRecordKindId =',
    )
    .replace(
      '\nexport const TRACE_V2_LIMITS = {',
      `\n${tsCompactFrameCodec()}\nexport const TRACE_V2_LIMITS = {`,
    );
}

function emitRustBase(
  records: readonly FixtureRecord[],
  bytes: readonly number[],
  compatibility: Record<string, IdMap>,
): string {
  return `${header}\n/* PROFILER_TRACE_COMPATIBILITY: ${JSON.stringify(compatibility)} */\n#![allow(dead_code)]\n\npub const TRACE_V2_SCHEMA_VERSION: u16 = ${schema.schemaVersion};\npub const TRACE_V2_MAGIC: u32 = ${schema.binaryMagic};\npub const TRACE_V2_BINARY_VERSION: u16 = ${schema.binaryVersion};\npub const TRACE_V2_MAX_JSON_SAFE_INTEGER: u64 = ${schema.maxJsonSafeInteger};\npub const TRACE_V2_MAX_CAUSE_REFS: usize = ${schema.maxCauseRefs};\npub const TRACE_V2_MAX_SUBJECT_SAMPLES: usize = ${schema.maxSubjectSamples};\npub const TRACE_V2_MAX_SITE_PATH_BYTES: usize = ${schema.maxSitePathBytes};\n\n${rustConsts('TRACE_PRODUCER', schema.producerIds)}\n${rustConsts('TRACE_RECORD_KIND', schema.recordKindIds)}\n${rustConsts('TRACE_ACTION', schema.actionIds)}\n${rustConsts('TRACE_SUBJECT', schema.subjectIds)}\n${rustConsts('TRACE_REASON', schema.reasonIds)}\n${rustConsts('TRACE_CONFIDENCE', schema.confidenceIds)}\n${rustConsts('TRACE_PRIORITY', schema.priorityIds)}\n\n#[derive(Clone, Debug, PartialEq, Eq)]\npub struct TraceRefV2 { pub producer_id: u16, pub producer_seq: u64 }\n#[derive(Clone, Debug, PartialEq, Eq)]\npub struct CompactFrameContextV2 { pub commit_ref: TraceRefV2, pub cause_ref: Option<TraceRefV2>, pub scene_revision: Option<u64>, pub viewport_revision: Option<u64>, pub input_seq: Option<u64>, pub gesture_seq: Option<u64>, pub scenario_step_seq: Option<u64> }\n#[derive(Clone, Debug, PartialEq, Eq)]\npub struct TraceFixtureRecordV2 { pub producer_id: u16, pub producer_seq: u64, pub record_kind_id: u16, pub action_id: u16, pub subject_id: u16, pub reason_id: u16, pub site_id: u16, pub cause_refs: Vec<TraceRefV2>, pub context: CompactFrameContextV2 }\n#[derive(Clone, Debug, PartialEq, Eq)]\npub enum TraceFixtureError { InvalidMagic, UnknownMajorVersion, Truncated, TooManyCauseRefs, UnsafeJsonInteger, InconsistentCausePresence, TrailingBytes }\nconst FLAG_CAUSE: u8 = 1; const FLAG_SCENE: u8 = 2; const FLAG_VIEWPORT: u8 = 4; const FLAG_INPUT: u8 = 8; const FLAG_GESTURE: u8 = 16; const FLAG_SCENARIO: u8 = 32;\nfn take<'a>(bytes: &'a [u8], offset: &mut usize, size: usize) -> Result<&'a [u8], TraceFixtureError> { let end = offset.checked_add(size).ok_or(TraceFixtureError::Truncated)?; let value = bytes.get(*offset..end).ok_or(TraceFixtureError::Truncated)?; *offset = end; Ok(value) }\nfn read_u16(bytes: &[u8], offset: &mut usize) -> Result<u16, TraceFixtureError> { let value = take(bytes, offset, 2)?; Ok(u16::from_le_bytes([value[0], value[1]])) }\nfn read_u32(bytes: &[u8], offset: &mut usize) -> Result<u32, TraceFixtureError> { let value = take(bytes, offset, 4)?; Ok(u32::from_le_bytes([value[0], value[1], value[2], value[3]])) }\nfn read_u64(bytes: &[u8], offset: &mut usize) -> Result<u64, TraceFixtureError> { let value = take(bytes, offset, 8)?; let number = u64::from_le_bytes([value[0], value[1], value[2], value[3], value[4], value[5], value[6], value[7]]); if number > TRACE_V2_MAX_JSON_SAFE_INTEGER { return Err(TraceFixtureError::UnsafeJsonInteger); } Ok(number) }\npub fn decode_trace_fixture(bytes: &[u8]) -> Result<Vec<TraceFixtureRecordV2>, TraceFixtureError> {\n  let mut offset = 0; if read_u32(bytes, &mut offset)? != TRACE_V2_MAGIC { return Err(TraceFixtureError::InvalidMagic); } if read_u16(bytes, &mut offset)? != TRACE_V2_BINARY_VERSION { return Err(TraceFixtureError::UnknownMajorVersion); } let count = read_u16(bytes, &mut offset)?; let mut records = Vec::with_capacity(count as usize);\n  for _ in 0..count { let producer_id = read_u16(bytes, &mut offset)?; let producer_seq = read_u64(bytes, &mut offset)?; let record_kind_id = read_u16(bytes, &mut offset)?; let action_id = read_u16(bytes, &mut offset)?; let subject_id = read_u16(bytes, &mut offset)?; let reason_id = read_u16(bytes, &mut offset)?; let site_id = read_u16(bytes, &mut offset)?; let cause_count = take(bytes, &mut offset, 1)?[0] as usize; let flags = take(bytes, &mut offset, 1)?[0]; if cause_count > TRACE_V2_MAX_CAUSE_REFS { return Err(TraceFixtureError::TooManyCauseRefs); } let mut cause_refs = Vec::with_capacity(cause_count); for _ in 0..cause_count { cause_refs.push(TraceRefV2 { producer_id: read_u16(bytes, &mut offset)?, producer_seq: read_u64(bytes, &mut offset)? }); } let mut optional = |flag: u8| if flags & flag == 0 { Ok(None) } else { read_u64(bytes, &mut offset).map(Some) }; let scene_revision = optional(FLAG_SCENE)?; let viewport_revision = optional(FLAG_VIEWPORT)?; let input_seq = optional(FLAG_INPUT)?; let gesture_seq = optional(FLAG_GESTURE)?; let scenario_step_seq = optional(FLAG_SCENARIO)?; if (flags & FLAG_CAUSE == 0) != cause_refs.is_empty() { return Err(TraceFixtureError::InconsistentCausePresence); } let commit_ref = TraceRefV2 { producer_id, producer_seq }; records.push(TraceFixtureRecordV2 { producer_id, producer_seq, record_kind_id, action_id, subject_id, reason_id, site_id, context: CompactFrameContextV2 { commit_ref, cause_ref: cause_refs.first().cloned(), scene_revision, viewport_revision, input_seq, gesture_seq, scenario_step_seq }, cause_refs }); }\n  if offset != bytes.len() { return Err(TraceFixtureError::TrailingBytes); } Ok(records)\n}\nfn push_u16(out: &mut Vec<u8>, value: u16) { out.extend_from_slice(&value.to_le_bytes()); } fn push_u32(out: &mut Vec<u8>, value: u32) { out.extend_from_slice(&value.to_le_bytes()); } fn push_u64(out: &mut Vec<u8>, value: u64) { out.extend_from_slice(&value.to_le_bytes()); }\npub fn encode_trace_fixture(records: &[TraceFixtureRecordV2]) -> Result<Vec<u8>, TraceFixtureError> { let mut out = Vec::new(); push_u32(&mut out, TRACE_V2_MAGIC); push_u16(&mut out, TRACE_V2_BINARY_VERSION); push_u16(&mut out, records.len().try_into().map_err(|_| TraceFixtureError::Truncated)?); for record in records { if record.producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER { return Err(TraceFixtureError::UnsafeJsonInteger); } if record.cause_refs.len() > TRACE_V2_MAX_CAUSE_REFS { return Err(TraceFixtureError::TooManyCauseRefs); } let context = &record.context; let mut flags = 0; if !record.cause_refs.is_empty() { flags |= FLAG_CAUSE; } if context.scene_revision.is_some() { flags |= FLAG_SCENE; } if context.viewport_revision.is_some() { flags |= FLAG_VIEWPORT; } if context.input_seq.is_some() { flags |= FLAG_INPUT; } if context.gesture_seq.is_some() { flags |= FLAG_GESTURE; } if context.scenario_step_seq.is_some() { flags |= FLAG_SCENARIO; } push_u16(&mut out, record.producer_id); push_u64(&mut out, record.producer_seq); push_u16(&mut out, record.record_kind_id); push_u16(&mut out, record.action_id); push_u16(&mut out, record.subject_id); push_u16(&mut out, record.reason_id); push_u16(&mut out, record.site_id); out.push(record.cause_refs.len() as u8); out.push(flags); for cause in &record.cause_refs { if cause.producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER { return Err(TraceFixtureError::UnsafeJsonInteger); } push_u16(&mut out, cause.producer_id); push_u64(&mut out, cause.producer_seq); } for value in [context.scene_revision, context.viewport_revision, context.input_seq, context.gesture_seq, context.scenario_step_seq].into_iter().flatten() { if value > TRACE_V2_MAX_JSON_SAFE_INTEGER { return Err(TraceFixtureError::UnsafeJsonInteger); } push_u64(&mut out, value); } } Ok(out) }\n\npub const TRACE_V2_ROUND_TRIP_FIXTURE: &[u8] = &[${bytes.join(', ')}];\n`;
}

function emitRust(
  records: readonly FixtureRecord[],
  bytes: readonly number[],
  compatibility: Record<string, IdMap>,
): string {
  const generated = emitRustBase(records, bytes, compatibility)
    .replace(
      '\n' + rustConsts('TRACE_RECORD_KIND', schema.recordKindIds),
      `\n${rustConsts('TRACE_PROBE', schema.probeIds)}\n${rustConsts('TRACE_CLOCK', schema.clockIds)}\n${rustConsts('TRACE_LOSS_SOURCE', schema.lossSourceIds)}\n${rustConsts('TRACE_RECORD_KIND', schema.recordKindIds)}`,
    )
    .replace(
      '\n#[derive(Clone, Debug, PartialEq, Eq)]\npub struct TraceFixtureRecordV2',
      `\n${rustStringArray('TRACE_RECORD_KINDS', schema.recordKindIds)}\n${rustStringArray('TRACE_ACTIONS', schema.actionIds)}\n${rustStringArray('TRACE_SUBJECTS', schema.subjectIds)}\n${rustStringArray('TRACE_REASONS', schema.reasonIds)}\n${rustIdArray('TRACE_PROBE_IDS', 'TRACE_PROBE', schema.probeIds)}\n${rustIdArray('TRACE_CLOCK_IDS', 'TRACE_CLOCK', schema.clockIds)}\n${rustCompactFrameCodec()}\n#[derive(Clone, Debug, PartialEq, Eq)]\npub struct TraceFixtureRecordV2`,
    );
  // Generated Rust intentionally keeps the codec compact, but independent
  // guard clauses must still begin on separate lines. Otherwise Clippy treats
  // adjacent `if` statements as a likely missing `else`.
  return generated.replaceAll(' } if ', ' }\nif ');
}

function write(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents, 'utf8');
}
function stale(path: string, contents: string): boolean {
  return !existsSync(path) || readFileSync(path, 'utf8') !== contents;
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length !== 1 || (args[0] !== '--write' && args[0] !== '--check'))
    throw new Error('usage: generate-profiler-trace.ts --write|--check');
  validateSchema();
  const compatibility = schema.compatibility;
  const records = fixtureRecords();
  const bytes = fixtureBytes(records);
  const outputs = [
    [tsOutputPath, emitTs(records, bytes, compatibility)],
    [rustOutputPath, emitRust(records, bytes, compatibility)],
  ] as const;
  if (args[0] === '--check') {
    const stalePaths = outputs.filter(([path, contents]) =>
      stale(path, contents),
    );
    for (const [path] of stalePaths)
      console.log(`stale ${relative(root, path)}`);
    if (stalePaths.length) process.exitCode = 1;
    return;
  }
  for (const [path, contents] of outputs) write(path, contents);
}
main();
