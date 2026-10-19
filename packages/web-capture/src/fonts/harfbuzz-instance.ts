/** The raw exports of `harfbuzz-subset.wasm` this module calls (the wasm needs no imports). */
export interface HarfbuzzSubsetExports {
  memory: WebAssembly.Memory;
  malloc(size: number): number;
  free(ptr: number): void;
  __wasm_call_ctors?: () => void;
  hb_blob_create(
    data: number,
    length: number,
    mode: number,
    user: number,
    destroy: number,
  ): number;
  hb_blob_destroy(blob: number): void;
  hb_blob_get_length(blob: number): number;
  hb_blob_get_data(blob: number, length: number): number;
  hb_face_create(blob: number, index: number): number;
  hb_face_destroy(face: number): void;
  hb_face_reference_blob(face: number): number;
  hb_subset_input_create_or_fail(): number;
  hb_subset_input_destroy(input: number): void;
  hb_subset_input_keep_everything(input: number): void;
  hb_subset_input_pin_axis_location(
    input: number,
    face: number,
    tag: number,
    value: number,
  ): number;
  hb_subset_or_fail(face: number, input: number): number;
}

/**
 * Pin the given axes while keeping every glyph, table and the remaining axes: the one harfbuzz
 * call sequence shared by the Node worker and the browser loader.
 *
 * SELF-CONTAINED on purpose — the Node loader serializes it with `toString()` into an eval'd
 * worker, so it must reference nothing outside its own parameters.
 *
 * Returns `null` when the instance is larger than `maxBytes` (it is never copied out); any
 * other failure throws.
 */
export function instanceWithHarfbuzz(
  hb: HarfbuzzSubsetExports,
  bytes: Uint8Array,
  pins: Readonly<Record<string, number>>,
  maxBytes: number,
): Uint8Array | null {
  let blob = 0;
  let face = 0;
  let input = 0;
  let output = 0;
  let resultBlob = 0;
  let ptr = 0;
  try {
    ptr = hb.malloc(bytes.length);
    if (!ptr) throw new Error('Font allocation failed');
    new Uint8Array(hb.memory.buffer, ptr, bytes.length).set(bytes);
    blob = hb.hb_blob_create(ptr, bytes.length, 0, 0, 0);
    hb.free(ptr);
    ptr = 0;
    face = hb.hb_face_create(blob, 0);
    input = hb.hb_subset_input_create_or_fail();
    if (!blob || !face || !input) throw new Error('Font instance input failed');
    hb.hb_subset_input_keep_everything(input);
    for (const [tag, value] of Object.entries(pins)) {
      let code = 0;
      for (let index = 0; index < tag.length; index++)
        code = code * 256 + tag.charCodeAt(index);
      if (!hb.hb_subset_input_pin_axis_location(input, face, code, value))
        throw new Error('Font variation is unavailable');
    }
    output = hb.hb_subset_or_fail(face, input);
    if (!output) throw new Error('Font instancing failed');
    resultBlob = hb.hb_face_reference_blob(output);
    const length = hb.hb_blob_get_length(resultBlob);
    if (!length) throw new Error('Font instancing produced no bytes');
    if (length > maxBytes) return null;
    const start = hb.hb_blob_get_data(resultBlob, 0);
    return new Uint8Array(hb.memory.buffer, start, length).slice();
  } finally {
    if (resultBlob) hb.hb_blob_destroy(resultBlob);
    if (output) hb.hb_face_destroy(output);
    if (input) hb.hb_subset_input_destroy(input);
    if (face) hb.hb_face_destroy(face);
    if (blob) hb.hb_blob_destroy(blob);
    if (ptr) hb.free(ptr);
  }
}
