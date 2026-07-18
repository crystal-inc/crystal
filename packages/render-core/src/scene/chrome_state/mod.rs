// Rust chrome mirror: a Skia-free POJO snapshot of the editor chrome (selection
// boxes + handles, snap guides, marquee, hover outline, container labels, remote
// cursors), decoded from the dedicated per-frame chrome wire channel. The 7a.3
// chrome pass draws this; render-core never mutates it.
//
// The chrome channel is a SEPARATE buffer from the scene delta (no `sectionBit`,
// not a node section). It is pushed each frame the chrome changes and is sized
// O(selection), not O(scene). All coords are WORLD-space — the chrome pass
// projects to screen at draw time.
//
// WIRE ORDER (the encoder/decoder contract, mirrored from delta-v2.json's
// chromeLayout `_comment`): chromeHeader, then `selectionCount` selectionRecords,
// `snapLineCount` snapLineRecords, marqueeRect IF `flags.hasMarquee`, hoverRect
// IF `flags.hasHover`, `labelCount` labelRecords, `cursorCount` cursorRecords,
// `cornerHandleCount` cornerHandleRecords, `pathVertexCount` pathVertexRecords,
// `measureLineCount` measureLineRecords, `remoteSelectionCount`
// remoteSelectionRecords, `penGuideCount` penGuideRecords, `layoutGridCount`
// layoutGridRecords, then ONE trailing UTF-8 blob holding each label's text then
// each cursor's name in record order (each slice = its `textByteLen` /
// `nameByteLen`). Corner-handle, path-vertex, measure-line, remote-selection,
// pen-guide, and layout-grid records carry NO blob content (they precede the
// blob; layout grids are APPENDED last, so every earlier position is unchanged).
//
// Decode is fail-fast: any out-of-bounds read returns `DeltaError::Truncated`
// (the same bounds-checked `Cursor` the scene delta reader uses). Invalid UTF-8
// in the trailing blob is also `Truncated` (a malformed buffer, not a panic).

mod decode;
mod types;

#[cfg(test)]
mod tests;

pub use decode::decode_chrome;
pub use types::*;
