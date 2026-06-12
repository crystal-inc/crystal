/**
 * Generates the delta-boundary binary layout from the single schema source
 * (packages/render-core/schema/delta-v1.json) into BOTH a TS writer module and
 * a Rust reader module. Field offsets/sizes are DERIVED from the field types so
 * a schema change re-flows the layout on both sides — the TS and Rust readers
 * can never drift because they share one computed table.
 *
 * ALSO generates the v2 layout (packages/render-core/schema/delta-v2.json):
 * CORE offsets + enums + view constants ONLY — the v2 variable-section
 * writer/reader are hand-written against these constants (tasks A.2/A.3), so
 * the v2 emitters produce no read/write functions. v1 generation stays intact
 * (byte-identical) until task A.8 deletes it.
 *
 * Run: pnpm gen:delta  (pnpm dlx tsx scripts/generate-delta-layout.ts)
 */

import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const schemaPath = join(
  root,
  "packages",
  "render-core",
  "schema",
  "delta-v1.json",
);
const tsOut = join(
  root,
  "packages",
  "renderer",
  "src",
  "render-core",
  "generated",
  "deltaLayout.ts",
);
const rustOut = join(
  root,
  "packages",
  "render-core",
  "src",
  "delta",
  "generated_layout.rs",
);
const schemaV2Path = join(
  root,
  "packages",
  "render-core",
  "schema",
  "delta-v2.json",
);
const tsV2Out = join(
  root,
  "packages",
  "renderer",
  "src",
  "render-core",
  "generated",
  "deltaLayoutV2.ts",
);
const rustV2Out = join(
  root,
  "packages",
  "render-core",
  "src",
  "delta",
  "generated_layout_v2.rs",
);

const HEADER = "// GENERATED — edit schema/delta-v1.json";
const HEADER_V2 = "// GENERATED — edit schema/delta-v2.json";

// ---------------------------------------------------------------------------
// Schema types
// ---------------------------------------------------------------------------

type FieldType =
  | "u8"
  | "u16"
  | "u32"
  | "f32"
  | "u8x3"
  | "u8x4"
  | "f32x4";

interface Field {
  name: string;
  type: FieldType;
  bits?: string[];
}

interface Schema {
  magic: string;
  version: number;
  header: Field[];
  ops: Record<string, number>;
  recordTag: Field[];
  removeRecord: Field[];
  upsertRecord: Field[];
  kinds: Record<string, number>;
}

// Byte size per field type. Single source — both offset derivation and the
// emitted read/write code branch on this.
const TYPE_SIZE: Record<FieldType, number> = {
  u8: 1,
  u16: 2,
  u32: 4,
  f32: 4,
  u8x3: 3,
  u8x4: 4,
  f32x4: 16,
};

const schema: Schema = JSON.parse(readFileSync(schemaPath, "utf-8"));

// ---------------------------------------------------------------------------
// Offset derivation
// ---------------------------------------------------------------------------

interface LaidOutField extends Field {
  offset: number;
  size: number;
}

/** Lay fields out back-to-back from offset 0; returns fields + total size. */
function layout(fields: Field[]): { fields: LaidOutField[]; size: number } {
  let off = 0;
  const out: LaidOutField[] = fields.map((f) => {
    const size = TYPE_SIZE[f.type];
    if (size === undefined) {
      throw new Error(
        `delta schema: field "${f.name}" has unknown type "${f.type}"`,
      );
    }
    const laid: LaidOutField = { ...f, offset: off, size };
    off += size;
    return laid;
  });
  return { fields: out, size: off };
}

const header = layout(schema.header);
const recordTag = layout(schema.recordTag);
const upsert = layout(schema.upsertRecord);
const remove = layout(schema.removeRecord);

const HEADER_SIZE = header.size;
const RECORD_TAG_SIZE = recordTag.size;
const UPSERT_SIZE = upsert.size;
const REMOVE_SIZE = remove.size;

// Magic 'GLZD' bytes read little-endian as a u32.
const magicBytes = [...schema.magic].map((c) => c.charCodeAt(0));
const MAGIC_LE =
  ((magicBytes[0] |
    (magicBytes[1] << 8) |
    (magicBytes[2] << 16) |
    (magicBytes[3] << 24)) >>>
    0);

// ---------------------------------------------------------------------------
// TS emission
// ---------------------------------------------------------------------------

// A field is "real data" (gets a typed `rec` member + read/write) if it isn't a
// padding placeholder. Padding fields still consume bytes (offset math) but are
// not written/read individually.
const isPad = (f: Field) => f.name.startsWith("_pad");

// TS type per field type, for emittable struct members. Pads (u8x3) are
// filtered out before this runs and need no mapping — but an unmapped type
// throws rather than silently falling through to `number` (which would make
// the TS interface disagree with the writer).
const TS_FIELD_TYPE: Partial<Record<FieldType, string>> = {
  u8: "number",
  u16: "number",
  u32: "number",
  f32: "number",
  f32x4: "[number, number, number, number]",
};

function tsType(f: Field): string {
  const t = TS_FIELD_TYPE[f.type];
  if (t === undefined) {
    throw new Error(
      `delta schema: field "${f.name}" type "${f.type}" has no TS type mapping`,
    );
  }
  return t;
}

/** camelCase bit name → UPPER_SNAKE for a flag-mask constant key. */
function upperSnake(name: string): string {
  return name
    .replace(/([A-Z])/g, (_, c: string) => `_${c}`)
    .toUpperCase();
}

/**
 * Emit a TS flag-mask object for a record's `flags` field (if it declares
 * `bits`), e.g. `export const UPSERT_FLAGS = { VISIBLE: 0x01, ... } as const;`.
 * Each bit's value is `1 << index` in declaration order. Returns "" when the
 * record has no `bits`-bearing flags field.
 */
function tsFlagConsts(recordName: string, fields: Field[]): string {
  const flagsField = fields.find((f) => f.bits && f.bits.length > 0);
  if (!flagsField) return "";
  const entries = flagsField
    .bits!.map((bit, i) => `  ${upperSnake(bit)}: 0x${(1 << i).toString(16).padStart(2, "0")},`)
    .join("\n");
  return `export const ${recordName}_FLAGS = {
${entries}
} as const;`;
}

/**
 * Emit Rust flag-mask consts for a record's `flags` field (if it declares
 * `bits`), e.g. `pub const UPSERT_FLAG_VISIBLE: u8 = 0x01;`. The const type is
 * the flags field's own width. Returns "" when there's no `bits` flags field.
 */
function rustFlagConsts(recordName: string, fields: Field[]): string {
  const flagsField = fields.find((f) => f.bits && f.bits.length > 0);
  if (!flagsField) return "";
  return flagsField
    .bits!.map(
      (bit, i) =>
        `pub const ${recordName}_FLAG_${upperSnake(bit)}: ${flagsField.type} = 0x${(1 << i).toString(16).padStart(2, "0")};`,
    )
    .join("\n");
}

function tsWriteField(f: LaidOutField, base: string): string {
  const at = `${base} + OFFSETS.${f.name}`;
  switch (f.type) {
    case "u8":
      return `  view.setUint8(${at}, rec.${f.name});`;
    case "u16":
      return `  view.setUint16(${at}, rec.${f.name}, true);`;
    case "u32":
      return `  view.setUint32(${at}, rec.${f.name}, true);`;
    case "f32":
      return `  view.setFloat32(${at}, rec.${f.name}, true);`;
    case "f32x4":
      return [0, 1, 2, 3]
        .map(
          (i) =>
            `  view.setFloat32(${at} + ${i * 4}, rec.${f.name}[${i}], true);`,
        )
        .join("\n");
    default:
      throw new Error(`field ${f.name}: type ${f.type} unsupported in writer`);
  }
}

function emitTs(): string {
  const offsetEntries = upsert.fields
    .map((f) => `  ${f.name}: ${f.offset},`)
    .join("\n");

  const opsEntries = Object.entries(schema.ops)
    .map(([k, v]) => `  ${k}: ${v},`)
    .join("\n");

  const kindsEntries = Object.entries(schema.kinds)
    .map(([k, v]) => `  ${k}: ${v},`)
    .join("\n");

  const headerFlagConsts = tsFlagConsts("HEADER", schema.header);
  const upsertFlagConsts = tsFlagConsts("UPSERT", schema.upsertRecord);

  const recFields = upsert.fields
    .filter((f) => !isPad(f))
    .map((f) => `  ${f.name}: ${tsType(f)};`)
    .join("\n");

  const writeBody = upsert.fields
    .filter((f) => !isPad(f))
    .map((f) => tsWriteField(f, "off"))
    .join("\n");

  // Header writer: magic bytes, version, count, flags. count/flags supplied;
  // version/magic are constants. Header field offsets come from the laid-out
  // header table so a schema change re-flows them.
  const magicLiteral = magicBytes.map((b) => `0x${b.toString(16)}`).join(", ");
  const headerByName = (name: string): LaidOutField => {
    const f = header.fields.find((x) => x.name === name);
    if (!f) throw new Error(`header field ${name} missing from schema`);
    return f;
  };
  const offMagic = headerByName("magic").offset;
  const offVersion = headerByName("version").offset;
  const offCount = headerByName("count").offset;
  const offFlags = headerByName("flags").offset;
  const magicWrites = magicBytes
    .map(
      (b, i) =>
        `  view.setUint8(off + ${offMagic + i}, 0x${b.toString(16)});`,
    )
    .join("\n");

  return `${HEADER}

// Magic '${schema.magic}' bytes read little-endian as a u32.
export const DELTA_MAGIC_LE = 0x${MAGIC_LE.toString(16)};
export const DELTA_MAGIC_BYTES: readonly number[] = [${magicLiteral}];
export const DELTA_VERSION = ${schema.version};

export const HEADER_SIZE = ${HEADER_SIZE};
export const RECORD_TAG_SIZE = ${RECORD_TAG_SIZE};
export const UPSERT_SIZE = ${UPSERT_SIZE};
export const REMOVE_SIZE = ${REMOVE_SIZE};

export const OPS = {
${opsEntries}
} as const;

export const KINDS = {
${kindsEntries}
} as const;

// Flag-mask bits, derived from the schema's \`bits\` declarations (1 << index).
${headerFlagConsts}
${upsertFlagConsts}

// Offsets relative to the start of the UPSERT body (after the ${RECORD_TAG_SIZE} B tag).
export const OFFSETS = {
${offsetEntries}
} as const;

export interface UpsertRecord {
${recFields}
}

/** Write the ${HEADER_SIZE} B header at \`off\`. Little-endian. */
export function writeHeader(
  view: DataView,
  off: number,
  header: { count: number; flags: number },
): void {
${magicWrites}
  view.setUint16(off + ${offVersion}, DELTA_VERSION, true);
  view.setUint32(off + ${offCount}, header.count, true);
  view.setUint16(off + ${offFlags}, header.flags, true);
}

/** Write an UPSERT body (${UPSERT_SIZE} B) at \`off\`. Little-endian. */
export function writeUpsert(view: DataView, off: number, rec: UpsertRecord): void {
${writeBody}
}
`;
}

// ---------------------------------------------------------------------------
// Rust emission
// ---------------------------------------------------------------------------

const RUST_FIELD_TS: Record<FieldType, string> = {
  u8: "u8",
  u16: "u16",
  u32: "u32",
  f32: "f32",
  u8x3: "[u8; 3]",
  u8x4: "[u8; 4]",
  f32x4: "[f32; 4]",
};

/** camelCase JSON field name → snake_case for idiomatic Rust struct members. */
function snake(name: string): string {
  return name.replace(/([A-Z])/g, (_, c: string) => `_${c.toLowerCase()}`);
}

function rustReadField(f: LaidOutField): string {
  const at = `off + OFFSET_${f.name.toUpperCase()}`;
  const member = snake(f.name);
  switch (f.type) {
    case "u8":
      return `        ${member}: buf[${at}],`;
    case "u16":
      return `        ${member}: u16::from_le_bytes([buf[${at}], buf[${at} + 1]]),`;
    case "u32":
      return `        ${member}: u32::from_le_bytes([buf[${at}], buf[${at} + 1], buf[${at} + 2], buf[${at} + 3]]),`;
    case "f32":
      return `        ${member}: f32::from_le_bytes([buf[${at}], buf[${at} + 1], buf[${at} + 2], buf[${at} + 3]]),`;
    case "f32x4":
      return `        ${member}: [
            f32::from_le_bytes([buf[${at}], buf[${at} + 1], buf[${at} + 2], buf[${at} + 3]]),
            f32::from_le_bytes([buf[${at} + 4], buf[${at} + 5], buf[${at} + 6], buf[${at} + 7]]),
            f32::from_le_bytes([buf[${at} + 8], buf[${at} + 9], buf[${at} + 10], buf[${at} + 11]]),
            f32::from_le_bytes([buf[${at} + 12], buf[${at} + 13], buf[${at} + 14], buf[${at} + 15]]),
        ],`;
    default:
      throw new Error(`field ${f.name}: type ${f.type} unsupported in reader`);
  }
}

function emitRust(): string {
  const offsetConsts = upsert.fields
    .map(
      (f) =>
        `pub const OFFSET_${f.name.toUpperCase()}: usize = ${f.offset};`,
    )
    .join("\n");

  const opConsts = Object.entries(schema.ops)
    .map(([k, v]) => `pub const OP_${k}: u8 = ${v};`)
    .join("\n");

  const kindConsts = Object.entries(schema.kinds)
    .map(([k, v]) => `pub const KIND_${k.toUpperCase()}: u8 = ${v};`)
    .join("\n");

  const headerFlagConsts = rustFlagConsts("HEADER", schema.header);
  const upsertFlagConsts = rustFlagConsts("UPSERT", schema.upsertRecord);

  const structFields = upsert.fields
    .filter((f) => !isPad(f))
    .map((f) => `    pub ${snake(f.name)}: ${RUST_FIELD_TS[f.type]},`)
    .join("\n");

  const readBody = upsert.fields
    .filter((f) => !isPad(f))
    .map((f) => rustReadField(f))
    .join("\n");

  const magicLiteral = magicBytes.map((b) => `0x${b.toString(16)}`).join(", ");

  return `${HEADER}
#![allow(dead_code)]

// Magic '${schema.magic}' bytes read little-endian as a u32.
pub const DELTA_MAGIC_LE: u32 = 0x${MAGIC_LE.toString(16)};
pub const DELTA_MAGIC_BYTES: [u8; 4] = [${magicLiteral}];
pub const DELTA_VERSION: u16 = ${schema.version};

pub const HEADER_SIZE: usize = ${HEADER_SIZE};
pub const RECORD_TAG_SIZE: usize = ${RECORD_TAG_SIZE};
pub const UPSERT_SIZE: usize = ${UPSERT_SIZE};
pub const REMOVE_SIZE: usize = ${REMOVE_SIZE};

${opConsts}

${kindConsts}

// Flag-mask bits, derived from the schema's \`bits\` declarations (1 << index).
${headerFlagConsts}
${upsertFlagConsts}

// Offsets relative to the start of the UPSERT body (after the ${RECORD_TAG_SIZE} B tag).
${offsetConsts}

#[derive(Debug, Clone, PartialEq)]
pub struct UpsertRecord {
${structFields}
}

/// Read an UPSERT body at \`off\` (relative to the start of the body, i.e. after
/// the ${RECORD_TAG_SIZE} B tag). Little-endian (WASM is LE).
pub fn read_upsert(buf: &[u8], off: usize) -> UpsertRecord {
    UpsertRecord {
${readBody}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_constants() {
        assert_eq!(DELTA_MAGIC_LE, 0x445a4c47);
        assert_eq!(DELTA_VERSION, 1);
        assert_eq!(HEADER_SIZE, 12);
        assert_eq!(RECORD_TAG_SIZE, 4);
        assert_eq!(UPSERT_SIZE, 56);
        assert_eq!(REMOVE_SIZE, 4);
        assert_eq!(OFFSET_X, 12);
        assert_eq!(OFFSET_FILLRGBA, 36);
        assert_eq!(OFFSET_CORNERRADIUS, 40);
        assert_eq!(OP_UPSERT, 1);
        assert_eq!(OP_REMOVE, 2);
        assert_eq!(OP_REORDER, 3);
    }

    #[test]
    fn round_trips_an_upsert_body() {
        // Build a body matching the TS writer, then read it back.
        let mut buf = vec![0u8; UPSERT_SIZE];
        buf[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&7u32.to_le_bytes());
        buf[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&3u32.to_le_bytes());
        buf[OFFSET_KIND] = KIND_FRAME;
        buf[OFFSET_FLAGS] = UPSERT_FLAG_VISIBLE;
        buf[OFFSET_X..OFFSET_X + 4].copy_from_slice(&1.5f32.to_le_bytes());
        buf[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&2.5f32.to_le_bytes());
        buf[OFFSET_W..OFFSET_W + 4].copy_from_slice(&10.0f32.to_le_bytes());
        buf[OFFSET_H..OFFSET_H + 4].copy_from_slice(&20.0f32.to_le_bytes());
        buf[OFFSET_ROTATION..OFFSET_ROTATION + 4].copy_from_slice(&0.0f32.to_le_bytes());
        buf[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
        buf[OFFSET_FILLRGBA..OFFSET_FILLRGBA + 4]
            .copy_from_slice(&0xff00ff00u32.to_le_bytes());
        for (i, v) in [4.0f32, 5.0, 6.0, 7.0].iter().enumerate() {
            let b = OFFSET_CORNERRADIUS + i * 4;
            buf[b..b + 4].copy_from_slice(&v.to_le_bytes());
        }

        let rec = read_upsert(&buf, 0);
        assert_eq!(rec.id, 7);
        assert_eq!(rec.parent, 3);
        assert_eq!(rec.kind, KIND_FRAME);
        assert_eq!(rec.flags, UPSERT_FLAG_VISIBLE);
        assert_eq!(rec.x, 1.5);
        assert_eq!(rec.y, 2.5);
        assert_eq!(rec.w, 10.0);
        assert_eq!(rec.h, 20.0);
        assert_eq!(rec.rotation, 0.0);
        assert_eq!(rec.opacity, 1.0);
        assert_eq!(rec.fill_rgba, 0xff00ff00);
        assert_eq!(rec.corner_radius, [4.0, 5.0, 6.0, 7.0]);
    }
}
`;
}

// ---------------------------------------------------------------------------
// Schema v2 — CORE offsets + enums + view constants ONLY. No writer/reader
// functions are emitted: the variable-section writer (TS) and reader (Rust)
// are hand-written against these constants (tasks A.2/A.3).
// ---------------------------------------------------------------------------

interface SchemaV2 {
  magic: string;
  version: number;
  header: Field[];
  ops: Record<string, number>;
  recordTag: Field[];
  removeRecord: Field[];
  upsertCore: Field[];
  kinds: Record<string, number>;
  paintTypes: Record<string, number>;
  effectTypes: Record<string, number>;
  blendModes: Record<string, number>;
  sectionBits: Record<string, number>;
  viewConstants: {
    zoomLadder: number[];
    lodShadows: number;
    lodSolidFills: number;
    lodHideText: number;
  };
}

const schemaV2: SchemaV2 = JSON.parse(readFileSync(schemaV2Path, "utf-8"));

const headerV2 = layout(schemaV2.header);
const recordTagV2 = layout(schemaV2.recordTag);
const upsertCoreV2 = layout(schemaV2.upsertCore);
const removeV2 = layout(schemaV2.removeRecord);

const HEADER_V2_SIZE = headerV2.size;
const RECORD_TAG_V2_SIZE = recordTagV2.size;
const UPSERT_CORE_SIZE = upsertCoreV2.size;
const REMOVE_V2_SIZE = removeV2.size;

const magicBytesV2 = [...schemaV2.magic].map((c) => c.charCodeAt(0));
const MAGIC_V2_LE =
  ((magicBytesV2[0] |
    (magicBytesV2[1] << 8) |
    (magicBytesV2[2] << 16) |
    (magicBytesV2[3] << 24)) >>>
    0);

/** TS object key — quoted when not a valid identifier (e.g. 'pass-through'). */
function tsKey(name: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : `'${name}'`;
}

/** Emit a `{ key: value, ... }` body for a plain TS dictionary const. */
function tsDictEntries(dict: Record<string, number>): string {
  return Object.entries(dict)
    .map(([k, v]) => `  ${tsKey(k)}: ${v},`)
    .join("\n");
}

/** Enum key (camelCase and/or kebab-case) → UPPER_SNAKE Rust const suffix. */
function rustConstSuffix(name: string): string {
  return name
    .replace(/-/g, "_")
    .replace(/([A-Z])/g, (_, c: string) => `_${c}`)
    .toUpperCase();
}

/** Emit `pub const PREFIX_KEY: type = value;` lines for an enum dictionary. */
function rustDictConsts(
  prefix: string,
  dict: Record<string, number>,
  type: string,
): string {
  return Object.entries(dict)
    .map(([k, v]) => `pub const ${prefix}_${rustConstSuffix(k)}: ${type} = ${v};`)
    .join("\n");
}

/** Format a JSON number as a Rust f32 literal (`1` → `1.0`). */
function rustF32(n: number): string {
  return Number.isInteger(n) ? `${n}.0` : `${n}`;
}

function emitTsV2(): string {
  const coreOffsetEntries = upsertCoreV2.fields
    .map((f) => `  ${f.name}: ${f.offset},`)
    .join("\n");

  const headerFlagConsts = tsFlagConsts("HEADER", schemaV2.header);
  const coreFlagConsts = tsFlagConsts("CORE", schemaV2.upsertCore);

  const magicLiteral = magicBytesV2
    .map((b) => `0x${b.toString(16)}`)
    .join(", ");
  const vc = schemaV2.viewConstants;

  return `${HEADER_V2}

// Magic '${schemaV2.magic}' bytes read little-endian as a u32.
export const DELTA_MAGIC_LE = 0x${MAGIC_V2_LE.toString(16)};
export const DELTA_MAGIC_BYTES: readonly number[] = [${magicLiteral}];
export const DELTA_V2_VERSION = ${schemaV2.version};

export const HEADER_SIZE = ${HEADER_V2_SIZE};
export const RECORD_TAG_V2_SIZE = ${RECORD_TAG_V2_SIZE};
export const UPSERT_CORE_SIZE = ${UPSERT_CORE_SIZE};
export const REMOVE_SIZE = ${REMOVE_V2_SIZE};

export const OPS = {
${tsDictEntries(schemaV2.ops)}
} as const;

export const KINDS_V2 = {
${tsDictEntries(schemaV2.kinds)}
} as const;

export const PAINT_TYPES = {
${tsDictEntries(schemaV2.paintTypes)}
} as const;

export const EFFECT_TYPES = {
${tsDictEntries(schemaV2.effectTypes)}
} as const;

export const BLEND_MODES = {
${tsDictEntries(schemaV2.blendModes)}
} as const;

// UPSERT v2 sectionMask bits — which variable sections follow the CORE block.
export const SECTION_BITS = {
${tsDictEntries(schemaV2.sectionBits)}
} as const;

// Flag-mask bits, derived from the schema's \`bits\` declarations (1 << index).
${headerFlagConsts}
${coreFlagConsts}

// Offsets relative to the start of the UPSERT CORE block (after the ${RECORD_TAG_V2_SIZE} B tag).
export const CORE_OFFSETS = {
${coreOffsetEntries}
} as const;

// View constants shared with the Rust core (zoom ladder + LOD thresholds).
// Drift-guarded against src/core/lod.ts + src/config.ts by deltaLayoutV2.test.ts.
export const ZOOM_LADDER = [${vc.zoomLadder.join(", ")}] as const;
export const LOD_SHADOWS = ${vc.lodShadows};
export const LOD_SOLID_FILLS = ${vc.lodSolidFills};
export const LOD_HIDE_TEXT = ${vc.lodHideText};
`;
}

function emitRustV2(): string {
  const coreOffsetConsts = upsertCoreV2.fields
    .map(
      (f) =>
        `pub const OFFSET_${f.name.toUpperCase()}: usize = ${f.offset};`,
    )
    .join("\n");

  const opConsts = Object.entries(schemaV2.ops)
    .map(([k, v]) => `pub const OP_${k}: u8 = ${v};`)
    .join("\n");

  const headerFlagConsts = rustFlagConsts("HEADER", schemaV2.header);
  const coreFlagConsts = rustFlagConsts("CORE", schemaV2.upsertCore);

  const magicLiteral = magicBytesV2
    .map((b) => `0x${b.toString(16)}`)
    .join(", ");
  const vc = schemaV2.viewConstants;
  const ladder = vc.zoomLadder.map(rustF32).join(", ");

  return `${HEADER_V2}
#![allow(dead_code)]

// Magic '${schemaV2.magic}' bytes read little-endian as a u32.
pub const DELTA_MAGIC_LE: u32 = 0x${MAGIC_V2_LE.toString(16)};
pub const DELTA_MAGIC_BYTES: [u8; 4] = [${magicLiteral}];
pub const DELTA_V2_VERSION: u16 = ${schemaV2.version};

pub const HEADER_SIZE: usize = ${HEADER_V2_SIZE};
pub const RECORD_TAG_V2_SIZE: usize = ${RECORD_TAG_V2_SIZE};
pub const UPSERT_CORE_SIZE: usize = ${UPSERT_CORE_SIZE};
pub const REMOVE_SIZE: usize = ${REMOVE_V2_SIZE};

${opConsts}

${rustDictConsts("KIND", schemaV2.kinds, "u8")}

${rustDictConsts("PAINT", schemaV2.paintTypes, "u8")}

${rustDictConsts("EFFECT", schemaV2.effectTypes, "u8")}

${rustDictConsts("BLEND", schemaV2.blendModes, "u8")}

// UPSERT v2 sectionMask bits — which variable sections follow the CORE block.
${rustDictConsts("SECTION_BIT", schemaV2.sectionBits, "u16")}

// Flag-mask bits, derived from the schema's \`bits\` declarations (1 << index).
${headerFlagConsts}
${coreFlagConsts}

// Offsets relative to the start of the UPSERT CORE block (after the ${RECORD_TAG_V2_SIZE} B tag).
${coreOffsetConsts}

// View constants shared with the TS shell (zoom ladder + LOD thresholds).
pub const ZOOM_LADDER: [f32; ${vc.zoomLadder.length}] = [${ladder}];
pub const LOD_SHADOWS: f32 = ${rustF32(vc.lodShadows)};
pub const LOD_SOLID_FILLS: f32 = ${rustF32(vc.lodSolidFills)};
pub const LOD_HIDE_TEXT: f32 = ${rustF32(vc.lodHideText)};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_constants_v2() {
        assert_eq!(DELTA_MAGIC_LE, 0x445a4c47);
        assert_eq!(DELTA_V2_VERSION, 2);
        assert_eq!(HEADER_SIZE, 12);
        assert_eq!(RECORD_TAG_V2_SIZE, 8);
        assert_eq!(UPSERT_CORE_SIZE, 64);
        assert_eq!(REMOVE_SIZE, 4);
        assert_eq!(OFFSET_ID, 0);
        assert_eq!(OFFSET_KIND, 8);
        assert_eq!(OFFSET_BLENDMODE, 10);
        assert_eq!(OFFSET_X, 12);
        assert_eq!(OFFSET_CORNERRADIUS, 36);
        assert_eq!(OFFSET_CORNERSMOOTHING, 52);
        assert_eq!(OFFSET_SECTIONMASK, 56);
        assert_eq!(OP_UPSERT, 1);
        assert_eq!(OP_REMOVE, 2);
        assert_eq!(OP_REORDER, 3);
        assert_eq!(KIND_SECTION, 8);
        assert_eq!(KIND_TEXT, 10);
        assert_eq!(PAINT_DIAMOND, 5);
        assert_eq!(EFFECT_BACKGROUND_BLUR, 4);
        assert_eq!(BLEND_PASS_THROUGH, 0);
        assert_eq!(BLEND_NORMAL, 1);
        assert_eq!(BLEND_MULTIPLY, 2);
        assert_eq!(BLEND_LUMINOSITY, 16);
        assert_eq!(SECTION_BIT_FILLS, 1);
        assert_eq!(SECTION_BIT_IMAGE, 32);
        assert_eq!(CORE_FLAG_VISIBLE, 0x01);
        assert_eq!(CORE_FLAG_CLIP_CONTENT, 0x02);
        assert_eq!(CORE_FLAG_FLIP_HORIZONTAL, 0x04);
        assert_eq!(ZOOM_LADDER.len(), 7);
        assert_eq!(ZOOM_LADDER[0], 0.1);
        assert_eq!(ZOOM_LADDER[6], 8.0);
        assert_eq!(LOD_SHADOWS, 0.25);
        assert_eq!(LOD_SOLID_FILLS, 0.35);
        assert_eq!(LOD_HIDE_TEXT, 0.12);
    }
}
`;
}

// ---------------------------------------------------------------------------
// Write all generated files (deterministic — idempotent output).
// ---------------------------------------------------------------------------

function writeGenerated(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents, "utf-8");
}

writeGenerated(tsOut, emitTs());
writeGenerated(rustOut, emitRust());
writeGenerated(tsV2Out, emitTsV2());
writeGenerated(rustV2Out, emitRustV2());

console.log(`generated ${tsOut}`);
console.log(`generated ${rustOut}`);
console.log(`generated ${tsV2Out}`);
console.log(`generated ${rustV2Out}`);
