use super::*;
use crate::native_api::blood_callbacks::{invoke, run};

#[derive(Default)]
#[repr(C)]
struct WireFrameHeader {
    offset: u64,
    count: u16,
    has_context: bool,
}

#[repr(C)]
struct WireOperation {
    values: [f32; 6],
    activation: u64,
    intent: u64,
    event_ms: f64,
    primary: u32,
    secondary: u32,
    flags: u32,
    tag: u8,
    has_event_ms: bool,
}

unsafe extern "C" {
    fn crystal_native_frame_header(
        bytes: *const u8,
        len: usize,
        header: *mut WireFrameHeader,
    ) -> i32;
    fn crystal_native_frame_validate_records(records: *const u8, len: usize, count: u16) -> i32;
    fn crystal_native_frame_apply(
        state: u64,
        bytes: *const u8,
        len: usize,
        result: *mut AppliedFrame,
    );
}

pub fn decode_frame(buf: &[u8]) -> Result<DecodedFrameCommit<'_>, i32> {
    let mut header = WireFrameHeader::default();
    // SAFETY: the input lives through the call and header is initialized and disjoint.
    let status = crate::blood::checked(|| unsafe {
        crystal_native_frame_header(buf.as_ptr(), buf.len(), &mut header)
    });
    if status != 0 {
        return Err(status);
    }
    let offset = header.offset as usize;
    let _context = if header.has_context {
        Some(
            decode_compact_frame_context_v2(&buf[FRAME_HEADER_SIZE..offset])
                .map_err(|_| FRAME_ERR_CONTEXT)?,
        )
    } else {
        None
    };
    let records = &buf[offset..];
    // SAFETY: records borrows the entire declared command region.
    let status = crate::blood::checked(|| unsafe {
        crystal_native_frame_validate_records(records.as_ptr(), records.len(), header.count)
    });
    if status != 0 {
        return Err(status);
    }
    Ok(DecodedFrameCommit {
        #[cfg(any(debug_assertions, feature = "input-presentation-probe"))]
        context: _context,
        records: Records::new(buf, offset, header.count as usize),
    })
}

pub(crate) fn apply_validated_frame(state: &mut RenderState, buf: &[u8]) -> AppliedFrame {
    #[cfg(debug_assertions)]
    let _commit_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::FrameCommit,
    );
    #[cfg(debug_assertions)]
    let _records_scope = crate::diagnostics::functions::Scope::enter(
        crate::diagnostics::functions::Function::FrameRecords,
    );
    let mut result = AppliedFrame {
        status: 0,
        visual_changed: false,
    };
    // SAFETY: the queued buffer was validated in full and is immutable.
    // Blood only uses the opaque state handle for synchronous Rust callbacks.
    run(state, |handle| {
        crate::blood::checked(|| unsafe {
            crystal_native_frame_apply(handle, buf.as_ptr(), buf.len(), &mut result)
        })
    });
    result
}

/// Rust owns RenderState and its resources. Blood supplies each decoded
/// operation, in wire order, and owns the frame's accumulated outcome.
#[no_mangle]
unsafe extern "C" fn crystal_native_apply_frame_operation(
    state: u64,
    operation: *const WireOperation,
    blob: *const u8,
    blob_len: usize,
    ids: *const u32,
    ids_len: usize,
    status: *mut i32,
    changed_out: *mut bool,
) -> bool {
    let callback = |state: &mut &mut RenderState| {
        // SAFETY: the synchronous export lends disjoint, live records and buffers.
        let op = unsafe { &*operation };
        let blob = if blob_len == 0 {
            &[]
        } else {
            unsafe { std::slice::from_raw_parts(blob, blob_len) }
        };
        let [x, y, w, h, rotation, skew] = op.values;
        let changed = match op.tag {
            TAG_APPLY_DELTAS => {
                let (code, changed) = state.apply_deltas_with_change(blob);
                unsafe { status.write(code) };
                changed
            }
            TAG_SET_VIEWPORT => state.set_frame_viewport(
                op.values,
                op.activation,
                op.intent,
                op.has_event_ms.then_some(op.event_ms),
            ),
            TAG_SET_CHROME => state.set_chrome(blob),
            TAG_SET_BACKGROUND => state.set_background(op.primary, op.secondary, op.flags as u8),
            TAG_SET_MODIFIER => state.set_modifier(op.primary, x, y),
            TAG_SET_MODIFIER_BOX => {
                state.set_modifier_box(op.primary, x, y, w, h, rotation, skew, op.flags != 0)
            }
            TAG_SET_MODIFIER_CORNER => state.set_modifier_corner(op.primary, [x, y, w, h]),
            TAG_CLEAN_MODIFIERS => state.clean_modifiers(),
            TAG_SET_MODIFIER_GROUP => {
                let ids = if ids_len == 0 {
                    &[]
                } else {
                    unsafe { std::slice::from_raw_parts(ids, ids_len) }
                };
                state.set_modifier_group(ids, x, y)
            }
            TAG_UPDATE_MODIFIER_GROUP => state.update_modifier_group(x, y),
            TAG_SET_PROGRAM_POINTER => state.set_program_pointer(x, y, op.flags),
            _ => unreachable!("Blood sent an unknown validated frame operation"),
        };
        // SAFETY: Blood passes a live, nonaliasing output slot.
        unsafe { changed_out.write(changed) };
        true
    };
    unsafe { invoke(state, callback) }
}
