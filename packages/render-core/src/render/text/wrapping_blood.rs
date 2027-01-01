//! Call-local Skia probes for the Blood wrapping policy. The borrowed paragraph
//! and painted string belong to this call and never escape into Blood state.
use skia_safe::textlayout::Paragraph;

use crate::scene::paint_data::ListStyle;
use crate::text::doc::{TextParagraph, TextWrapStrategy};

use super::{apply_text_case, last_line_words};

struct ParagraphProbe<'a> {
    paragraph: &'a mut Paragraph,
    source: &'a TextParagraph,
    painted: Option<String>,
}

unsafe extern "C" {
    fn crystal_resource_layout_paragraph(
        handle: u64,
        width: f32,
        align: u8,
        strategy: u8,
        plain_paragraph: bool,
    ) -> f32;
}

pub(in super::super) fn layout_paragraph(
    paragraph: &mut Paragraph,
    source: &TextParagraph,
    width: f32,
    max_lines: Option<usize>,
) -> f32 {
    let strategy = match source.wrap_strategy {
        TextWrapStrategy::Wrap => 0,
        TextWrapStrategy::Balance => 1,
        TextWrapStrategy::Pretty => 2,
    };
    let plain = max_lines.is_none()
        && matches!(source.list_style, ListStyle::None)
        && source.list_level == 0
        && source.paragraph_indent == 0.;
    let mut probe = ParagraphProbe {
        paragraph,
        source,
        painted: None,
    };
    let handle = std::ptr::from_mut(&mut probe).expose_provenance() as u64;
    // SAFETY: the probe is borrowed exclusively by synchronous callbacks on
    // this thread. The Blood layout routine holds it only for this call.
    crate::blood::checked(|| unsafe {
        crystal_resource_layout_paragraph(handle, width, source.align.to_byte(), strategy, plain)
    })
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_resource_skia_paragraph_layout(handle: u64, width: f32) {
    let probe = unsafe {
        &mut *std::ptr::with_exposed_provenance_mut::<ParagraphProbe<'_>>(handle as usize)
    };
    probe.paragraph.layout(width);
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_resource_skia_paragraph_metric(handle: u64, query: u8) -> f32 {
    let probe =
        unsafe { &*std::ptr::with_exposed_provenance::<ParagraphProbe<'_>>(handle as usize) };
    match query {
        0 => probe.paragraph.max_intrinsic_width(),
        1 => probe.paragraph.min_intrinsic_width(),
        2 => probe
            .paragraph
            .get_line_metrics()
            .iter()
            .map(|line| line.width as f32)
            .fold(0., f32::max),
        3 => probe.paragraph.max_width(),
        _ => unreachable!("invalid paragraph metric {query}"),
    }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_resource_skia_paragraph_lines(handle: u64) -> u64 {
    let probe =
        unsafe { &*std::ptr::with_exposed_provenance::<ParagraphProbe<'_>>(handle as usize) };
    probe.paragraph.line_number() as u64
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_resource_skia_paragraph_last_words(handle: u64) -> u64 {
    let probe = unsafe {
        &mut *std::ptr::with_exposed_provenance_mut::<ParagraphProbe<'_>>(handle as usize)
    };
    let text = probe.painted.get_or_insert_with(|| {
        probe
            .source
            .spans
            .iter()
            .map(|span| apply_text_case(&span.text, span.text_case).0)
            .collect()
    });
    last_line_words(probe.paragraph, text) as u64
}

#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_resource_paragraph_hard_breaks(handle: u64) -> bool {
    let probe =
        unsafe { &*std::ptr::with_exposed_provenance::<ParagraphProbe<'_>>(handle as usize) };
    probe
        .source
        .spans
        .iter()
        .any(|span| span.text.contains(['\n', '\r']))
}
