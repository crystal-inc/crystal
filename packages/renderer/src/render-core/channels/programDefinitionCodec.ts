// packages/renderer/src/render-core/channels/programDefinitionCodec.ts
//
// The program-definition registration payload render-core's
// `register_program(bytes)` takes (the programs contract, "Program definition
// registration"), little-endian:
//
//   wireId u32 | role u8 (0 fill, 1 effect) | flags u8 (bit0 hasPass) | stillCount u16 | bleed f32 |
//   sourceLen u32 | source utf8 | inputCount u16 | inputCount × (nameLen u16 | name utf8 | floatCount u8) |
//   [if hasPass] passLen u32 | pass utf8 | resolutionScale f32 | stillCount × (set u16)
//
// A set is a bit per input, in their order: with all of a set at 0 the program
// never sees the clock (`stillInputs`). Without one, reading the clock keeps it
// live.
//
// The Rust decoder is `render/programs/codec.rs`; both are pinned by
// `render-core/tests/fixtures/program-definition.bin`.
import type { ProgramDefinition, ProgramInputType } from '@repo/paint';

const ROLE_BYTE = { fill: 0, effect: 1 } as const;
const FLAG_HAS_PASS = 1;

/**
 * How many floats each knob type contributes to the uniform block: the same
 * flattening `resolveProgramInputs` performs for a usage's values.
 */
const FLOATS_PER_INPUT: Record<ProgramInputType, number> = {
  number: 1,
  choice: 1,
  toggle: 1,
  point: 2,
  color: 4,
};

const utf8 = new TextEncoder();

/**
 * Encode `def` as render-core's registration payload under `wireId`, with what
 * holds it `still`: only a canvas that keeps redrawing has a use for that.
 */
export function encodeProgramDefinition(
  def: ProgramDefinition,
  wireId: number,
  still: readonly number[] = [],
): Uint8Array {
  const source = utf8.encode(def.source);
  const names = def.inputs.map((input) => utf8.encode(input.name));
  const pass = def.pass ? utf8.encode(def.pass.source) : null;

  let length = 12 + 4 + source.length + 2;
  for (const name of names) length += 2 + name.length + 1;
  if (pass) length += 4 + pass.length + 4;
  length += 2 * still.length;

  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  let at = 0;
  view.setUint32(at, wireId, true);
  view.setUint8(at + 4, ROLE_BYTE[def.role]);
  view.setUint8(at + 5, pass ? FLAG_HAS_PASS : 0);
  view.setUint16(at + 6, still.length, true);
  view.setFloat32(at + 8, def.bleed ?? 0, true);
  at += 12;
  view.setUint32(at, source.length, true);
  bytes.set(source, at + 4);
  at += 4 + source.length;
  view.setUint16(at, def.inputs.length, true);
  at += 2;
  def.inputs.forEach((input, index) => {
    const name = names[index]!;
    view.setUint16(at, name.length, true);
    bytes.set(name, at + 2);
    at += 2 + name.length;
    view.setUint8(at, FLOATS_PER_INPUT[input.type]);
    at += 1;
  });
  if (pass && def.pass) {
    view.setUint32(at, pass.length, true);
    bytes.set(pass, at + 4);
    at += 4 + pass.length;
    view.setFloat32(at, def.pass.resolutionScale, true);
    at += 4;
  }
  still.forEach((set, index) => view.setUint16(at + 2 * index, set, true));
  return bytes;
}
