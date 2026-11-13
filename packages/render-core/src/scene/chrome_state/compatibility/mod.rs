//! Consume retired optional chrome records without retaining presentation state.
//! Their historical flag and byte count remain part of the shipped binary framing.
use crate::delta::generated_layout_v2::{
    CHROME_FOCUS_DIM_RECORD_SIZE, CHROME_HEADER_FLAG_HAS_FOCUS_DIM,
};
use crate::scene::apply_delta_v2::{Cursor, DeltaError};

pub(super) fn skip_retired_overlay(cursor: &mut Cursor<'_>, flags: u16) -> Result<(), DeltaError> {
    if flags & CHROME_HEADER_FLAG_HAS_FOCUS_DIM != 0 {
        cursor.take(CHROME_FOCUS_DIM_RECORD_SIZE)?;
    }
    Ok(())
}
