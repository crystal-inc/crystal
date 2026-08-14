# Local patches

## Emscripten custom-image channel encoding

File: `src/graphics/image.rs`

Krilla 0.8.2 eagerly compresses `CustomImage` color and alpha channels through
flate2/miniz. On `wasm32-unknown-emscripten`, valid larger effect-island buffers
can corrupt the allocator and trap with `memory access out of bounds` before PDF
serialization returns.

Only on Emscripten, and only for the two raw channels supplied through
`Image::from_custom`, this patch writes a valid zlib stream containing stored
(uncompressed) DEFLATE blocks plus an Adler-32 checksum. Native targets and all
other Krilla compression sites are unchanged. Tests round-trip empty and
multi-block streams through flate2's decoder.
