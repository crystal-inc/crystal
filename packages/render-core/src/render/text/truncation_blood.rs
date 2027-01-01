//! Collect Skia's measurements once and pass their paragraph spans to Blood.

use super::LaidParagraph;

#[repr(C)]
struct ParagraphLines {
    end: u64,
    gap: f32,
}

#[derive(Default)]
#[repr(C)]
pub(super) struct TruncationPlan {
    pub(super) keep: usize,
    pub(super) last_lines: usize,
}

unsafe extern "C" {
    fn crystal_resource_truncation_plan(
        paragraphs: *const ParagraphLines,
        paragraphs_len: usize,
        heights: *const f32,
        heights_len: usize,
        box_h: f32,
        max_lines: u64,
        out: *mut TruncationPlan,
    );
}

pub(super) fn plan(
    paragraphs: &[LaidParagraph],
    box_h: f32,
    max_lines: Option<u32>,
) -> TruncationPlan {
    let mut heights = Vec::new();
    let mut spans = Vec::with_capacity(paragraphs.len());
    for paragraph in paragraphs {
        heights.extend(
            paragraph
                .paragraph
                .get_line_metrics()
                .into_iter()
                .enumerate()
                .map(|(index, line)| {
                    paragraph
                        .fractional
                        .as_ref()
                        .map_or(line.height as f32, |fractional| {
                            fractional.lines[index].height
                        })
                }),
        );
        spans.push(ParagraphLines {
            end: heights.len() as u64,
            gap: paragraph.gap_above,
        });
    }
    let mut plan = TruncationPlan::default();
    crate::blood::checked(|| unsafe {
        crystal_resource_truncation_plan(
            spans.as_ptr(),
            spans.len(),
            heights.as_ptr(),
            heights.len(),
            box_h,
            max_lines.map_or(u64::MAX, u64::from),
            &mut plan,
        )
    });
    plan
}
