// Bounds-checked primitive readers shared across the decoders: the sequential
// `Cursor` (also reused by the chrome channel decoder), the fixed-offset
// unaligned `*_at` helpers over a size-checked CORE block, and the `blend_mode`
// enum-drift guard.

use super::error::DeltaError;
#[cfg(not(feature = "blood"))]
use crate::delta::generated_layout_v2::LONG_COUNT;
#[cfg(not(feature = "blood"))]
use crate::scene::paint_data::BlendMode;

/// Bounds-checked sequential reader over one record body. Every primitive read
/// goes through `take`, so an overrun is always `Err(Truncated)`, never a
/// panic. Multi-byte values are read via `from_le_bytes` on byte slices (the
/// buffer has no alignment guarantees, never transmute/cast).
///
/// `pub(crate)` so the chrome channel decoder (`scene::chrome_state`) reuses the
/// same bounds-checked reader instead of duplicating it. The fields are
/// `pub(super)` so the sibling decoders inside this folder (`parse_text` slices
/// the trailing blob off `buf`; `parse_upsert` and the driver check `pos`
/// against `body_end`) read them directly: the chrome decoder, which lives
/// outside this module, only ever uses the methods below.
pub(crate) struct Cursor<'a> {
    pub(super) buf: &'a [u8],
    pub(super) pos: usize,
    pub(super) end: usize,
}

impl<'a> Cursor<'a> {
    pub(crate) fn new(buf: &'a [u8], pos: usize, end: usize) -> Self {
        Self { buf, pos, end }
    }

    pub(crate) fn take(&mut self, n: usize) -> Result<&'a [u8], DeltaError> {
        if self.end - self.pos < n {
            return Err(DeltaError::Truncated);
        }
        let slice = &self.buf[self.pos..self.pos + n];
        self.pos += n;
        Ok(slice)
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn u8(&mut self) -> Result<u8, DeltaError> {
        Ok(self.take(1)?[0])
    }

    pub(crate) fn u16(&mut self) -> Result<u16, DeltaError> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn u32(&mut self) -> Result<u32, DeltaError> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn f32(&mut self) -> Result<f32, DeltaError> {
        let b = self.take(4)?;
        Ok(f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub(crate) fn skip(&mut self, n: usize) -> Result<(), DeltaError> {
        self.take(n).map(|_| ())
    }

    /// The length of a list whose u16 count field said `field`: itself, or the u32
    /// after the header, where the cursor stands, when the field is `LONG_COUNT`.
    #[cfg(not(feature = "blood"))]
    pub(super) fn list_len(&mut self, field: u16) -> Result<usize, DeltaError> {
        if field < LONG_COUNT {
            Ok(field as usize)
        } else {
            Ok(self.u32()? as usize)
        }
    }

    pub(crate) fn remaining(&self) -> usize {
        self.end - self.pos
    }
}

/// Unaligned LE reads at fixed offsets within the (size-checked) CORE block.
#[cfg(any(test, not(feature = "blood")))]
pub(super) fn u16_at(core: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([core[off], core[off + 1]])
}

#[cfg(any(test, not(feature = "blood")))]
pub(super) fn u32_at(core: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([core[off], core[off + 1], core[off + 2], core[off + 3]])
}

#[cfg(not(feature = "blood"))]
pub(super) fn i32_at(core: &[u8], off: usize) -> i32 {
    i32::from_le_bytes([core[off], core[off + 1], core[off + 2], core[off + 3]])
}

#[cfg(any(test, not(feature = "blood")))]
pub(super) fn f32_at(core: &[u8], off: usize) -> f32 {
    f32::from_le_bytes([core[off], core[off + 1], core[off + 2], core[off + 3]])
}

#[cfg(not(feature = "blood"))]
pub(super) fn blend_mode(byte: u8) -> Result<BlendMode, DeltaError> {
    BlendMode::from_byte(byte).ok_or(DeltaError::UnknownKind(byte))
}
