// Fuzz / property-based safety net over the v2 delta reader
// (`src/scene/apply_delta_v2.rs`) — render-core-audit task A3/B
// (docs/render-core-audit/00-podsumowanie-i-plan.md). Pins the FIXED
// contract for P0 #12 (usize overflow in `parse_text` on wasm32) and #13
// (parent-link cycles hang `ShapesPool::remove` / wedge the tile re-indexer):
//
//   1. `apply_delta_v2` never panics on ANY input — malformed input is always
//      `Err`, never a crash. (arbitrary bytes + mutated-valid-buffer fuzzing)
//   2. Every successful apply leaves `ShapesPool` internally consistent
//      (`by_parent` in lockstep with each node's `parent`).
//   3. A cyclic parent-link UPSERT (self-parent, A→B→A — same-buffer OR
//      assembled across two separate buffers) is REJECTED at the wire
//      boundary with `Err(DeltaError::ParentCycle)` — `would_create_parent_
//      cycle` in `ShapesPool`, checked before every UPSERT lands. This is the
//      PRIMARY defense (P0 #13 fix a); `ShapesPool::remove`'s visited-set is
//      a defense-in-depth backstop (fix b) exercised directly against a pool
//      seeded via `ShapesPool::upsert` (bypassing the wire guard) — see the
//      watchdog section below, now GREEN.
//
// No production code changes here — tests + one dev-dependency (`proptest`,
// added to Cargo.toml) only.
//
// No `#[cfg(feature = "metal")]` anywhere in this file — pure CPU, runs on
// every platform (`cargo test --test delta_fuzz`, no `--features metal`
// needed).

#[path = "support/text_fixture.rs"]
mod text_fixture;

use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use proptest::prelude::*;

use render_core::delta::generated_layout_v2::{
    BLEND_MULTIPLY, BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION,
    EFFECT_DROP_SHADOW, EFFECT_PROGRAM, FILL_RULE_EVENODD, HANDLE_FLAG_OUT, HEADER_FLAG_BULK,
    HEADER_SIZE, IMAGE_FIT_COVER, KIND_ELLIPSE, KIND_FRAME, KIND_IMAGE, KIND_LINE, KIND_PATH,
    KIND_RECT, KIND_TEXT, OFFSET_BLENDMODE, OFFSET_CORNERRADIUS, OFFSET_CORNERSMOOTHING,
    OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT, OFFSET_ROTATION,
    OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_REMOVE, OP_REORDER, OP_UPSERT,
    PAINT_PROGRAM, PAINT_SOLID, RECORD_TAG_V2_SIZE, REMOVE_SIZE, SECTION_BIT_EFFECTS,
    SECTION_BIT_FILLS, SECTION_BIT_IMAGE, SECTION_BIT_PATH, SECTION_BIT_POINTS,
    SECTION_BIT_STROKES, SECTION_BIT_TEXT, STROKE_POSITION_INSIDE, UPSERT_CORE_SIZE,
    VERTEX_MIRRORED, VERTEX_STRAIGHT,
};
use render_core::scene::{apply_delta_v2, AppliedDelta, DeltaError, Kind, Shape, ShapesPool};

// ============================================================================
// Section 1 — v2 buffer builders.
//
// `write_header` through `buffer_frame_three_children` below are copied
// (not re-derived) from `src/scene/apply_delta_v2.rs`'s `#[cfg(test)] mod
// tests` block (as of commit history around a4cdcb02). Those helpers are
// private to that module, so an external `tests/*.rs` integration test can't
// import them directly — this crate has no "test-support" subcrate to share
// them from, so duplication is the least-bad option. Keep this section in
// sync by hand if the wire format (schema/delta-v2.json) changes; a mismatch
// will surface immediately as spurious `Err`s below since both sides are
// exercised against the SAME `generated_layout_v2` constants.
//
// `text_section_one_span` at the end of this section has NO upstream
// equivalent (the inline tests never build a TEXT section) — written fresh
// from the `TEXT_*` offsets in `generated_layout_v2.rs` for the #12
// regression case.
// ============================================================================

/// Write a 12-byte v2 header. `bulk` sets the BULK flag.
fn write_header(buf: &mut Vec<u8>, count: u32, bulk: bool) {
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&count.to_le_bytes());
    let flags: u16 = if bulk { HEADER_FLAG_BULK } else { 0 };
    buf.extend_from_slice(&flags.to_le_bytes());
    debug_assert_eq!(buf.len(), HEADER_SIZE);
}

/// Append one 8-byte record tag (op u8 + pad u8x3 + bodyLen u32).
fn write_tag(buf: &mut Vec<u8>, op: u8, body_len: u32) {
    buf.push(op);
    buf.extend_from_slice(&[0u8; 3]);
    buf.extend_from_slice(&body_len.to_le_bytes());
}

/// Spec for one UPSERT CORE block. Geometry left settable; pads zero.
struct CoreSpec {
    id: u32,
    parent: u32,
    kind: u8,
    flags: u8,
    blend: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    rotation: f32,
    opacity: f32,
    corner_radius: [f32; 4],
    corner_smoothing: f32,
    section_mask: u16,
}

impl CoreSpec {
    fn new(id: u32, parent: u32, kind: u8) -> Self {
        Self {
            id,
            parent,
            kind,
            flags: CORE_FLAG_VISIBLE,
            blend: BLEND_NORMAL,
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
            rotation: 0.0,
            opacity: 1.0,
            corner_radius: [0.0; 4],
            corner_smoothing: 0.0,
            section_mask: 0,
        }
    }
}

/// Build the fixed schema-generated CORE block via generated offsets.
fn core_bytes(spec: &CoreSpec) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&spec.id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&spec.parent.to_le_bytes());
    core[OFFSET_KIND] = spec.kind;
    core[OFFSET_FLAGS] = spec.flags;
    core[OFFSET_BLENDMODE] = spec.blend;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&spec.x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&spec.y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&spec.w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&spec.h.to_le_bytes());
    core[OFFSET_ROTATION..OFFSET_ROTATION + 4].copy_from_slice(&spec.rotation.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&spec.opacity.to_le_bytes());
    for (i, r) in spec.corner_radius.iter().enumerate() {
        let off = OFFSET_CORNERRADIUS + i * 4;
        core[off..off + 4].copy_from_slice(&r.to_le_bytes());
    }
    core[OFFSET_CORNERSMOOTHING..OFFSET_CORNERSMOOTHING + 4]
        .copy_from_slice(&spec.corner_smoothing.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&spec.section_mask.to_le_bytes());
    core
}

/// Append a full UPSERT record (tag + CORE + raw section bytes).
fn write_upsert(buf: &mut Vec<u8>, spec: &CoreSpec, sections: &[u8]) {
    write_tag(buf, OP_UPSERT, (UPSERT_CORE_SIZE + sections.len()) as u32);
    buf.extend_from_slice(&core_bytes(spec));
    buf.extend_from_slice(sections);
}

fn write_remove(buf: &mut Vec<u8>, id: u32) {
    write_tag(buf, OP_REMOVE, REMOVE_SIZE as u32);
    buf.extend_from_slice(&id.to_le_bytes());
}

fn write_reorder(buf: &mut Vec<u8>, parent: u32, ids: &[u32]) {
    write_tag(buf, OP_REORDER, (8 + ids.len() * 4) as u32);
    buf.extend_from_slice(&parent.to_le_bytes());
    buf.extend_from_slice(&(ids.len() as u32).to_le_bytes());
    for id in ids {
        buf.extend_from_slice(&id.to_le_bytes());
    }
}

/// One FILL item with a solid paint (8 B header + 5 B paint).
fn fill_solid_bytes(visible: bool, blend: u8, opacity: f32, rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.push(u8::from(visible));
    b.push(blend);
    b.extend_from_slice(&[0u8; 2]); // pad
    b.extend_from_slice(&opacity.to_le_bytes());
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

/// A whole FILLS section: count u16 + items.
fn fills_section(items: &[Vec<u8>]) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&(items.len() as u16).to_le_bytes());
    for item in items {
        b.extend_from_slice(item);
    }
    b
}

/// A whole STROKES section with one inside-aligned solid stroke (v2 20-byte
/// header: … + cap u8 + phase f32 + dashCount u16 + pad u16 + intervals).
fn strokes_section_one_solid(width: f32, opacity: f32, rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes());
    b.push(1); // visible
    b.push(BLEND_MULTIPLY);
    b.push(STROKE_POSITION_INSIDE);
    b.push(0); // cap (butt)
    b.extend_from_slice(&opacity.to_le_bytes());
    b.extend_from_slice(&width.to_le_bytes());
    b.extend_from_slice(&0f32.to_le_bytes()); // dash phase
    b.extend_from_slice(&0u16.to_le_bytes()); // dashCount 0 → solid
    b.extend_from_slice(&0u16.to_le_bytes()); // pad
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

/// A whole EFFECTS section with one drop shadow.
fn effects_section_one_shadow(rgba: u32, ox: f32, oy: f32, radius: f32, spread: f32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes());
    b.push(EFFECT_DROP_SHADOW);
    b.push(1); // visible
    b.push(BLEND_NORMAL); // blendMode @2
    b.push(0); // pad @3
    b.extend_from_slice(&rgba.to_le_bytes());
    b.extend_from_slice(&ox.to_le_bytes());
    b.extend_from_slice(&oy.to_le_bytes());
    b.extend_from_slice(&radius.to_le_bytes());
    b.extend_from_slice(&spread.to_le_bytes());
    b
}

/// A whole POINTS section.
fn points_section(points: &[(f32, f32)], start: u8, end: u8) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&(points.len() as u16).to_le_bytes());
    b.push(start);
    b.push(end);
    for (x, y) in points {
        b.extend_from_slice(&x.to_le_bytes());
        b.extend_from_slice(&y.to_le_bytes());
    }
    b
}

/// One 28-byte PATH vertex.
fn vertex_bytes(
    x: f32,
    y: f32,
    h_in: (f32, f32),
    h_out: (f32, f32),
    vertex_type: u8,
    handle_flags: u8,
) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&x.to_le_bytes());
    b.extend_from_slice(&y.to_le_bytes());
    b.extend_from_slice(&h_in.0.to_le_bytes());
    b.extend_from_slice(&h_in.1.to_le_bytes());
    b.extend_from_slice(&h_out.0.to_le_bytes());
    b.extend_from_slice(&h_out.1.to_le_bytes());
    b.push(vertex_type);
    b.push(handle_flags);
    b.extend_from_slice(&[0u8; 2]); // pad
    b
}

/// A whole PATH section with one sub-path.
fn path_section(fill_rule: u8, closed: bool, vertices: &[Vec<u8>]) -> Vec<u8> {
    let mut b = Vec::new();
    b.push(fill_rule);
    b.push(0); // pad
    b.extend_from_slice(&1u16.to_le_bytes()); // subPathCount
    b.push(u8::from(closed));
    b.push(0); // pad
    b.extend_from_slice(&(vertices.len() as u16).to_le_bytes());
    for v in vertices {
        b.extend_from_slice(v);
    }
    b
}

/// A whole IMAGE section (8 B).
fn image_section(asset_id: u32, fit: u8) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&asset_id.to_le_bytes());
    b.push(fit);
    b.extend_from_slice(&[0u8; 3]); // pad
    b
}

/// BULK buffer: ellipse id=1 at root with TWO solid fills.
fn buffer_ellipse_two_fills() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_ELLIPSE);
    spec.section_mask = SECTION_BIT_FILLS;
    let sections = fills_section(&[
        fill_solid_bytes(true, BLEND_NORMAL, 0.5, 0xFF000080),
        fill_solid_bytes(true, BLEND_MULTIPLY, 1.0, 0x00FF00FF),
    ]);
    write_upsert(&mut buf, &spec, &sections);
    buf
}

/// BULK buffer: frame id=1 with three rect children 2, 3, 4 (in order).
fn buffer_frame_three_children() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 4, true);
    write_upsert(&mut buf, &CoreSpec::new(1, 0, KIND_FRAME), &[]);
    for id in 2..=4 {
        write_upsert(&mut buf, &CoreSpec::new(id, 1, KIND_RECT), &[]);
    }
    buf
}

/// A single UPSERT with every non-TEXT variable section populated — mirrors
/// `full_section_record_round_trips_all_fields` in the source test module,
/// trimmed to FILLS + STROKES + EFFECTS + POINTS (skips PATH/IMAGE, covered
/// by their own dedicated base buffers below).
fn buffer_line_all_paint_sections() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(7, 0, KIND_LINE);
    spec.x = 1.5;
    spec.y = -2.5;
    spec.w = 100.0;
    spec.h = 50.0;
    spec.rotation = 45.0;
    spec.opacity = 0.75;
    spec.corner_radius = [1.0, 2.0, 3.0, 4.0];
    spec.corner_smoothing = 0.6;
    spec.section_mask =
        SECTION_BIT_FILLS | SECTION_BIT_STROKES | SECTION_BIT_EFFECTS | SECTION_BIT_POINTS;
    let mut sections = Vec::new();
    sections.extend_from_slice(&fills_section(&[fill_solid_bytes(
        true,
        BLEND_NORMAL,
        0.9,
        0x336699FF,
    )]));
    sections.extend_from_slice(&strokes_section_one_solid(2.5, 0.8, 0x000000FF));
    sections.extend_from_slice(&effects_section_one_shadow(0x00000080, 3.0, 4.0, 8.0, 1.0));
    sections.extend_from_slice(&points_section(&[(0.0, 0.0), (100.0, 50.0)], 0, 0));
    write_upsert(&mut buf, &spec, &sections);
    buf
}

/// A single UPSERT with a program fill (3 knobs) and a program effect (2 knobs).
fn buffer_program_fill_and_effect() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_RECT);
    spec.section_mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    let payload = |wire_id: u32, floats: &[f32]| {
        let mut b = Vec::new();
        b.extend_from_slice(&wire_id.to_le_bytes());
        b.extend_from_slice(&(floats.len() as u16).to_le_bytes());
        b.extend_from_slice(&[0u8; 2]);
        for f in floats {
            b.extend_from_slice(&f.to_le_bytes());
        }
        b
    };
    let mut fill = vec![1, BLEND_NORMAL, 0, 0];
    fill.extend_from_slice(&1.0f32.to_le_bytes());
    fill.push(PAINT_PROGRAM);
    fill.extend_from_slice(&payload(3, &[0.5, 1.5, -2.0]));
    let mut sections = fills_section(&[fill]);
    sections.extend_from_slice(&1u16.to_le_bytes());
    sections.extend_from_slice(&[EFFECT_PROGRAM, 1, BLEND_NORMAL, 0]);
    sections.extend_from_slice(&[0u8; 20]);
    sections.extend_from_slice(&payload(4, &[8.0, 0.25]));
    write_upsert(&mut buf, &spec, &sections);
    buf
}

/// A single UPSERT with a two-vertex PATH section (mixed handle flags).
fn buffer_path_two_vertices() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_PATH);
    spec.section_mask = SECTION_BIT_PATH;
    let sections = path_section(
        FILL_RULE_EVENODD,
        true,
        &[
            vertex_bytes(
                10.0,
                20.0,
                (7.0, 8.0),
                (1.0, 2.0),
                VERTEX_MIRRORED,
                HANDLE_FLAG_OUT,
            ),
            vertex_bytes(30.0, 40.0, (0.0, 0.0), (0.0, 0.0), VERTEX_STRAIGHT, 0),
        ],
    );
    write_upsert(&mut buf, &spec, &sections);
    buf
}

/// A single UPSERT with an IMAGE section.
fn buffer_image() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_IMAGE);
    spec.section_mask = SECTION_BIT_IMAGE;
    write_upsert(&mut buf, &spec, &image_section(42, IMAGE_FIT_COVER));
    buf
}

/// A REORDER-only buffer, meant to be applied AFTER `buffer_frame_three_children`
/// (used by the sequential-apply property, not as a standalone base buffer —
/// on a fresh pool this correctly returns `Err(BadReorder)`, which is itself
/// useful mutation-fuzz coverage of the REORDER path).
fn buffer_reorder_frame_children() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, false);
    write_reorder(&mut buf, 1, &[4, 2, 3]);
    buf
}

/// Use the shared valid TEXT fixture, then overwrite only the declared text
/// length. Keeping that length independent of the actual blob preserves the
/// overflow/truncation regression cases below.
fn text_section_one_span(declared_len: u32, blob: &[u8]) -> Vec<u8> {
    use render_core::delta::generated_layout_v2::{
        TEXT_CONTAINER_HEADER_SIZE, TEXT_PARAGRAPH_HEADER_SIZE, TEXT_SPAN_OFFSET_BYTELEN,
    };
    let mut section = text_fixture::solid_text_section(blob, 1, 16.0, 0x000000ff, 1);
    let byte_len =
        TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_HEADER_SIZE + TEXT_SPAN_OFFSET_BYTELEN;
    // Preserve the adversarial length independently of the actual blob bytes.
    section[byte_len..byte_len + 4].copy_from_slice(&declared_len.to_le_bytes());
    section
}

/// A single UPSERT with a normal, well-formed TEXT section ("hi").
fn buffer_text_normal() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    let mut spec = CoreSpec::new(1, 0, KIND_TEXT);
    spec.section_mask = SECTION_BIT_TEXT;
    let blob = b"hi";
    let sections = text_section_one_span(blob.len() as u32, blob);
    write_upsert(&mut buf, &spec, &sections);
    buf
}

// ============================================================================
// Section 2 — shared helpers: pool invariants + hang watchdog.
// ============================================================================

/// Structural consistency check over `ShapesPool`'s PUBLIC surface only (no
/// access to the private `by_parent` field — `ids()` / `get()` /
/// `children_of()` are all that's needed): every live id must appear in its
/// own parent's child list exactly once. Forward references (a child whose
/// parent id was never itself upserted) are legal per the documented
/// contract and NOT flagged here — `children_of` on an unresolved parent id
/// still returns the child list (the `by_parent` entry is created eagerly on
/// `upsert`, independent of whether the parent shape itself exists).
fn assert_pool_invariants(pool: &ShapesPool) {
    for id in pool.ids() {
        let shape = pool
            .get(id)
            .unwrap_or_else(|| panic!("id {id} from ids() has no get()"));
        assert_eq!(shape.id, id, "shape.id must equal its own pool key");
        let siblings = pool.children_of(shape.parent);
        assert!(
            siblings.iter().filter(|&&c| c == id).count() == 1,
            "id {id} must appear EXACTLY once in children_of(parent={}); got {siblings:?}",
            shape.parent
        );
    }
}

/// Run `f` on a background thread and fail the test if it hasn't finished
/// within `timeout` — the "does this call ever come back" contract for the
/// parent-link-cycle cases (P0 #13). Now a REGRESSION guard: `ShapesPool::
/// remove`'s visited-set (the fix-b defense-in-depth backstop) makes every
/// case below return promptly; this watchdog stays in place so a future
/// change that reintroduces the unguarded DFS fails LOUD (a hang) instead of
/// quietly regressing.
///
/// Calibration note: empirically probed on this machine before picking a
/// number (a throwaway `examples/hang_probe.rs`, since deleted) — the
/// self-parent `remove()` case was STILL RUNNING at every 500 ms sample up to
/// 4 s pre-fix (never returned), and its background memory growth while
/// leaked was ~17 MB/s. A short timeout is therefore both reliable (huge
/// margin over the observed pre-fix non-termination) and safe to leave
/// leaked in the background for the rest of THIS test binary's process
/// lifetime (a few seconds of straggling growth is noise, not a real OOM
/// risk) — no need for the task's suggested 5 s.
///
/// IMPORTANT: on timeout, the spawned thread is intentionally leaked — Rust
/// has no safe way to kill a thread. Keep the number of watchdog-guarded
/// cases SMALL and deterministic (this file has exactly two, both plain
/// `#[test]`s). Do NOT put this inside a `proptest!` property — that would
/// re-invoke it per generated case and leak one runaway thread per case.
fn assert_returns_within<F: FnOnce() + Send + 'static>(f: F, timeout: Duration, what: &str) {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        f();
        // Ignore send errors: if the receiver already timed out and moved
        // on, there's nothing left to notify.
        let _ = tx.send(());
    });
    match rx.recv_timeout(timeout) {
        Ok(()) => {}
        Err(mpsc::RecvTimeoutError::Timeout) => {
            panic!(
                "HANG DETECTED (regression — P0 #13, ShapesPool::remove's \
                 visited-set guard over a cyclic parent-link): {what} did not \
                 return within {timeout:?}. This was fixed by a visited-set in \
                 `remove`; something reintroduced the unguarded DFS."
            );
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            panic!("{what}: watchdog thread vanished without signalling (unexpected)");
        }
    }
}

const WATCHDOG_TIMEOUT: Duration = Duration::from_secs(2);

// ============================================================================
// Section 3(a) — arbitrary bytes never panic.
// ============================================================================

proptest! {
    #![proptest_config(ProptestConfig { cases: 256, ..ProptestConfig::default() })]

    /// Completely arbitrary bytes (0..4 KiB) fed straight into a fresh pool:
    /// the reader must always return `Ok` or `Err`, never panic. This is the
    /// broadest, least-targeted net — most cases fail at the magic/version
    /// check in the first 6 bytes, but proptest's shrinker will still home in
    /// on any byte pattern that DOES defeat bounds-checking somewhere deeper.
    #[test]
    fn arbitrary_bytes_never_panic(buf in prop::collection::vec(any::<u8>(), 0..4096)) {
        let mut pool = ShapesPool::new();
        let _ = apply_delta_v2(&mut pool, &buf);
    }
}

// ============================================================================
// Section 3(b) — mutated valid buffers never panic.
// ============================================================================

/// A handful of independently-valid buffers, each exercising a different
/// section of the wire format (fills, strokes+effects+points, path, image,
/// text, multi-record/forward-reference). Used both as-is (sanity: they all
/// apply `Ok`) and as mutation seeds.
fn base_buffers() -> Vec<Vec<u8>> {
    vec![
        buffer_ellipse_two_fills(),
        buffer_frame_three_children(),
        buffer_line_all_paint_sections(),
        buffer_path_two_vertices(),
        buffer_image(),
        buffer_text_normal(),
        buffer_program_fill_and_effect(),
    ]
}

#[test]
fn base_buffers_are_all_individually_valid() {
    for (i, buf) in base_buffers().into_iter().enumerate() {
        let mut pool = ShapesPool::new();
        apply_delta_v2(&mut pool, &buf)
            .unwrap_or_else(|e| panic!("base_buffers()[{i}] must be Ok, got {e:?}"));
    }
}

#[derive(Debug, Clone, Copy)]
enum Mutation {
    /// XOR a single byte at `offset % len` with `mask` (0 is coerced to 1 so
    /// it's never a no-op).
    FlipByte { mask: u8, offset: usize },
    /// Truncate the buffer to `offset % (len + 1)` bytes.
    Truncate { offset: usize },
    /// Overwrite 4 bytes at `offset % (len - 3)` with an extreme u32 (LE).
    OverwriteU32 { offset: usize, value: u32 },
    /// Overwrite 2 bytes at `offset % (len - 1)` with an extreme u16 (LE).
    OverwriteU16 { offset: usize, value: u16 },
    /// Overwrite 4 bytes at `offset % (len - 3)` with `buf.len() as u32 + 1`
    /// (computed against the CURRENT buffer length at apply time) — the
    /// "declared length is one past what's actually there" case the task
    /// calls out explicitly (`len+1`).
    OverwriteU32LenPlusOne { offset: usize },
}

fn mutation_strategy() -> impl Strategy<Value = Mutation> {
    let extreme_u32 = prop_oneof![
        Just(u32::MAX),
        Just(u32::MAX - 1),
        Just(0u32),
        Just(1u32),
        Just(i32::MAX as u32),
    ];
    let extreme_u16 = prop_oneof![Just(u16::MAX), Just(u16::MAX - 1), Just(0u16), Just(1u16)];
    prop_oneof![
        (any::<u8>(), any::<usize>())
            .prop_map(|(mask, offset)| Mutation::FlipByte { mask, offset }),
        any::<usize>().prop_map(|offset| Mutation::Truncate { offset }),
        (any::<usize>(), extreme_u32)
            .prop_map(|(offset, value)| Mutation::OverwriteU32 { offset, value }),
        (any::<usize>(), extreme_u16)
            .prop_map(|(offset, value)| Mutation::OverwriteU16 { offset, value }),
        any::<usize>().prop_map(|offset| Mutation::OverwriteU32LenPlusOne { offset }),
    ]
}

/// Apply one mutation in place. All offsets are taken modulo the CURRENT
/// buffer length so any `usize` proptest throws at us is always in-bounds —
/// the mutation strategies themselves are not the thing under test, the
/// reader is.
fn apply_mutation(buf: &mut Vec<u8>, m: Mutation) {
    if buf.is_empty() {
        return;
    }
    match m {
        Mutation::FlipByte { mask, offset } => {
            let idx = offset % buf.len();
            buf[idx] ^= if mask == 0 { 1 } else { mask };
        }
        Mutation::Truncate { offset } => {
            let at = offset % (buf.len() + 1);
            buf.truncate(at);
        }
        Mutation::OverwriteU32 { offset, value } => {
            if buf.len() >= 4 {
                let idx = offset % (buf.len() - 3);
                buf[idx..idx + 4].copy_from_slice(&value.to_le_bytes());
            }
        }
        Mutation::OverwriteU16 { offset, value } => {
            if buf.len() >= 2 {
                let idx = offset % (buf.len() - 1);
                buf[idx..idx + 2].copy_from_slice(&value.to_le_bytes());
            }
        }
        Mutation::OverwriteU32LenPlusOne { offset } => {
            if buf.len() >= 4 {
                let idx = offset % (buf.len() - 3);
                let value = (buf.len() as u32).wrapping_add(1);
                buf[idx..idx + 4].copy_from_slice(&value.to_le_bytes());
            }
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 256, ..ProptestConfig::default() })]

    /// A single-byte flip, a truncation to an arbitrary offset, or a
    /// length-field-shaped field overwritten with an extreme value (u32::MAX,
    /// u32::MAX-1, 0, 1, i32::MAX, or exactly `len+1`) applied to an
    /// otherwise-valid buffer: the reader must still never panic. `result` is
    /// intentionally unconstrained (`Ok` or `Err` both acceptable) — the
    /// property under test is solely "does not panic". Truncation in
    /// particular always resolves to `Ok` (if the cut lands exactly on a
    /// record boundary with a now-smaller-but-still-consistent `count`... in
    /// practice never, since `count` lives BEFORE the records and mutation
    /// offsets are uniform over the whole buffer) or `Err` — see
    /// `truncated_valid_buffer_is_err_or_ok_never_panics` below for the
    /// exhaustive per-offset version of this same claim.
    #[test]
    fn mutated_valid_buffer_never_panics(base_idx in 0usize..64, m in mutation_strategy()) {
        let bases = base_buffers();
        let mut buf = bases[base_idx % bases.len()].clone();
        apply_mutation(&mut buf, m);
        let mut pool = ShapesPool::new();
        let result = apply_delta_v2(&mut pool, &buf);
        prop_assert!(result.is_ok() || result.is_err());
    }
}

/// Exhaustive (not randomized) version of the truncation claim: EVERY
/// truncation offset of EVERY base buffer must return without panicking, and
/// — since a truncated valid buffer can only ever come up short, never
/// magically re-align onto a valid shorter encoding of the SAME record
/// stream — must resolve to `Err`, except at the exact original length
/// (unchanged) or 0 (an empty buffer is just `Err(Truncated)` too, since it's
/// short of `HEADER_SIZE`). A deterministic `#[test]`, not a `proptest!`
/// property, so it runs unconditionally and its (nonexistent) failure would
/// have a maximally readable offset instead of needing shrinking.
#[test]
fn truncated_valid_buffer_is_err_or_ok_never_panics() {
    for base in base_buffers() {
        for at in 0..base.len() {
            let truncated = &base[..at];
            let mut pool = ShapesPool::new();
            let result = apply_delta_v2(&mut pool, truncated);
            assert!(
                result.is_err(),
                "truncating a valid {}-byte buffer to {at} bytes must be Err, got {result:?}",
                base.len()
            );
        }
        // The untruncated buffer itself is still Ok (sanity that `at == len` was never
        // silently wrong above — the loop stops at `base.len() - 1`).
        let mut pool = ShapesPool::new();
        assert!(apply_delta_v2(&mut pool, &base).is_ok());
    }
}

/// Deterministic pin for the "length field set to an extreme u32" mutation
/// class at a FIXED, known-meaningful offset (the header's `count` field, and
/// each UPSERT record's `bodyLen` field) rather than proptest's
/// modulo-scattered offsets — makes sure these two specific, semantically
/// load-bearing fields are covered even if the randomized property happens
/// not to land on them in a given run.
#[test]
fn length_field_set_to_u32_max_never_panics() {
    const HEADER_OFFSET_COUNT: usize = 6;
    let extreme = [u32::MAX, u32::MAX - 1, 0u32, 1u32];
    for base in base_buffers() {
        for &value in &extreme {
            // Header `count`.
            let mut buf = base.clone();
            buf[HEADER_OFFSET_COUNT..HEADER_OFFSET_COUNT + 4].copy_from_slice(&value.to_le_bytes());
            let mut pool = ShapesPool::new();
            let _ = apply_delta_v2(&mut pool, &buf); // must not panic

            // First record's `bodyLen` (byte 4 of the 8-byte tag at HEADER_SIZE).
            if base.len() >= HEADER_SIZE + RECORD_TAG_V2_SIZE {
                let mut buf = base.clone();
                let off = HEADER_SIZE + 4;
                buf[off..off + 4].copy_from_slice(&value.to_le_bytes());
                let mut pool = ShapesPool::new();
                let _ = apply_delta_v2(&mut pool, &buf); // must not panic
            }
        }
    }
}

// ============================================================================
// Section 3(c) — parent-link cycles (P0 #13): wire-boundary rejection (fix a,
// primary defense) + `ShapesPool::remove`'s defense-in-depth backstop (fix b).
//
// Two layers, tested independently:
//
//   (a) `apply_delta_v2` now REJECTS any UPSERT whose `parent` would close a
//       parent-link cycle — self-parent, a same-buffer A→B→A, or a cycle
//       assembled across TWO separate buffers — with
//       `Err(DeltaError::ParentCycle)`, via `ShapesPool::
//       would_create_parent_cycle` checked BEFORE the shape ever lands in the
//       pool. This is the primary defense: a cycle can no longer be
//       constructed through the public delta API at all.
//
//   (b) `ShapesPool::remove`'s stack-based DFS (src/scene/shapes_pool.rs) now
//       carries a `visited` set, so even a pool that somehow ends up cyclic —
//       unreachable via (a), but the two watchdog tests below construct one
//       directly via `ShapesPool::upsert` to verify `remove` defends itself
//       independently of the wire guard — terminates promptly instead of
//       hanging (pre-fix: confirmed >4s / ~17 MB/s growth, never returning).
// ============================================================================

/// Minimal RECT `Shape` for direct `ShapesPool::upsert` seeding — bypasses
/// `apply_delta_v2`'s wire-boundary guard entirely, the only way left to
/// construct an actually-cyclic pool now that (a) rejects one via the public
/// delta API.
fn cyclic_rect(id: u32, parent: u32) -> Shape {
    Shape {
        id,
        parent,
        kind: Kind::Rect,
        ..Shape::default()
    }
}

#[test]
fn remove_on_self_parented_node_terminates() {
    let mut pool = ShapesPool::new();
    // id == parent: a self-referential child link, seeded directly since
    // `apply_delta_v2` would now reject this as `Err(ParentCycle)` (see
    // `upsert_self_parent_is_rejected_as_parent_cycle` below). The REMOVE
    // itself still goes through the real public API (`apply_delta_v2` + a
    // wire-encoded OP_REMOVE record) — only the seed bypasses it, since
    // OP_UPSERT is the only record kind the new wire guard touches.
    pool.upsert(cyclic_rect(1, 1));
    assert_eq!(
        pool.children_of(1),
        &[1],
        "sanity: node 1 is now listed as its own child"
    );

    let mut remove_buf = Vec::new();
    write_header(&mut remove_buf, 1, false);
    write_remove(&mut remove_buf, 1);

    assert_returns_within(
        move || {
            let _ = apply_delta_v2(&mut pool, &remove_buf);
        },
        WATCHDOG_TIMEOUT,
        "REMOVE targeting a self-parented node (id == parent_id)",
    );
}

#[test]
fn remove_on_two_cycle_parent_link_terminates() {
    let mut pool = ShapesPool::new();
    // A→B→A: node 1's parent is 2, node 2's parent is 1. Seeded directly —
    // `apply_delta_v2` would now reject the second of these two links as
    // `Err(ParentCycle)` (see `upsert_two_cycle_in_same_buffer_is_rejected_
    // as_parent_cycle` below). The REMOVE itself still goes through the real
    // public API, as above.
    pool.upsert(cyclic_rect(1, 2));
    pool.upsert(cyclic_rect(2, 1));
    assert_eq!(pool.children_of(2), &[1]);
    assert_eq!(pool.children_of(1), &[2]);

    let mut remove_buf = Vec::new();
    write_header(&mut remove_buf, 1, false);
    write_remove(&mut remove_buf, 1);

    assert_returns_within(
        move || {
            let _ = apply_delta_v2(&mut pool, &remove_buf);
        },
        WATCHDOG_TIMEOUT,
        "REMOVE targeting a node inside a 2-cycle parent-link (A→B→A)",
    );
}

#[test]
fn upsert_self_parent_is_rejected_as_parent_cycle() {
    let mut pool = ShapesPool::new();
    let mut buf = Vec::new();
    write_header(&mut buf, 1, true);
    write_upsert(&mut buf, &CoreSpec::new(1, 1, KIND_RECT), &[]); // id == parent
    assert_eq!(
        apply_delta_v2(&mut pool, &buf),
        Err(DeltaError::ParentCycle)
    );
    assert!(
        pool.get(1).is_none(),
        "the self-parented shape must never land in the pool"
    );
    assert_pool_invariants(&pool);
}

#[test]
fn upsert_two_cycle_in_same_buffer_is_rejected_as_parent_cycle() {
    let mut pool = ShapesPool::new();
    let mut buf = Vec::new();
    write_header(&mut buf, 2, true);
    // Record 1: id=1, parent=2 (2 doesn't exist yet — a legal forward
    // reference, so this record itself applies fine). Record 2: id=2,
    // parent=1 — closes the loop back to id 1, which is now IN the pool, so
    // this record must be rejected.
    write_upsert(&mut buf, &CoreSpec::new(1, 2, KIND_RECT), &[]);
    write_upsert(&mut buf, &CoreSpec::new(2, 1, KIND_RECT), &[]);
    assert_eq!(
        apply_delta_v2(&mut pool, &buf),
        Err(DeltaError::ParentCycle)
    );
    // Partial-apply contract (documented on `apply_delta_v2`): record 1
    // landed before record 2's rejection. id 2 never made it in.
    assert_eq!(pool.get(1).map(|s| s.parent), Some(2));
    assert!(pool.get(2).is_none());
    assert_pool_invariants(&pool);
}

/// The explicitly-requested regression: a cycle assembled across TWO
/// separate delta buffers, not just within one. Buffer 1 upserts id=1 with a
/// forward-reference parent=2 (`Ok` — 2 doesn't exist yet, so no cycle is
/// visible YET). Buffer 2, applied to the SAME pool, upserts id=2 with
/// parent=1 — by now id 1 IS in the pool with parent=2, so walking up from
/// id 2's prospective parent (1) reaches id 2 itself: `Err(ParentCycle)`.
/// This is the case a same-buffer-only check would miss entirely, since
/// `would_create_parent_cycle` is validated against the pool's persisted
/// state, not just records seen earlier in the CURRENT buffer.
#[test]
fn upsert_two_cycle_across_two_buffers_is_rejected_as_parent_cycle() {
    let mut pool = ShapesPool::new();

    let mut first = Vec::new();
    write_header(&mut first, 1, true);
    write_upsert(&mut first, &CoreSpec::new(1, 2, KIND_RECT), &[]); // A→B (forward ref)
    assert_eq!(
        apply_delta_v2(&mut pool, &first),
        Ok(AppliedDelta {
            bulk: true,
            upserted: vec![1],
            removed: Vec::new(),
            reordered_moved: Vec::new(),
            dirty_variants: Vec::new(),
            previous_ancestors: Vec::new(),
            removed_ancestors: Vec::new(),
            changes: Default::default(),
        })
    );
    assert_eq!(pool.get(1).map(|s| s.parent), Some(2));

    let mut second = Vec::new();
    write_header(&mut second, 1, false);
    write_upsert(&mut second, &CoreSpec::new(2, 1, KIND_RECT), &[]); // B→A — closes the loop
    assert_eq!(
        apply_delta_v2(&mut pool, &second),
        Err(DeltaError::ParentCycle)
    );

    // The cycle never actually formed: id 2 was never admitted.
    assert!(pool.get(2).is_none());
    assert_eq!(pool.get(1).map(|s| s.parent), Some(2));
    assert_pool_invariants(&pool);

    // And — the point of this whole section — `remove` on the surviving,
    // NON-cyclic pool terminates immediately (no watchdog needed; this isn't
    // a hang scenario, just a sanity check that rejection left a usable pool).
    assert_returns_within(
        move || {
            let _ = pool.remove(1);
        },
        WATCHDOG_TIMEOUT,
        "ShapesPool::remove on the pool left behind by a rejected cross-buffer cycle",
    );
}

// ============================================================================
// Section 3(d) — TEXT span `byteLen` near u32::MAX: regression for P0 #12.
//
// `parse_text`'s `need(off, n)` bounds check now computes `off.checked_add(n)`
// instead of a bare `off + n`. On native 64-bit this could never overflow for
// wire values bounded by u32 (max sum ~2^33, far under usize::MAX) — this
// test PINS that the check still does its job and returns `Err(Truncated)`
// on this machine. On wasm32 (the render-core WASM target), `usize` is 32
// bits: PRE-FIX, `off + n` wrapped around silently in a release build (no
// overflow-checks), and the SAME byte pattern below drove `need`'s check to a
// false negative, followed by a panic when the subsequent blob slice was
// taken with a wrapped, inverted range (`start > end`) — aborting the whole
// WASM module. This test can't reproduce the wasm32 panic on native, but it
// documents the native contract as a regression pin for the SAME code path;
// `checked_add` fixes both targets identically (an overflowing add is now
// `Err(Truncated)` everywhere, not just a coincidentally-safe no-op on 64-bit).
// ============================================================================

#[test]
fn text_section_builder_round_trips_a_normal_span() {
    // Sanity check on the builder itself before trusting it for the
    // regression case below: a normal buffer must parse to the expected text.
    let mut pool = ShapesPool::new();
    apply_delta_v2(&mut pool, &buffer_text_normal()).unwrap();
    let shape = pool.get(1).unwrap();
    let text = shape
        .text
        .as_ref()
        .expect("KIND_TEXT with SECTION_BIT_TEXT must decode a TextData");
    assert_eq!(text.paragraphs.len(), 1);
    assert_eq!(text.paragraphs[0].spans.len(), 1);
    assert_eq!(text.paragraphs[0].spans[0].text, "hi");
}

#[test]
fn text_span_byte_len_near_u32_max_is_truncated_not_a_panic_on_native() {
    for declared_len in [u32::MAX, u32::MAX - 1, u32::MAX / 2, i32::MAX as u32 + 1] {
        let mut buf = Vec::new();
        write_header(&mut buf, 1, true);
        let mut spec = CoreSpec::new(1, 0, KIND_TEXT);
        spec.section_mask = SECTION_BIT_TEXT;
        // The blob is empty/short — `declared_len` is the ONLY thing lying
        // about how much text follows.
        let sections = text_section_one_span(declared_len, b"");
        write_upsert(&mut buf, &spec, &sections);

        let mut pool = ShapesPool::new();
        let result = apply_delta_v2(&mut pool, &buf);
        assert_eq!(
            result,
            Err(DeltaError::Truncated),
            "declared_len={declared_len:#x} must be Err(Truncated) on native 64-bit, got {result:?}"
        );
    }
}

// ============================================================================
// Section 3(e) — post-apply pool invariants.
// ============================================================================

proptest! {
    #![proptest_config(ProptestConfig { cases: 128, ..ProptestConfig::default() })]

    /// Every buffer that DOES apply successfully (mutated or not) must leave
    /// the pool internally consistent, and every id the apply reports as
    /// removed must genuinely be gone.
    #[test]
    fn ok_apply_preserves_pool_invariants(base_idx in 0usize..64, m in mutation_strategy()) {
        let bases = base_buffers();
        let mut buf = bases[base_idx % bases.len()].clone();
        apply_mutation(&mut buf, m);
        let mut pool = ShapesPool::new();
        if let Ok(applied) = apply_delta_v2(&mut pool, &buf) {
            assert_pool_invariants(&pool);
            for id in &applied.removed {
                prop_assert!(pool.get(*id).is_none(), "id {id} reported removed but still resolves via get()");
            }
        }
    }

    /// Two-step sequence: seed a FRESH pool with a known-valid base buffer
    /// (always `Ok`), then apply a SECOND, independently mutated base buffer
    /// on top of that already-populated pool — which may be `Ok` or `Err`.
    ///
    /// NOTE (finding #19 / partial-apply, documented on `apply_delta_v2`'s
    /// doc comment: "a RECORD-level failure mid-buffer leaves the records
    /// before it applied"): when the second call is `Err`, the pool may
    /// legitimately differ from its pre-call state — some prefix of the
    /// second buffer's records DID land. We deliberately do NOT assert "no
    /// mutation happened" on `Err`; we only assert that whatever state comes
    /// out (Ok or Err) is still internally self-consistent, since each
    /// individual record application (`pool.upsert` / `pool.remove` /
    /// `pool.reorder_children`) is all-or-nothing at the record granularity.
    #[test]
    fn sequential_apply_stays_consistent_after_ok_or_err(
        first_idx in 0usize..64,
        second_idx in 0usize..64,
        m in mutation_strategy(),
    ) {
        let bases = base_buffers();
        let mut pool = ShapesPool::new();
        let seed_result = apply_delta_v2(&mut pool, &bases[first_idx % bases.len()]);
        prop_assume!(seed_result.is_ok()); // bases are valid by construction (pinned above)
        assert_pool_invariants(&pool);

        let mut second = bases[second_idx % bases.len()].clone();
        apply_mutation(&mut second, m);
        let result = apply_delta_v2(&mut pool, &second);

        // Consistency holds REGARDLESS of Ok/Err (see NOTE above) — this is
        // the load-bearing assertion, not the branch below it.
        assert_pool_invariants(&pool);
        if let Ok(applied) = result {
            for id in &applied.removed {
                prop_assert!(pool.get(*id).is_none());
            }
        }
    }
}

/// `buffer_reorder_frame_children` on a FRESH pool references ids that don't
/// exist yet — a deterministic pin that this specific "REORDER before its
/// parent/children ever existed" shape is a clean `Err`, not a panic, outside
/// of the randomized mutation sweep above.
#[test]
fn reorder_before_children_exist_is_bad_reorder_not_a_panic() {
    let mut pool = ShapesPool::new();
    let result = apply_delta_v2(&mut pool, &buffer_reorder_frame_children());
    assert_eq!(result, Err(DeltaError::BadReorder));
    assert_pool_invariants(&pool);
}

// ============================================================================
// Section 5 — render-core-audit P0 #19: the partial-apply → BULK-resync
// contract. `RenderState::apply_deltas` (render/engine/delta.rs, exercised
// end-to-end only under `--features metal` since it needs a GPU `RenderState`)
// documents that after a NEGATIVE status the only legal next delta is a BULK
// buffer. This is the pool-level (no-GPU) proof of the two halves of that
// contract:
//   1. A body-level failure mid-INCREMENTAL-buffer leaves the records BEFORE
//      the failing one already applied — `apply_delta_v2` is not transactional
//      (see its own doc comment + `DeltaError`'s).
//   2. A subsequent BULK buffer unconditionally `pool.clear()`s first (see
//      `apply_delta_v2`'s BULK branch), so it fully overwrites that partial
//      state — no reconciliation needed, no leftover ids, pool invariants hold.
// ============================================================================

/// Record 1 = a VALID UPSERT (rect id=1). Record 2 = a bogus op byte (99) —
/// neither UPSERT/REMOVE/REORDER — so `apply_delta_v2` fails on record 2 with
/// `UnknownOp(99)` AFTER record 1's `pool.upsert` already ran (the cursor only
/// reads record 2's op byte before erroring; nothing rewinds record 1).
fn buffer_partial_then_bogus_op() -> Vec<u8> {
    let mut buf = Vec::new();
    write_header(&mut buf, 2, false); // 2 records, NOT bulk (incremental).
    write_upsert(&mut buf, &CoreSpec::new(1, 0, KIND_RECT), &[]);
    write_tag(&mut buf, 99, 0); // bogus op, zero-length body — no further bytes needed.
    buf
}

#[test]
fn malformed_mid_buffer_leaves_a_partial_pool_then_a_fresh_bulk_yields_a_consistent_one() {
    let mut pool = ShapesPool::new();

    // ── Step 1: an incremental buffer fails on its SECOND record. ───────────
    let result = apply_delta_v2(&mut pool, &buffer_partial_then_bogus_op());
    assert_eq!(result, Err(DeltaError::UnknownOp(99)));

    // PARTIAL APPLY, confirmed: record 1 (the rect) landed despite the `Err`
    // on record 2 — this is exactly the documented contract, not a bug this
    // test is chasing. A caller that stopped here (never re-BULKed) would have
    // a pool permanently out of step with the TS scene.
    assert!(
        pool.get(1).is_some(),
        "the record BEFORE the failing one must have applied (partial-apply contract)"
    );
    assert_eq!(pool.ids().count(), 1);
    assert_pool_invariants(&pool);

    // ── Step 2: the ONLY legal recovery — a fresh BULK — fully replaces it. ─
    // `buffer_frame_three_children` is a DIFFERENT scene (frame id=1 with
    // three rect children 2..4) — if the BULK failed to clear the step-1
    // partial state first, id=1 would still be the STALE rect from step 1
    // instead of becoming the frame this buffer upserts.
    let bulk = buffer_frame_three_children();
    let applied =
        apply_delta_v2(&mut pool, &bulk).expect("a well-formed BULK buffer always applies");
    assert!(applied.bulk);

    // No trace of the step-1 partial state: exactly the BULK's 4 ids, id=1 is
    // now a FRAME (not the stray rect), and the pool is internally consistent.
    assert_eq!(pool.ids().count(), 4);
    assert_eq!(
        pool.get(1).expect("frame id=1 from the bulk").kind,
        Kind::Frame
    );
    for id in 2..=4 {
        assert_eq!(
            pool.get(id).expect("rect child from the bulk").kind,
            Kind::Rect
        );
    }
    assert_pool_invariants(&pool);
}

/// The SAME contract, but the failing incremental buffer is itself preceded by
/// an already-successful BULK seed (a more realistic sequence: normal boot,
/// then one bad incremental mid-session, then the TS-side re-BULK recovery) —
/// proves the partial-apply/resync story holds across a buffer boundary, not
/// only from an empty pool.
#[test]
fn partial_incremental_after_a_real_bulk_seed_also_resyncs_cleanly() {
    let mut pool = ShapesPool::new();

    // Normal boot: a real bulk seed (frame 1 + rects 2..4).
    let seed =
        apply_delta_v2(&mut pool, &buffer_frame_three_children()).expect("seed bulk applies");
    assert!(seed.bulk);
    assert_pool_invariants(&pool);

    // A later incremental buffer mid-session: record 1 upserts a NEW id (5,
    // reparented under the existing frame 1), record 2 is the same bogus op.
    let mut buf = Vec::new();
    write_header(&mut buf, 2, false);
    write_upsert(&mut buf, &CoreSpec::new(5, 1, KIND_RECT), &[]);
    write_tag(&mut buf, 99, 0);
    let result = apply_delta_v2(&mut pool, &buf);
    assert_eq!(result, Err(DeltaError::UnknownOp(99)));

    // Partial apply on top of the real scene: id=5 landed, everything from the
    // seed is untouched (no `pool.clear()` — this was NOT a bulk buffer).
    assert!(pool.get(5).is_some());
    assert_eq!(pool.ids().count(), 5);
    assert_pool_invariants(&pool);

    // Recovery: a fresh BULK (a different, smaller scene this time: just the
    // ellipse) fully replaces the 5-id partial-plus-seed state.
    let recovery = buffer_ellipse_two_fills();
    let applied = apply_delta_v2(&mut pool, &recovery).expect("recovery bulk applies");
    assert!(applied.bulk);
    assert_eq!(pool.ids().count(), 1);
    assert!(
        pool.get(5).is_none(),
        "the partial id must not survive a BULK resync"
    );
    assert!(pool.get(1).is_some());
    assert_pool_invariants(&pool);
}
