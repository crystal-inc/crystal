use super::types::{
    ChromeBox, ChromeContourVertex, ChromeLabel, ChromeLabelAlign, ChromeLabelPill,
};
use crate::delta::generated_layout_v2::{
    CHROME_HOVER_VERTEX_RECORD_SIZE, CHROME_LABEL_ALIGN_CENTER, CHROME_LABEL_ALIGN_END,
};
use crate::scene::apply_delta_v2::{Cursor, DeltaError};

#[derive(Default)]
#[repr(C)]
struct LabelRecord {
    anchor_x: f32,
    anchor_y: f32,
    tangent_x: f32,
    tangent_y: f32,
    normal_x: f32,
    normal_y: f32,
    gap: f32,
    font_size: f32,
    color: u32,
    pill_background: u32,
    pill_border: u32,
    pill_pad_x: f32,
    pill_pad_y: f32,
    pill_radius: f32,
    byte_len: u16,
    align: u8,
    fit_based_visibility: bool,
    has_pill: bool,
    usable: bool,
}

unsafe extern "C" {
    fn crystal_scene_chrome_box(
        bytes: *const u8,
        len: usize,
        offsets: *const u64,
        offset_count: usize,
        out: *mut ChromeBox,
    );
    fn crystal_scene_chrome_contour(
        bytes: *const u8,
        len: usize,
        out: *mut ChromeContourVertex,
        vertex_count: usize,
    ) -> bool;
    fn crystal_scene_chrome_label(bytes: *const u8, len: usize, out: *mut LabelRecord);
}

#[allow(clippy::too_many_arguments)]
pub(super) fn read_box(
    buf: &[u8],
    base: usize,
    off_x: usize,
    off_y: usize,
    off_w: usize,
    off_h: usize,
    off_rotation: Option<usize>,
    off_skew: Option<usize>,
) -> ChromeBox {
    let offsets = [
        (base + off_x) as u64,
        (base + off_y) as u64,
        (base + off_w) as u64,
        (base + off_h) as u64,
        off_rotation.map_or(u64::MAX, |off| (base + off) as u64),
        off_skew.map_or(u64::MAX, |off| (base + off) as u64),
    ];
    let mut result = ChromeBox::default();
    // SAFETY: the decoder has already bounded the complete record, and the
    // initialized output is disjoint from both immutable input slices.
    crate::blood::checked(|| unsafe {
        crystal_scene_chrome_box(
            buf.as_ptr(),
            buf.len(),
            offsets.as_ptr(),
            offsets.len(),
            &mut result,
        )
    });
    result
}

pub(super) fn read_contour(
    c: &mut Cursor<'_>,
    count: usize,
) -> Result<Vec<ChromeContourVertex>, DeltaError> {
    let bytes = c.take(count * CHROME_HOVER_VERTEX_RECORD_SIZE)?;
    let mut vertices = vec![ChromeContourVertex::default(); count];
    // SAFETY: bytes holds count complete wire records, and vertices is a
    // disjoint C-layout output slice of count initialized records.
    let usable = crate::blood::checked(|| unsafe {
        crystal_scene_chrome_contour(
            bytes.as_ptr(),
            bytes.len(),
            vertices.as_mut_ptr(),
            vertices.len(),
        )
    });
    if !usable {
        vertices.clear();
    }
    Ok(vertices)
}

pub(super) fn decode_label(bytes: &[u8]) -> (Option<ChromeLabel>, usize) {
    let mut wire = LabelRecord::default();
    // SAFETY: bytes is a complete label record, with a separate initialized output.
    crate::blood::checked(|| unsafe {
        crystal_scene_chrome_label(bytes.as_ptr(), bytes.len(), &mut wire)
    });
    let label = wire.usable.then(|| ChromeLabel {
        anchor_x: wire.anchor_x,
        anchor_y: wire.anchor_y,
        tangent_x: wire.tangent_x,
        tangent_y: wire.tangent_y,
        normal_x: wire.normal_x,
        normal_y: wire.normal_y,
        gap_px: wire.gap,
        font_size: wire.font_size,
        color: wire.color,
        align: match wire.align {
            CHROME_LABEL_ALIGN_CENTER => ChromeLabelAlign::Center,
            CHROME_LABEL_ALIGN_END => ChromeLabelAlign::End,
            _ => ChromeLabelAlign::Start,
        },
        text: String::new(),
        fit_based_visibility: wire.fit_based_visibility,
        pill: wire.has_pill.then_some(ChromeLabelPill {
            background: wire.pill_background,
            border: wire.pill_border,
            pad_x: wire.pill_pad_x,
            pad_y: wire.pill_pad_y,
            radius: wire.pill_radius,
        }),
    });
    (label, wire.byte_len as usize)
}
