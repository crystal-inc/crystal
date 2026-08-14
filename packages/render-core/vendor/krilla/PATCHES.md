# Local patches

## Bounded final document serialization

Files: `src/chunk_container.rs`, `src/document.rs`, `src/error.rs`,
`src/serialize.rs`

`SerializeSettings::max_output_bytes` gives the host an optional hard ceiling
for the completed PDF. The finalizer sums collected chunk lengths with checked
arithmetic and rejects an already-oversized document before allocating the
final `Pdf` buffer. Its initial capacity uses a conservative upper bound derived
from the exact chunk bytes, object count, and authored metadata/name bytes:
renumbered tokens, direct catalog/xref syntax, and worst-case string escaping
are each bounded explicitly. The completed byte vector is checked again before
it is returned so later catalog/xref bytes cannot escape the contract.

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
