//! Expose Skia's laid-out line metrics for one paragraph at a time. Blood
//! decides the height cut and which paragraph, if any, needs an ellipsis.
use super::LaidParagraph;

struct TruncationProbe<'a> {
    paragraphs: &'a [LaidParagraph],
    heights: Vec<f32>,
}

#[derive(Default)]
#[repr(C)]
pub(super) struct TruncationPlan {
    pub(super) keep: usize,
    pub(super) last_lines: usize,
}

unsafe extern "C" {
    fn crystal_resource_truncation_plan(
        handle: u64,
        paragraphs: usize,
        box_h: f32,
        max_lines: usize,
        out: *mut TruncationPlan,
    );
}

pub(super) fn plan(
    paragraphs: &[LaidParagraph],
    box_h: f32,
    max_lines: Option<u32>,
) -> TruncationPlan {
    let mut probe = TruncationProbe {
        paragraphs,
        heights: Vec::new(),
    };
    let handle = std::ptr::from_mut(&mut probe).expose_provenance() as u64;
    let mut plan = TruncationPlan::default();
    // SAFETY: the measurement service borrows the probe synchronously on this
    // thread. Neither the probe nor any paragraph reference is retained.
    crate::blood::checked(|| unsafe {
        crystal_resource_truncation_plan(
            handle,
            paragraphs.len(),
            box_h,
            max_lines.map_or(usize::MAX, |lines| lines as usize),
            &mut plan,
        )
    });
    plan
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_resource_truncation_gap(handle: u64, paragraph: usize) -> f32 {
    let probe =
        unsafe { &*std::ptr::with_exposed_provenance::<TruncationProbe<'_>>(handle as usize) };
    probe.paragraphs[paragraph].gap_above
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_resource_truncation_lines(
    handle: u64,
    paragraph: usize,
    need_heights: bool,
) -> usize {
    let probe = unsafe {
        &mut *std::ptr::with_exposed_provenance_mut::<TruncationProbe<'_>>(handle as usize)
    };
    let paragraph = &probe.paragraphs[paragraph];
    let lines = paragraph.paragraph.get_line_metrics();
    let count = lines.len();
    if need_heights {
        probe.heights.clear();
        probe
            .heights
            .extend(lines.into_iter().enumerate().map(|(index, line)| {
                paragraph
                    .fractional
                    .as_ref()
                    .map_or(line.height as f32, |fractional| {
                        fractional.lines[index].height
                    })
            }));
    }
    count
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_resource_truncation_line_height(handle: u64, line: usize) -> f32 {
    let probe =
        unsafe { &*std::ptr::with_exposed_provenance::<TruncationProbe<'_>>(handle as usize) };
    probe.heights[line]
}
