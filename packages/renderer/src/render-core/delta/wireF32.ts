/**
 * Write one f32 onto the delta wire, with negative zero written as `+0`.
 *
 * The reader skips an UPSERT whose decoded shape equals the one it holds, and
 * a POSITION whose x/y equal the stored ones, under IEEE equality — where
 * `-0 == +0`. A field that changes from `-0` to `0` is therefore a no-op for
 * the mirror, which keeps `-0`, while a fresh bulk of the same document holds
 * `+0`: one document, two mirrors. The two zeros paint identically, so the
 * wire has ONE zero, and this is the one place an f32 is written.
 */
export function setWireF32(
  view: DataView,
  offset: number,
  value: number,
  littleEndian: boolean,
): void {
  // `-0 + 0` is `+0`; every other value, NaN included, is unchanged.
  view.setFloat32(offset, value + 0, littleEndian);
}
