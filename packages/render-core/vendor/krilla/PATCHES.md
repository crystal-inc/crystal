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

Files: `src/graphics/image.rs`, `src/serialize.rs`

Krilla 0.8.2 eagerly compresses `CustomImage` color and alpha channels through
flate2/miniz. On `wasm32-unknown-emscripten`, valid larger effect-island buffers
can corrupt the allocator and trap with `memory access out of bounds` before PDF
serialization returns.

Only on Emscripten, and only for the two raw channels supplied through
`Image::from_custom`, this patch writes a valid zlib stream containing stored
(uncompressed) DEFLATE blocks plus an Adler-32 checksum. Native targets and all
other Krilla compression sites are unchanged. Tests round-trip empty and
multi-block streams through flate2's decoder.

## Collision-safe custom-image identity

File: `src/graphics/image.rs`

Upstream reduces a `CustomImage` to a 128-bit SipHash and also uses that digest
as equality, so a final digest collision can alias distinct pixel payloads in
the document resource cache. Custom images now retain a type-erased exact
identity and compare it after the digest fast path. The public custom-image
contract therefore requires `Eq`; the serializer's image cache retains the
exact `Image` key so `HashMap` resolves a final digest collision through that
equality. Encoded upstream image formats retain their existing identity
behavior. A forced final-SipHash collision test serializes two different custom
pixel channels into one document and proves both image objects remain distinct.
