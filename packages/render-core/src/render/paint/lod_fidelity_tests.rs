//! Zoom-out fidelity of the geometry LOD (sub-pixel leaf skip and path
//! simplification) on icon-like drawings. The full tables are ignored tests:
//! `cargo test --lib lod_measure -- --ignored --nocapture`.

use super::*;
use skia_safe::surfaces;

use crate::render::viewport::Viewport;
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::{
    BlendMode, Fill, FillRule, Paint as PaintData, PathData, PathVertex, Stroke, StrokeCap,
    StrokePosition, SubPath, VertexType,
};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ShapesPool;

const INK: u32 = 0x111111FF;

/// Run `f` with the sub-pixel leaf and path-simplify thresholds overridden.
fn with_lod_overrides<T>(leaf_px: Option<f32>, vw_area: Option<f32>, f: impl FnOnce() -> T) -> T {
    super::cull::SUB_PX_THRESHOLD_OVERRIDE.with(|c| c.set(leaf_px));
    crate::render::lod::PATH_SIMPLIFY_DEVICE_AREA_OVERRIDE.with(|c| c.set(vw_area));
    let out = f();
    super::cull::SUB_PX_THRESHOLD_OVERRIDE.with(|c| c.set(None));
    crate::render::lod::PATH_SIMPLIFY_DEVICE_AREA_OVERRIDE.with(|c| c.set(None));
    out
}

fn fills(rgba: u32) -> Vec<Fill> {
    vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        paint: PaintData::Solid { rgba },
    }]
}

fn stroke(width: f32) -> Vec<Stroke> {
    vec![Stroke {
        paint: PaintData::Solid { rgba: INK },
        width,
        position: StrokePosition::Center,
        cap: StrokeCap::Round,
        dash: Vec::new(),
        dash_phase: 0.0,
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.0,
        border_contour: None,
    }]
}

fn v(x: f32, y: f32) -> PathVertex {
    PathVertex {
        x,
        y,
        handle_in: None,
        handle_out: None,
        vertex_type: VertexType::Straight,
    }
}

fn with_weights(mut data: PathData) -> PathData {
    crate::scene::path_simplify::populate_effective_areas(&mut data.sub_paths);
    data
}

/// A path leaf whose box is its local bounds, as the SVG importer writes one.
fn path(
    id: u32,
    parent: u32,
    sub_paths: Vec<SubPath>,
    fill: Option<u32>,
    stroke_w: Option<f32>,
) -> Shape {
    let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for sp in &sub_paths {
        for p in &sp.vertices {
            x0 = x0.min(p.x);
            y0 = y0.min(p.y);
            x1 = x1.max(p.x);
            y1 = y1.max(p.y);
        }
    }
    let local: Vec<SubPath> = sub_paths
        .into_iter()
        .map(|sp| {
            SubPath::new(
                sp.closed,
                sp.vertices
                    .into_iter()
                    .map(|p| PathVertex {
                        x: p.x - x0,
                        y: p.y - y0,
                        ..p
                    })
                    .collect(),
            )
        })
        .collect();
    Shape {
        id,
        parent,
        kind: Kind::Path,
        x: x0,
        y: y0,
        w: (x1 - x0).max(0.0),
        h: (y1 - y0).max(0.0),
        fills: fill.map(fills).unwrap_or_default(),
        strokes: stroke_w.map(stroke).unwrap_or_default(),
        path: Some(with_weights(PathData {
            fill_rule: FillRule::NonZero,
            sub_paths: local,
        })),
        ..Shape::default()
    }
}

fn line(id: u32, parent: u32, a: (f32, f32), b: (f32, f32), w: f32) -> Shape {
    path(
        id,
        parent,
        vec![SubPath::new(false, vec![v(a.0, a.1), v(b.0, b.1)])],
        None,
        Some(w),
    )
}

fn polyline(id: u32, parent: u32, pts: &[(f32, f32)], w: f32) -> Shape {
    path(
        id,
        parent,
        vec![SubPath::new(
            false,
            pts.iter().map(|p| v(p.0, p.1)).collect(),
        )],
        None,
        Some(w),
    )
}

fn ellipse(id: u32, parent: u32, x: f32, y: f32, w: f32, h: f32, stroke_w: f32) -> Shape {
    Shape {
        id,
        parent,
        kind: Kind::Ellipse,
        x,
        y,
        w,
        h,
        strokes: stroke(stroke_w),
        ..Shape::default()
    }
}

fn frame(id: u32, x: f32, y: f32, size: f32) -> Shape {
    Shape {
        id,
        parent: 0,
        kind: Kind::Frame,
        x,
        y,
        w: size,
        h: size,
        ..Shape::default()
    }
}

/// A Lucide-style 24-unit globe: outline, meridian, parallels, "www" strokes, ticks and dots.
fn globe(pool: &mut ShapesPool, base: u32, x: f32, y: f32) {
    pool.upsert(frame(base, x, y, 24.0));
    let mut id = base + 1;
    let add = |pool: &mut ShapesPool, s: Shape| {
        pool.upsert(s);
    };
    add(pool, ellipse(id, base, 2.0, 2.0, 20.0, 20.0, 2.0));
    id += 1;
    add(pool, ellipse(id, base, 8.0, 2.0, 8.0, 20.0, 1.5));
    id += 1;
    add(pool, line(id, base, (2.0, 12.0), (22.0, 12.0), 1.5));
    id += 1;
    add(pool, line(id, base, (4.5, 7.0), (19.5, 7.0), 1.0));
    id += 1;
    add(pool, line(id, base, (4.5, 17.0), (19.5, 17.0), 1.0));
    id += 1;
    for (i, x0) in [5.0f32, 10.0, 15.0].into_iter().enumerate() {
        let _ = i;
        add(
            pool,
            polyline(
                id,
                base,
                &[
                    (x0, 10.0),
                    (x0 + 1.0, 14.0),
                    (x0 + 2.0, 11.5),
                    (x0 + 3.0, 14.0),
                    (x0 + 4.0, 10.0),
                ],
                0.75,
            ),
        );
        id += 1;
    }
    for (tx, ty) in [(12.0, 3.0), (12.0, 19.5), (3.0, 12.0), (19.5, 12.0)] {
        add(pool, line(id, base, (tx, ty), (tx + 1.5, ty + 1.0), 0.75));
        id += 1;
    }
    for (dx, dy) in [(6.0, 4.5), (17.0, 4.5), (11.25, 15.0)] {
        let dot = SubPath::new(
            true,
            vec![
                v(dx, dy),
                v(dx + 1.5, dy),
                v(dx + 1.5, dy + 1.5),
                v(dx, dy + 1.5),
            ],
        );
        add(pool, path(id, base, vec![dot], Some(INK), None));
        id += 1;
    }
}

/// A 16-unit glyph built from small filled parts (0.5-3 units), like a pictogram.
fn glyph(pool: &mut ShapesPool, base: u32, x: f32, y: f32) {
    pool.upsert(frame(base, x, y, 16.0));
    let mut id = base + 1;
    for row in 0..4 {
        for col in 0..5 {
            let size = 0.5 + ((row * 5 + col) % 6) as f32 * 0.5;
            let px = 1.0 + col as f32 * 3.0;
            let py = 1.0 + row as f32 * 3.6;
            let sq = SubPath::new(
                true,
                vec![
                    v(px, py),
                    v(px + size, py),
                    v(px + size, py + size),
                    v(px, py + size),
                ],
            );
            pool.upsert(path(id, base, vec![sq], Some(INK), None));
            id += 1;
        }
    }
}

/// A 24-unit wavy ring of 160 bezier anchors (simplification applies).
fn wavy(pool: &mut ShapesPool, base: u32, x: f32, y: f32, filled: bool) {
    pool.upsert(frame(base, x, y, 24.0));
    let n = 160;
    let mut verts = Vec::with_capacity(n);
    for i in 0..n {
        let t = i as f32 / n as f32 * std::f32::consts::TAU;
        let r = 10.0 + 1.2 * (9.0 * t).sin();
        let (px, py) = (12.0 + r * t.cos(), 12.0 + r * t.sin());
        let k = r * std::f32::consts::TAU / n as f32 / 3.0;
        let (tx, ty) = (-t.sin() * k, t.cos() * k);
        verts.push(PathVertex {
            x: px,
            y: py,
            handle_in: Some((-tx, -ty)),
            handle_out: Some((tx, ty)),
            vertex_type: VertexType::Mirrored,
        });
    }
    let sp = SubPath::new(filled, verts);
    pool.upsert(path(
        base + 1,
        base,
        vec![sp],
        filled.then_some(INK),
        (!filled).then_some(1.5),
    ));
}

/// One path of 30 small square holes/dots (> 100 vertices total): a compound icon.
fn compound(pool: &mut ShapesPool, base: u32, x: f32, y: f32) {
    pool.upsert(frame(base, x, y, 24.0));
    let mut subs = Vec::new();
    for i in 0..30 {
        let px = 1.0 + (i % 6) as f32 * 3.8;
        let py = 1.0 + (i / 6) as f32 * 4.4;
        let s = 1.0 + (i % 3) as f32 * 0.6;
        subs.push(SubPath::new(
            true,
            vec![v(px, py), v(px + s, py), v(px + s, py + s), v(px, py + s)],
        ));
    }
    pool.upsert(path(base + 1, base, subs, Some(INK), None));
}

/// The icon scenes, each placed so it stays inside tile (0,0) at every scale.
fn fixtures() -> Vec<(&'static str, ShapesPool)> {
    let mut out = Vec::new();
    let mut p = ShapesPool::new();
    globe(&mut p, 100, 4.0, 4.0);
    out.push(("globe", p));
    let mut p = ShapesPool::new();
    glyph(&mut p, 200, 4.0, 4.0);
    out.push(("glyph", p));
    let mut p = ShapesPool::new();
    wavy(&mut p, 300, 4.0, 4.0, true);
    out.push(("wavy-fill", p));
    let mut p = ShapesPool::new();
    wavy(&mut p, 400, 4.0, 4.0, false);
    out.push(("wavy-stroke", p));
    let mut p = ShapesPool::new();
    compound(&mut p, 500, 4.0, 4.0);
    out.push(("compound", p));
    out
}

fn render_alpha(pool: &ShapesPool, scale: f32, dpr: f32) -> Vec<u8> {
    render_alpha_mode(pool, scale, dpr, false)
}

fn render_alpha_mode(pool: &ShapesPool, scale: f32, dpr: f32, fast_mode: bool) -> Vec<u8> {
    let vp = Viewport {
        tx: 0.0,
        ty: 0.0,
        scale,
        dpr,
        surface_w: 512.0,
        surface_h: 512.0,
    };
    let mut surface = surfaces::raster_n32_premul((512, 512)).expect("surface");
    paint_tile(
        surface.canvas(),
        (0, 0),
        0,
        pool,
        &Modifiers::new(),
        &vp,
        &crate::render::images::EmptyImageProvider,
        &crate::render::instances::EmptyInstanceProvider,
        &crate::render::text::EmptyTextLayoutProvider,
        &crate::render::programs::NoPrograms,
        crate::render::lod::lod_flags_for(scale),
        fast_mode,
        None,
    );
    let info = skia_safe::ImageInfo::new(
        (512, 512),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Premul,
        None,
    );
    let mut px = vec![0u8; 512 * 512 * 4];
    assert!(surface.read_pixels(&info, &mut px, 512 * 4, (0, 0)));
    px.chunks(4).map(|c| c[3]).collect()
}

/// Lost ink (share of reference coverage missing), pixels off by > 10%, max delta.
fn compare(reference: &[u8], got: &[u8]) -> (f32, usize, u8) {
    let (mut ref_sum, mut lost) = (0f64, 0f64);
    let (mut changed, mut max) = (0usize, 0u8);
    for (&r, &g) in reference.iter().zip(got) {
        ref_sum += r as f64;
        if r > g {
            lost += (r - g) as f64;
        }
        let d = r.abs_diff(g);
        if d > 25 {
            changed += 1;
        }
        max = max.max(d);
    }
    (
        (if ref_sum > 0.0 { lost / ref_sum } else { 0.0 }) as f32,
        changed,
        max,
    )
}

/// An icon still a dozen or more device pixels across keeps its ink.
#[test]
fn icons_keep_their_details_while_still_legible() {
    for (dpr, scales) in [
        (1.0f32, &[1.0f32, 0.5, 0.35, 0.25][..]),
        (2.0, &[0.5, 0.25, 0.2][..]),
    ] {
        for (name, pool) in fixtures() {
            for &scale in scales {
                let reference =
                    with_lod_overrides(Some(0.0), Some(0.0), || render_alpha(&pool, scale, dpr));
                let (lost, _, _) = compare(&reference, &render_alpha(&pool, scale, dpr));
                assert!(
                    lost <= 0.02,
                    "{name} at scale {scale} dpr {dpr} lost {:.0}% of its ink",
                    lost * 100.0
                );
            }
        }
    }
}

const SCALES: [f32; 12] = [
    4.0, 2.0, 1.0, 0.75, 0.5, 0.35, 0.25, 0.2, 0.15, 0.1, 0.07, 0.05,
];

#[test]
#[ignore]
fn lod_measure() {
    let configs: [(&str, Option<f32>, Option<f32>); 3] = [
        ("old 1px everywhere", Some(1.0), None),
        ("shipped", None, None),
        ("shipped + vw 0.5px²", None, Some(1.0)),
    ];
    for dpr in [1.0f32, 2.0] {
        for (name, pool) in fixtures() {
            println!("\n== {name} @dpr {dpr} (lost ink % / changed px / max delta)");
            print!("{:>22}", "scale→");
            for s in SCALES {
                print!("{:>16}", s);
            }
            println!();
            let references: Vec<Vec<u8>> = SCALES
                .iter()
                .map(|&s| with_lod_overrides(Some(0.0), Some(0.0), || render_alpha(&pool, s, dpr)))
                .collect();
            for (label, leaf, vw) in configs {
                print!("{label:>22}");
                for (i, &s) in SCALES.iter().enumerate() {
                    let got = with_lod_overrides(leaf, vw, || render_alpha(&pool, s, dpr));
                    let (lost, changed, max) = compare(&references[i], &got);
                    print!(
                        "{:>16}",
                        format!("{:.0}%/{}/{}", lost * 100.0, changed, max)
                    );
                }
                println!();
            }
        }
    }
}

/// Leaves each rule paints (not skipped as sub-pixel) per scene and scale, dpr 2.
/// Run with `cargo test --release --lib lod_cost -- --ignored --nocapture`.
#[test]
#[ignore]
fn lod_cost() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/scenes");
    let configs: [(&str, Option<f32>); 3] = [
        ("old 1px everywhere", Some(1.0)),
        ("shipped", None),
        ("0.25px everywhere", Some(0.25)),
    ];
    let mut names: Vec<_> = std::fs::read_dir(&dir)
        .expect("fixtures")
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".delta.bin") && !n.starts_with("v2-"))
        .collect();
    names.sort();
    for name in names {
        let Ok(bytes) = std::fs::read(dir.join(&name)) else {
            continue;
        };
        let mut pool = ShapesPool::new();
        if crate::scene::apply_delta_v2(&mut pool, &bytes).is_err() {
            continue;
        }
        let ids: Vec<u32> = pool.ids().collect();
        print!("{name:>32} {:>7} nodes", ids.len());
        for scale in [0.05f32, 0.02, 0.01, 0.005, 0.002] {
            let counts: Vec<usize> = configs
                .iter()
                .map(|(_, leaf)| {
                    with_lod_overrides(*leaf, None, || {
                        ids.iter()
                            .filter(|&&id| {
                                let s = pool.get(id).expect("shape");
                                pool.children_of(id).is_empty()
                                    && !super::cull::is_subpixel_leaf(
                                        s,
                                        &pool,
                                        scale * 2.0,
                                        &Modifiers::new(),
                                        &crate::render::text::EmptyTextLayoutProvider,
                                    )
                            })
                            .count()
                    })
                })
                .collect();
            print!(" | @{scale}: {}/{}/{}", counts[0], counts[1], counts[2]);
        }
        println!();
    }
}

/// While moving, thin strokes and line art keep their pixels instead of breaking apart.
#[test]
fn fast_mode_keeps_thin_features_whole() {
    for (name, pool) in fast_mode_fixtures() {
        for dpr in [1.0f32, 2.0] {
            for scale in [1.0f32, 0.75, 0.5, 0.35, 0.25] {
                let (lost, _, _) = compare(
                    &render_alpha_mode(&pool, scale, dpr, false),
                    &render_alpha_mode(&pool, scale, dpr, true),
                );
                assert!(
                    lost <= 0.03,
                    "{name} at scale {scale} dpr {dpr} lost {:.0}% of its ink while moving",
                    lost * 100.0
                );
            }
        }
    }
}

fn fast_mode_fixtures() -> Vec<(&'static str, ShapesPool)> {
    let mut rects = ShapesPool::new();
    rects.upsert(frame(1, 4.0, 4.0, 24.0));
    rects.upsert(Shape {
        id: 2,
        parent: 1,
        kind: Kind::Rect,
        x: 2.0,
        y: 2.0,
        w: 20.0,
        h: 20.0,
        strokes: stroke(1.0),
        ..Shape::default()
    });
    let mut per_side = ShapesPool::new();
    per_side.upsert(frame(1, 4.0, 4.0, 24.0));
    let ring = vec![
        SubPath::new(
            true,
            vec![v(0.0, 0.0), v(20.0, 0.0), v(20.0, 20.0), v(0.0, 20.0)],
        ),
        SubPath::new(
            true,
            vec![v(0.5, 0.5), v(19.5, 0.5), v(19.5, 16.0), v(0.5, 16.0)],
        ),
    ];
    let mut border = stroke(4.0);
    border[0].border_contour = Some(PathData {
        fill_rule: FillRule::EvenOdd,
        sub_paths: ring,
    });
    per_side.upsert(Shape {
        id: 2,
        parent: 1,
        kind: Kind::Rect,
        x: 2.0,
        y: 2.0,
        w: 20.0,
        h: 20.0,
        strokes: border,
        ..Shape::default()
    });
    let mut all = fixtures();
    all.push(("rect-1px-stroke", rects));
    all.push(("rect-per-side-stroke", per_side));
    all
}

#[test]
#[ignore]
fn fast_mode_measure() {
    let all = fast_mode_fixtures();
    for dpr in [1.0f32, 2.0] {
        for (name, pool) in &all {
            print!("{name:>16} dpr {dpr}:");
            for s in [2.0f32, 1.0, 0.75, 0.5, 0.35, 0.25] {
                let rest = render_alpha_mode(pool, s, dpr, false);
                let fast = render_alpha_mode(pool, s, dpr, true);
                let (lost, _, _) = compare(&rest, &fast);
                print!(" {s}:{:.0}%", lost * 100.0);
            }
            println!();
        }
    }
}
