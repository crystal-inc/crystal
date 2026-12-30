// Lists that outgrow a u16: the points of a line, the outlines of a path, the
// vertices of an outline, the paragraphs of a text and the spans of a paragraph.
// Mirrors `longCounts.test.ts`, which pins the same bytes on the writer's side.

use super::*;
use crate::delta::generated_layout_v2::{
    FILL_RULE_NONZERO, KIND_LINE, KIND_PATH, KIND_RECT, KIND_TEXT, LONG_COUNT, SECTION_BIT_PATH,
    SECTION_BIT_POINTS, SECTION_BIT_TEXT, TEXT_CONTAINER_HEADER_SIZE,
    TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT, TEXT_PARAGRAPH_HEADER_SIZE,
    TEXT_PARAGRAPH_OFFSET_SPANCOUNT,
};
use crate::scene::apply_delta_v2::{apply_delta_v2, DeltaError};
use crate::scene::shapes_pool::ShapesPool;

/// The last count a u16 says by itself, the first that needs a u32, and one more.
const COUNTS: [usize; 3] = [65_534, 65_535, 70_000];

/// `header` with `count` in its u16 at `field`, as `writeCount` leaves it.
fn counted(header: &[u8], field: usize, count: usize) -> Vec<u8> {
    let mut out = header.to_vec();
    if count < LONG_COUNT as usize {
        out[field..field + 2].copy_from_slice(&(count as u16).to_le_bytes());
    } else {
        out[field..field + 2].copy_from_slice(&[0xff, 0xff]);
        out.extend_from_slice(&(count as u32).to_le_bytes());
    }
    out
}

/// A layer holding `section` and a neighbour after it: the neighbour is only read
/// when the section ends where the writer said.
fn page(kind: u8, section_bit: u16, section: &[u8]) -> Result<ShapesPool, DeltaError> {
    let mut buf = Vec::new();
    write_header(&mut buf, 2, true);
    let mut spec = CoreSpec::new(1, 0, kind);
    spec.section_mask = section_bit;
    write_upsert(&mut buf, &spec, section);
    write_upsert(&mut buf, &CoreSpec::new(2, 0, KIND_RECT), &[]);
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buf)?;
    assert!(pool.get(2).is_some());
    Ok(pool)
}

fn corner(i: usize) -> Vec<u8> {
    vertex_bytes(i as f32, 1.0, (0.0, 0.0), (0.0, 0.0), 0, 0)
}

#[test]
fn a_line_keeps_every_point() {
    for count in COUNTS {
        let mut section = counted(&[0, 0, 1, 2], 0, count);
        for i in 0..count {
            section.extend_from_slice(&(i as f32).to_le_bytes());
            section.extend_from_slice(&2f32.to_le_bytes());
        }
        let pool = page(KIND_LINE, SECTION_BIT_POINTS, &section).unwrap();
        let points = &pool.get(1).unwrap().points.as_ref().unwrap().points;
        assert_eq!(points.len(), count);
        assert_eq!(points[count - 1], ((count - 1) as f32, 2.0));
    }
}

#[test]
fn an_outline_keeps_every_vertex() {
    for count in COUNTS {
        let mut section = vec![FILL_RULE_NONZERO, 0, 1, 0];
        section.extend(counted(&[1, 0, 0, 0], 2, count));
        for i in 0..count {
            section.extend(corner(i));
        }
        let pool = page(KIND_PATH, SECTION_BIT_PATH, &section).unwrap();
        let path = pool.get(1).unwrap().path.as_ref().unwrap();
        assert_eq!(path.sub_paths.len(), 1);
        let vertices = &path.sub_paths[0].vertices;
        assert_eq!(vertices.len(), count);
        assert_eq!(vertices[count - 1].x, (count - 1) as f32);
    }
}

#[test]
fn a_path_keeps_every_outline() {
    for count in COUNTS {
        let mut section = counted(&[FILL_RULE_NONZERO, 0, 0, 0], 2, count);
        for i in 0..count {
            section.extend_from_slice(&[0, 0, 1, 0]);
            section.extend(corner(i));
        }
        let pool = page(KIND_PATH, SECTION_BIT_PATH, &section).unwrap();
        let path = pool.get(1).unwrap().path.as_ref().unwrap();
        assert_eq!(path.sub_paths.len(), count);
        assert_eq!(path.sub_paths[count - 1].vertices[0].x, (count - 1) as f32);
    }
}

#[test]
fn a_text_keeps_every_paragraph_and_a_paragraph_every_span() {
    let one = solid_text_section("a", 1, 16.0, 0x0000_00ff, 1);
    let (container, rest) = one.split_at(TEXT_CONTAINER_HEADER_SIZE);
    let paragraph = &rest[..rest.len() - 1]; // without the text at the end
    let (paragraph_header, span) = paragraph.split_at(TEXT_PARAGRAPH_HEADER_SIZE);
    for count in COUNTS {
        let text = vec![b'a'; count];

        let mut lines = counted(container, TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT, count);
        lines.extend(paragraph.repeat(count));
        lines.extend_from_slice(&text);
        let pool = page(KIND_TEXT, SECTION_BIT_TEXT, &lines).unwrap();
        let paragraphs = &pool.get(1).unwrap().text.as_ref().unwrap().paragraphs;
        assert_eq!(paragraphs.len(), count);
        assert_eq!(paragraphs[count - 1].spans[0].text, "a");

        let mut pieces = container.to_vec();
        pieces.extend(counted(
            paragraph_header,
            TEXT_PARAGRAPH_OFFSET_SPANCOUNT,
            count,
        ));
        pieces.extend(span.repeat(count));
        pieces.extend_from_slice(&text);
        let pool = page(KIND_TEXT, SECTION_BIT_TEXT, &pieces).unwrap();
        let paragraphs = &pool.get(1).unwrap().text.as_ref().unwrap().paragraphs;
        assert_eq!(paragraphs.len(), 1);
        assert_eq!(paragraphs[0].spans.len(), count);
    }
}

#[test]
fn a_long_count_without_its_list_is_truncated() {
    let huge = [0xff, 0xff, 0xff, 0xff];
    let one = solid_text_section("a", 1, 16.0, 0x0000_00ff, 1);
    let long = |header: &[u8], field: usize, tail: &[u8]| {
        let mut out = header.to_vec();
        out[field..field + 2].copy_from_slice(&[0xff, 0xff]);
        out.extend_from_slice(tail);
        out
    };
    let container = &one[..TEXT_CONTAINER_HEADER_SIZE];
    for tail in [&huge[..], &huge[..2]] {
        for (kind, bit, section) in [
            (KIND_LINE, SECTION_BIT_POINTS, long(&[0; 4], 0, tail)),
            (KIND_PATH, SECTION_BIT_PATH, long(&[0; 4], 2, tail)),
            (
                KIND_PATH,
                SECTION_BIT_PATH,
                long(&[0, 0, 1, 0, 0, 0, 0, 0], 6, tail),
            ),
            (
                KIND_TEXT,
                SECTION_BIT_TEXT,
                long(container, TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT, tail),
            ),
            (
                KIND_TEXT,
                SECTION_BIT_TEXT,
                long(
                    &one[..TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_HEADER_SIZE],
                    TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_OFFSET_SPANCOUNT,
                    tail,
                ),
            ),
        ] {
            assert_eq!(page(kind, bit, &section).err(), Some(DeltaError::Truncated));
        }
    }
}
