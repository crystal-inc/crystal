//! The warm-up scene: one small probe per drawing family a canvas commonly
//! needs, encoded on the same wire the editor sends, so the warm-up runs the
//! real paint code rather than a guess at the Skia calls it makes.
//!
//! Probes sit in a grid of `CELL` world units, every family twice: loose on
//! the canvas and inside a clipping frame (a clip adds its own coverage stage
//! to every draw's pipeline). Effect "ladders" repeat each effect over a range
//! of radii, since Skia picks blur programs by kernel size. `steps()` names
//! the cameras the warm-up visits: each probe up close, larger and smaller
//! zooms (blur at full sigma, downsampled blurs, image magnification and
//! mipmapped minification), interaction fast mode, and a zoom sweep.
//!
//! Which families are worth a probe was measured, not guessed: each one here
//! removed a first-use stall from `tests/reveal_stall_metal.rs` cold runs.

use crate::delta::generated_layout_v2::*;

/// Far enough apart that a view of one probe does not prefetch its
/// neighbours' tiles.
pub const CELL: f32 = 1000.;
const COLS: u32 = 4;
pub const IMAGE_ASSET: u32 = 1;
pub const IMAGE_W: u32 = 512;
pub const IMAGE_H: u32 = 384;
pub const FONT_FAMILY: u32 = 1;
pub const FONT_FACE: u32 = 1;

/// A camera: world point at the view's top-left and zoom. `settle` views are
/// rendered until complete; the others get one frame, as a camera moving
/// through them would (tiles composed from another zoom's bake). `fast`
/// views paint in interaction fast mode (no shadows, blur or anti-aliasing),
/// the quality a sustained pan or zoom paints at.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WarmupView {
    pub x: f32,
    pub y: f32,
    pub scale: f32,
    pub settle: bool,
    pub fast: bool,
}

#[derive(Default)]
struct Writer {
    body: Vec<u8>,
    count: u32,
    next_id: u32,
}

struct Node {
    parent: u32,
    kind: u8,
    rect: (f32, f32, f32, f32),
    radius: f32,
    opacity: f32,
    blend: u8,
    flags: u8,
    fills: Option<Vec<u8>>,
    strokes: Option<Vec<u8>>,
    effects: Option<Vec<u8>>,
    image: Option<Vec<u8>>,
    text: Option<Vec<u8>>,
}

impl Node {
    fn new(kind: u8, rect: (f32, f32, f32, f32)) -> Self {
        Self {
            parent: 0,
            kind,
            rect,
            radius: 0.,
            opacity: 1.,
            blend: BLEND_NORMAL,
            flags: CORE_FLAG_VISIBLE,
            fills: None,
            strokes: None,
            effects: None,
            image: None,
            text: None,
        }
    }
}

impl Writer {
    fn add(&mut self, node: Node) -> u32 {
        self.next_id += 1;
        let id = self.next_id;
        let mut mask = 0u16;
        let mut sections = Vec::new();
        for (bit, section) in [
            (SECTION_BIT_FILLS, &node.fills),
            (SECTION_BIT_STROKES, &node.strokes),
            (SECTION_BIT_EFFECTS, &node.effects),
            (SECTION_BIT_IMAGE, &node.image),
            (SECTION_BIT_TEXT, &node.text),
        ] {
            if let Some(bytes) = section {
                mask |= bit;
                sections.extend_from_slice(bytes);
            }
        }
        let mut core = vec![0u8; UPSERT_CORE_SIZE];
        put_u32(&mut core, OFFSET_ID, id);
        put_u32(&mut core, OFFSET_PARENT, node.parent);
        core[OFFSET_KIND] = node.kind;
        core[OFFSET_FLAGS] = node.flags;
        core[OFFSET_BLENDMODE] = node.blend;
        let (x, y, w, h) = node.rect;
        for (offset, value) in [(OFFSET_X, x), (OFFSET_Y, y), (OFFSET_W, w), (OFFSET_H, h)] {
            put_f32(&mut core, offset, value);
        }
        put_f32(&mut core, OFFSET_OPACITY, node.opacity);
        for corner in 0..4 {
            put_f32(&mut core, OFFSET_CORNERRADIUS + corner * 4, node.radius);
        }
        core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&mask.to_le_bytes());
        self.body.push(OP_UPSERT);
        self.body.extend_from_slice(&[0u8; 3]);
        self.body
            .extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
        self.body.extend_from_slice(&core);
        self.body.extend_from_slice(&sections);
        self.count += 1;
        id
    }

    fn finish(self) -> Vec<u8> {
        let mut out = Vec::with_capacity(12 + self.body.len());
        out.extend_from_slice(&DELTA_MAGIC_BYTES);
        out.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
        out.extend_from_slice(&self.count.to_le_bytes());
        out.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
        out.extend(self.body);
        out
    }
}

fn put_u32(buf: &mut [u8], at: usize, value: u32) {
    buf[at..at + 4].copy_from_slice(&value.to_le_bytes());
}

fn put_f32(buf: &mut [u8], at: usize, value: f32) {
    buf[at..at + 4].copy_from_slice(&value.to_le_bytes());
}

fn solid(rgba: u32) -> Vec<u8> {
    let mut b = vec![PAINT_SOLID];
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

fn stops(b: &mut Vec<u8>) {
    b.extend_from_slice(&3u16.to_le_bytes());
    for (position, rgba) in [(0f32, 0x3355ccffu32), (0.5, 0xf2a23cff), (1., 0xd8406a80)] {
        b.extend_from_slice(&position.to_le_bytes());
        b.extend_from_slice(&rgba.to_le_bytes());
    }
}

fn gradient(kind: u8) -> Vec<u8> {
    let mut b = vec![kind];
    stops(&mut b);
    match kind {
        PAINT_LINEAR => b.extend_from_slice(&35f32.to_le_bytes()),
        PAINT_ANGULAR => {
            for v in [0.5f32, 0.5, 20.] {
                b.extend_from_slice(&v.to_le_bytes());
            }
        }
        _ => {
            for v in [0.5f32, 0.5, 0.5, 0.5] {
                b.extend_from_slice(&v.to_le_bytes());
            }
        }
    }
    b.push(0); // no gradient transform
    b
}

fn fills(paints: &[Vec<u8>]) -> Vec<u8> {
    let mut b = (paints.len() as u16).to_le_bytes().to_vec();
    for paint in paints {
        b.extend_from_slice(&[1, BLEND_NORMAL, 0, 0]);
        b.extend_from_slice(&1f32.to_le_bytes());
        b.extend_from_slice(paint);
    }
    b
}

fn stroke(position: u8, cap: u8, width: f32, dash: &[f32], paint: Vec<u8>) -> Vec<u8> {
    let mut b = 1u16.to_le_bytes().to_vec();
    b.extend_from_slice(&[1, BLEND_NORMAL, position, cap]);
    for v in [1f32, width, 0.] {
        b.extend_from_slice(&v.to_le_bytes());
    }
    b.extend_from_slice(&(dash.len() as u16).to_le_bytes());
    b.extend_from_slice(&[0, 0]);
    for d in dash {
        b.extend_from_slice(&d.to_le_bytes());
    }
    b.extend(paint);
    b
}

fn effect(kind: u8, rgba: u32, offset: (f32, f32), radius: f32, spread: f32) -> Vec<u8> {
    let mut b = 1u16.to_le_bytes().to_vec();
    b.extend_from_slice(&[kind, 1, BLEND_NORMAL, 0]);
    b.extend_from_slice(&rgba.to_le_bytes());
    for v in [offset.0, offset.1, radius, spread] {
        b.extend_from_slice(&v.to_le_bytes());
    }
    b
}

fn image(fit: u8) -> Vec<u8> {
    let mut b = IMAGE_ASSET.to_le_bytes().to_vec();
    b.extend_from_slice(&[fit, 0, 0, 0]);
    b
}

/// One paragraph of solid text in the warm-up font.
fn text(content: &str, size: f32) -> Vec<u8> {
    let mut out = vec![0; TEXT_CONTAINER_HEADER_SIZE];
    out[TEXT_CONTAINER_OFFSET_AUTORESIZE] = AUTO_RESIZE_FIXED;
    out[TEXT_CONTAINER_OFFSET_VERTICALALIGN] = VERTICAL_ALIGN_TOP;
    out[TEXT_CONTAINER_OFFSET_TEXTTRUNCATION] = TEXT_TRUNCATION_NONE;
    out[TEXT_CONTAINER_OFFSET_MAXLINES..TEXT_CONTAINER_OFFSET_MAXLINES + 4]
        .copy_from_slice(&(-1i32).to_le_bytes());
    out[TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT..TEXT_CONTAINER_OFFSET_PARAGRAPHCOUNT + 2]
        .copy_from_slice(&1u16.to_le_bytes());
    let span_fills = fills(&[solid(0x1d1d24ff)]);
    let mut paragraph = vec![0; TEXT_PARAGRAPH_HEADER_SIZE];
    paragraph[TEXT_PARAGRAPH_OFFSET_SPANCOUNT..TEXT_PARAGRAPH_OFFSET_SPANCOUNT + 2]
        .copy_from_slice(&1u16.to_le_bytes());
    paragraph[TEXT_PARAGRAPH_OFFSET_TEXTALIGN] = TEXT_ALIGN_LEFT;
    out.extend_from_slice(&paragraph);
    let mut span = vec![0; TEXT_SPAN_RECORD_SIZE];
    put_u32(&mut span, TEXT_SPAN_OFFSET_FONTID, FONT_FAMILY);
    put_u32(&mut span, TEXT_SPAN_OFFSET_BYTELEN, content.len() as u32);
    put_f32(&mut span, TEXT_SPAN_OFFSET_FONTSIZE, size);
    span[TEXT_SPAN_OFFSET_FONTWEIGHT..TEXT_SPAN_OFFSET_FONTWEIGHT + 4]
        .copy_from_slice(&400i32.to_le_bytes());
    put_u32(
        &mut span,
        TEXT_SPAN_OFFSET_FILLSBYTELENGTH,
        span_fills.len() as u32,
    );
    out.extend_from_slice(&span);
    out.extend_from_slice(&span_fills);
    out.extend_from_slice(content.as_bytes());
    out
}

fn cell(index: u32) -> (f32, f32) {
    ((index % COLS) as f32 * CELL, (index / COLS) as f32 * CELL)
}

/// Where one cell's nodes go: under `parent`, offset by `(dx, dy)`.
#[derive(Clone, Copy)]
struct Place {
    parent: u32,
    dx: f32,
    dy: f32,
}

impl Place {
    fn node(&self, kind: u8, rect: (f32, f32, f32, f32)) -> Node {
        let mut n = Node::new(kind, (self.dx + rect.0, self.dy + rect.1, rect.2, rect.3));
        n.parent = self.parent;
        n
    }
}

/// Inset of a clipping cell frame: off the pixel grid, so its clip edges are
/// anti-aliased rather than a scissor.
const CLIP_INSET: f32 = 5.3;

impl Writer {
    /// The placement of cell `index`: loose on the canvas, or inside a
    /// clipping frame (where most real content sits).
    fn place(&mut self, index: u32, clipped: bool) -> Place {
        let (x, y) = cell(index);
        if !clipped {
            return Place {
                parent: 0,
                dx: x,
                dy: y,
            };
        }
        let side = CELL - 2. * CLIP_INSET;
        let mut frame = Node::new(KIND_FRAME, (x + CLIP_INSET, y + CLIP_INSET, side, side));
        frame.flags |= CORE_FLAG_CLIP_CONTENT;
        let parent = self.add(frame);
        Place {
            parent,
            dx: -CLIP_INSET,
            dy: -CLIP_INSET,
        }
    }
}

/// The probe nodes: every family once loose on the canvas and once inside a
/// clipping frame, one family per grid cell.
pub fn scene() -> Vec<u8> {
    let mut w = Writer::default();
    for (set, clipped) in [(0, false), (1, true)] {
        write_cells(&mut w, set * CELLS_PER_SET, clipped);
    }
    w.finish()
}

fn write_cells(w: &mut Writer, first: u32, clipped: bool) {
    let mut index = first;
    let mut next = |w: &mut Writer| {
        let place = w.place(index, clipped);
        index += 1;
        place
    };
    let inset = (50., 50., 200., 160.);

    // A card: rounded fill, hairline stroke, soft drop shadow.
    let p = next(w);
    let mut n = p.node(KIND_RECT, inset);
    n.radius = 16.;
    n.fills = Some(fills(&[solid(0xffffffff)]));
    n.strokes = Some(stroke(
        STROKE_POSITION_INSIDE,
        STROKE_CAP_BUTT,
        1.,
        &[],
        solid(0x00000022),
    ));
    n.effects = Some(effect(EFFECT_DROP_SHADOW, 0x00000040, (0., 12.), 32., 0.));
    w.add(n);
    // A large square card (its snapshot spans several tiles once zoomed in)
    // inside a clipping page frame, as imported content sits.
    let mut page = p.node(KIND_FRAME, CARD_PAGE);
    page.flags |= CORE_FLAG_CLIP_CONTENT;
    page.fills = Some(fills(&[solid(0xf4f4f6ff)]));
    let page_id = w.add(page);
    let mut n = Node::new(KIND_RECT, (40., 40., 440., 360.));
    n.parent = page_id;
    n.fills = Some(fills(&[solid(0xffffffff)]));
    n.effects = Some(effect(EFFECT_DROP_SHADOW, 0x00000040, (0., 12.), 32., 0.));
    w.add(n);

    // Inner shadow with spread, on a square-cornered and a rounded box.
    let p = next(w);
    let mut n = p.node(KIND_RECT, (30., 50., 110., 160.));
    n.fills = Some(fills(&[solid(0xeef0f4ff)]));
    n.effects = Some(effect(EFFECT_INNER_SHADOW, 0x00000055, (0., 4.), 12., 2.));
    w.add(n);
    let mut n = p.node(KIND_RECT, (160., 50., 110., 160.));
    n.radius = 24.;
    n.fills = Some(fills(&[solid(0xeef0f4ff)]));
    n.effects = Some(effect(EFFECT_INNER_SHADOW, 0x00000055, (0., 4.), 12., 0.));
    w.add(n);

    // Layer blur on an ellipse.
    let p = next(w);
    let mut n = p.node(KIND_ELLIPSE, inset);
    n.fills = Some(fills(&[solid(0x7c5bf5aa)]));
    n.effects = Some(effect(EFFECT_BLUR, 0, (0., 0.), 40., 0.));
    w.add(n);

    // Background blur over gradient content.
    let p = next(w);
    let mut n = p.node(KIND_RECT, inset);
    n.fills = Some(fills(&[gradient(PAINT_LINEAR)]));
    w.add(n);
    let mut n = p.node(KIND_RECT, (30., 100., 240., 60.));
    n.radius = 12.;
    n.fills = Some(fills(&[solid(0xffffff99)]));
    n.effects = Some(effect(EFFECT_BACKGROUND_BLUR, 0, (0., 0.), 20., 0.));
    w.add(n);

    // Gradients.
    for kind in [PAINT_RADIAL, PAINT_ANGULAR, PAINT_DIAMOND] {
        let p = next(w);
        let mut n = p.node(KIND_RECT, inset);
        n.radius = 8.;
        n.fills = Some(fills(&[gradient(kind)]));
        w.add(n);
    }

    // Images: plain cover, and clipped by rounded corners.
    let p = next(w);
    let mut n = p.node(KIND_IMAGE, (20., 50., 120., 160.));
    n.image = Some(image(IMAGE_FIT_COVER));
    w.add(n);
    let mut n = p.node(KIND_IMAGE, (160., 50., 120., 160.));
    n.radius = 20.;
    n.image = Some(image(IMAGE_FIT_FILL));
    w.add(n);

    // Strokes: dashed round-capped outside, centered on an ellipse.
    let p = next(w);
    let mut n = p.node(KIND_RECT, (30., 50., 110., 160.));
    n.radius = 10.;
    n.strokes = Some(stroke(
        STROKE_POSITION_OUTSIDE,
        STROKE_CAP_ROUND,
        3.,
        &[8., 6.],
        solid(0x2266ddff),
    ));
    w.add(n);
    let mut n = p.node(KIND_ELLIPSE, (160., 50., 110., 160.));
    n.strokes = Some(stroke(
        STROKE_POSITION_CENTER,
        STROKE_CAP_BUTT,
        2.,
        &[],
        solid(0x222222ff),
    ));
    w.add(n);

    // Group compositing: a translucent clipping frame with a blended child.
    let p = next(w);
    let mut frame = p.node(KIND_FRAME, inset);
    frame.radius = 18.;
    frame.opacity = 0.6;
    frame.flags |= CORE_FLAG_CLIP_CONTENT;
    frame.fills = Some(fills(&[solid(0xf0e6d2ff)]));
    let frame_id = w.add(frame);
    let mut child = Node::new(KIND_ELLIPSE, (-40., 60., 180., 180.));
    child.parent = frame_id;
    child.blend = BLEND_MULTIPLY;
    child.fills = Some(fills(&[solid(0x40a0e0ff)]));
    w.add(child);

    // Text at a body size and a display size.
    let p = next(w);
    let mut n = p.node(KIND_TEXT, (30., 40., 240., 40.));
    n.text = Some(text("Agile quartz 0123", 14.));
    w.add(n);
    let mut n = p.node(KIND_TEXT, (30., 100., 240., 120.));
    n.text = Some(text("Ag", 72.));
    w.add(n);

    // Effect ladders. Skia picks its blur programs by kernel size and its
    // shadow paths by shape and spread, so each effect is drawn over a range
    // of radii on a square, a rounded and an elliptical shape.
    for (kind, spread) in LADDERS {
        let p = next(w);
        if kind == EFFECT_BACKGROUND_BLUR {
            let mut n = p.node(KIND_RECT, (10., 10., 280., 280.));
            n.fills = Some(fills(&[gradient(PAINT_LINEAR)]));
            w.add(n);
        }
        let rgba = if kind == EFFECT_BACKGROUND_BLUR {
            0xffffff99
        } else {
            0x5a6b8cff
        };
        for (row, (shape, radius)) in [(KIND_RECT, 0.), (KIND_RECT, 8.), (KIND_ELLIPSE, 0.)]
            .into_iter()
            .enumerate()
        {
            for (col, blur) in LADDER_RADII.into_iter().enumerate() {
                let rect = (20. + col as f32 * 45., 40. + row as f32 * 80., 30., 30.);
                let mut n = p.node(shape, rect);
                n.radius = radius;
                n.fills = Some(fills(&[solid(rgba)]));
                n.effects = Some(effect(kind, 0x00000066, (0., 3.), blur, spread));
                w.add(n);
            }
        }
    }
    debug_assert_eq!(index - first, CELLS_PER_SET);
}

/// The clipping page frame holding the large card, in its cell.
const CARD_PAGE: (f32, f32, f32, f32) = (260., 260., 520., 460.);

/// Radii, in world units, each ladder draws its effect at.
const LADDER_RADII: [f32; 6] = [1., 3., 6., 12., 24., 48.];

/// Effect kind and spread of each ladder cell, after the probes.
const LADDERS: [(u8, f32); 6] = [
    (EFFECT_DROP_SHADOW, 0.),
    (EFFECT_DROP_SHADOW, 4.),
    (EFFECT_INNER_SHADOW, 0.),
    (EFFECT_INNER_SHADOW, 3.),
    (EFFECT_BLUR, 0.),
    (EFFECT_BACKGROUND_BLUR, 0.),
];

/// Probe cells per set (before the ladders).
pub const PROBES: u32 = 11;
/// Cells one set (loose or clipped) occupies.
pub const CELLS_PER_SET: u32 = PROBES + LADDERS.len() as u32;

/// The cameras the warm-up visits, in order, for a view `view_w` × `view_h`
/// CSS px wide.
pub fn steps(view_w: f32, view_h: f32) -> Vec<WarmupView> {
    let mut out = Vec::new();
    for set in 0..2 {
        out.extend(set_steps(set * CELLS_PER_SET, view_w, view_h));
    }
    // A zoom in and back out, one frame per camera: stale tiles composed
    // scaled up and down while the new bake catches up.
    let sweep = |from: f32, to: f32, frames: u32| {
        (1..=frames).map(move |i| from * (to / from).powf(i as f32 / frames as f32))
    };
    let at = |scale, settle| centred(CELLS_PER_SET, scale, settle, view_w, view_h);
    out.push(at(0.5, true));
    out.extend(sweep(0.5, 1.6, 16).map(|scale| at(scale, false)));
    out.push(at(1.6, true));
    out.extend(sweep(1.6, 0.3, 16).map(|scale| at(scale, false)));
    out.push(at(0.3, true));
    out
}

fn centred(index: u32, scale: f32, settle: bool, view_w: f32, view_h: f32) -> WarmupView {
    let (x, y) = cell(index);
    look_at(
        (x + CELL / 2., y + CELL / 2.),
        scale,
        settle,
        (view_w, view_h),
    )
}

fn look_at(centre: (f32, f32), scale: f32, settle: bool, view: (f32, f32)) -> WarmupView {
    WarmupView {
        x: centre.0 - view.0 / scale / 2.,
        y: centre.1 - view.1 / scale / 2.,
        scale,
        settle,
        fast: false,
    }
}

fn set_steps(first: u32, view_w: f32, view_h: f32) -> Vec<WarmupView> {
    let at = |offset: u32, scale: f32| centred(first + offset, scale, true, view_w, view_h);
    let ladders = PROBES..CELLS_PER_SET;
    let mut out: Vec<WarmupView> = (0..PROBES).map(|i| at(i, 1.)).collect();
    // Larger zoom: blurs at full sigma, images magnified, text at a large size.
    out.extend([0, 1, 2, 3, 7, 10].map(|i| at(i, 2.5)));
    // Ladders across zooms; zoomed out means downsampled blurs.
    for scale in [1., 2.5, 0.5, 0.25, 0.12] {
        out.extend(ladders.clone().map(|i| at(i, scale)));
    }
    // Zoomed out: mipmapped images, small text.
    out.extend([0, 3, 7, 10].map(|i| at(i, 0.3)));
    // The large card, from a whole view down to one corner of it.
    let (cx, cy) = cell(first);
    let centre = (
        cx + CARD_PAGE.0 + CARD_PAGE.2 / 2.,
        cy + CARD_PAGE.1 + CARD_PAGE.3 / 2.,
    );
    let card = |scale: f32| look_at(centre, scale, true, (view_w, view_h));
    out.extend([0.5, 1., 1.5, 2.5].map(card));
    // Every cell again in fast mode, as a sustained gesture paints it.
    let fast = |view: WarmupView| WarmupView { fast: true, ..view };
    out.extend((0..CELLS_PER_SET).map(|i| fast(at(i, 1.))));
    out.extend([0.5, 1.5].map(|scale| fast(card(scale))));
    out
}

/// A small photo-like plane for the image probes.
pub fn image_rgba() -> Vec<u8> {
    let mut px = Vec::with_capacity((IMAGE_W * IMAGE_H * 4) as usize);
    for y in 0..IMAGE_H {
        for x in 0..IMAGE_W {
            px.extend_from_slice(&[
                (x * 255 / IMAGE_W) as u8,
                (y * 255 / IMAGE_H) as u8,
                ((x ^ y) & 255) as u8,
                255,
            ]);
        }
    }
    px
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_scene_is_a_valid_delta() {
        let bytes = scene();
        assert_eq!(&bytes[..4], &DELTA_MAGIC_BYTES);
        let mut pool = crate::scene::shapes_pool::ShapesPool::new();
        crate::scene::apply_delta_v2::apply_delta_v2(&mut pool, &bytes)
            .expect("the warm-up scene decodes");
    }

    #[test]
    fn every_probe_is_visited_up_close() {
        let views = steps(256., 256.);
        assert!(views.len() > PROBES as usize);
        assert!(views[..PROBES as usize]
            .iter()
            .all(|v| v.scale == 1. && v.settle && !v.fast));
        assert!(views.iter().any(|v| v.fast), "fast mode is warmed too");
        assert!(
            views.iter().any(|v| !v.settle),
            "a zoom sweep composes stale tiles"
        );
    }
}
