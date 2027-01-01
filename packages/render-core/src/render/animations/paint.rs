//! Backend-neutral animation composition. All geometry is projected with the
//! current camera; stroke widths and screen placements scale only with DPR.
#[cfg(feature = "blood")]
use super::blood_geometry;
use super::player::{phase, AnimationPlayer, Placement};
use super::{AnimationClip, ImageVariant, Primitive, Sample};
use crate::render::{images::ImageProvider, Viewport};
use skia_safe::{
    canvas::SrcRectConstraint, BlendMode, Canvas, ClipOp, Color, FilterMode, Matrix, MipmapMode,
    Paint, PathBuilder, Point, Rect, SamplingOptions,
};
use std::collections::HashMap;

type Affine = [f32; 6];
fn map(m: Affine, x: f32, y: f32) -> Point {
    Point::new(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
}
fn matrix(m: Affine) -> Matrix {
    Matrix::new_all(m[0], m[2], m[4], m[1], m[3], m[5], 0., 0., 1.)
}
#[cfg(not(feature = "blood"))]
fn mul(a: Affine, b: Affine) -> Affine {
    let p = map(a, b[4], b[5]);
    [
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        p.x,
        p.y,
    ]
}
#[cfg(not(feature = "blood"))]
fn placement(p: &Placement, bounds: [f32; 4], vp: &Viewport) -> Affine {
    let [x, y, w, h] = bounds;
    let [a, b, c, d, e, f] = match p {
        Placement::World(q) => {
            let k = vp.factor();
            [
                (q[2] - q[0]) * k / w,
                (q[3] - q[1]) * k / w,
                (q[6] - q[0]) * k / h,
                (q[7] - q[1]) * k / h,
                (q[0] + vp.tx) * k,
                (q[1] + vp.ty) * k,
            ]
        }
        Placement::Screen {
            anchor,
            offset,
            size,
            rotation,
        } => {
            let (s, c) = rotation.sin_cos();
            let d = vp.dpr;
            [
                c * size[0] * d / w,
                s * size[0] * d / w,
                -s * size[1] * d / h,
                c * size[1] * d / h,
                (anchor[0] + vp.tx) * vp.factor() + offset[0] * d,
                (anchor[1] + vp.ty) * vp.factor() + offset[1] * d,
            ]
        }
    };
    [a, b, c, d, e - a * x - c * y, f - b * x - d * y]
}
fn rect_path(bounds: [f32; 4], m: Affine) -> skia_safe::Path {
    let [a, b, c, d] = projected_bounds(bounds, m);
    let mut p = PathBuilder::new();
    p.move_to(a).line_to(b).line_to(c).line_to(d).close();
    p.detach()
}
#[cfg(not(feature = "blood"))]
fn overlaps(points: impl Iterator<Item = Point>, vp: &Viewport, outset: f32) -> bool {
    let (mut x0, mut y0, mut x1, mut y1) = (
        f32::INFINITY,
        f32::INFINITY,
        f32::NEG_INFINITY,
        f32::NEG_INFINITY,
    );
    for p in points {
        x0 = x0.min(p.x);
        y0 = y0.min(p.y);
        x1 = x1.max(p.x);
        y1 = y1.max(p.y);
    }
    x1 + outset >= 0.
        && y1 + outset >= 0.
        && x0 - outset <= vp.surface_w
        && y0 - outset <= vp.surface_h
}
#[cfg(not(feature = "blood"))]
fn visible_bounds(bounds: [f32; 4], m: Affine, vp: &Viewport) -> bool {
    let [x, y, w, h] = bounds;
    w > 0.
        && h > 0.
        && overlaps(
            [
                map(m, x, y),
                map(m, x + w, y),
                map(m, x + w, y + h),
                map(m, x, y + h),
            ]
            .into_iter(),
            vp,
            1.,
        )
}
#[cfg(not(feature = "blood"))]
fn projected_bounds(bounds: [f32; 4], m: Affine) -> [Point; 4] {
    let [x, y, w, h] = bounds;
    [
        map(m, x, y),
        map(m, x + w, y),
        map(m, x + w, y + h),
        map(m, x, y + h),
    ]
}

/// Clip one common segment interval against the viewport and local clip's
/// half-planes. Segment AABBs alone mistake an enclosing diamond for visible
/// edges. Expand each boundary by the non-scaling stroke/AA support in pixels.
#[cfg(not(feature = "blood"))]
fn segment_visible(
    a: Point,
    b: Point,
    vp: &Viewport,
    outset: f32,
    clip: Option<&[Point; 4]>,
) -> bool {
    let viewport = [
        Point::new(0., 0.),
        Point::new(vp.surface_w, 0.),
        Point::new(vp.surface_w, vp.surface_h),
        Point::new(0., vp.surface_h),
    ];
    let (mut start, mut end) = (0f64, 1f64);
    for polygon in std::iter::once(&viewport).chain(clip) {
        let area: f64 = (0..4)
            .map(|i| {
                let p = polygon[i];
                let q = polygon[(i + 1) % 4];
                p.x as f64 * q.y as f64 - p.y as f64 * q.x as f64
            })
            .sum();
        if area == 0. {
            return false;
        }
        let winding = area.signum();
        for i in 0..4 {
            let p = polygon[i];
            let q = polygon[(i + 1) % 4];
            let dx = q.x as f64 - p.x as f64;
            let dy = q.y as f64 - p.y as f64;
            let margin = outset as f64 * dx.hypot(dy);
            let distance = |point: Point| {
                winding * (dx * (point.y as f64 - p.y as f64) - dy * (point.x as f64 - p.x as f64))
                    + margin
            };
            let from = distance(a);
            let to = distance(b);
            if from < 0. && to < 0. {
                return false;
            }
            if from < 0. {
                start = start.max(from / (from - to));
            } else if to < 0. {
                end = end.min(from / (from - to));
            }
            if start > end {
                return false;
            }
        }
    }
    true
}
#[cfg(not(feature = "blood"))]
fn visible(p: &Primitive, m: Affine, vp: &Viewport, clip: Option<&[Point; 4]>) -> bool {
    if p.kind == 2 {
        let n = p.points.len();
        (0..n.saturating_sub(if p.closed { 0 } else { 1 })).any(|i| {
            let a = p.points[i];
            let b = p.points[(i + 1) % n];
            segment_visible(
                map(m, a[0], a[1]),
                map(m, b[0], b[1]),
                vp,
                p.width_css_px * vp.dpr * 0.5 + 1.,
                clip,
            )
        })
    } else {
        visible_bounds(p.bounds, m, vp)
    }
}
#[cfg(not(feature = "blood"))]
fn potentially_visible(p: &Primitive, m: Affine, vp: &Viewport, clip: Option<&[Point; 4]>) -> bool {
    p.samples
        .any_visible_pose(|transform| visible(p, mul(m, transform), vp, clip))
}
/// Separating-axis test for the convex hull of a line's four swept endpoints
/// against the viewport enlarged by stroke and antialiasing support. The hull
/// is the swept parallelogram for translation and bounds rotating segments.
#[cfg(not(feature = "blood"))]
fn swept_stroke_intersects(points: [Point; 4], vp: &Viewport, outset: f32) -> bool {
    if !overlaps(points.into_iter(), vp, outset) {
        return false;
    }
    let center = (f64::from(vp.surface_w) / 2., f64::from(vp.surface_h) / 2.);
    let half_size = (center.0 + f64::from(outset), center.1 + f64::from(outset));
    for (i, a) in points.iter().enumerate() {
        for b in &points[i + 1..] {
            // Among all endpoint pairs are the normals of every hull edge.
            let nx = f64::from(a.y) - f64::from(b.y);
            let ny = f64::from(b.x) - f64::from(a.x);
            let radius = nx.abs() * half_size.0 + ny.abs() * half_size.1;
            let mut min = f64::INFINITY;
            let mut max = f64::NEG_INFINITY;
            for p in points {
                let projection =
                    (f64::from(p.x) - center.0) * nx + (f64::from(p.y) - center.1) * ny;
                min = min.min(projection);
                max = max.max(projection);
            }
            if min > radius || max < -radius {
                return false;
            }
        }
    }
    true
}
/// A moving primitive can enter the viewport between two off-screen placements.
/// Coordinates interpolate along a straight segment under cubic easing.
#[cfg(not(feature = "blood"))]
fn swept_visible(p: &Primitive, from: Affine, to: Affine, vp: &Viewport) -> bool {
    p.samples.any_visible_pose(|transform| {
        let a = mul(from, transform);
        let b = mul(to, transform);
        if p.kind != 2 {
            return overlaps(
                projected_bounds(p.bounds, a)
                    .into_iter()
                    .chain(projected_bounds(p.bounds, b)),
                vp,
                1.,
            );
        }
        let n = p.points.len();
        (0..n.saturating_sub(if p.closed { 0 } else { 1 })).any(|index| {
            let u = p.points[index];
            let v = p.points[(index + 1) % n];
            swept_stroke_intersects(
                [
                    map(a, u[0], u[1]),
                    map(a, v[0], v[1]),
                    map(b, u[0], u[1]),
                    map(b, v[0], v[1]),
                ],
                vp,
                p.width_css_px * vp.dpr * 0.5 + 1.,
            )
        })
    })
}
fn preferred_variants(p: &Primitive, m: Affine) -> impl Iterator<Item = &ImageVariant> {
    #[cfg(not(feature = "blood"))]
    let split = {
        let density = m[0].hypot(m[1]).max(m[2].hypot(m[3]));
        p.variants.partition_point(|v| v.density < density)
    };
    #[cfg(feature = "blood")]
    let split = blood_geometry::atlas_split(&p.variants, &m);
    let (smaller, large_enough) = p.variants.split_at(split);
    large_enough.iter().chain(smaller.iter().rev())
}

pub(crate) enum Atlases<'a, I> {
    Exact(&'a I),
    Moved(&'a I),
}

impl<I: ImageProvider> Atlases<'_, I> {
    fn select<'p>(
        &self,
        p: &'p Primitive,
        m: Affine,
    ) -> Option<(&'p ImageVariant, &skia_safe::Image)> {
        let (images, limit) = match self {
            Self::Exact(images) => (images, 1),
            // A moved picture has only the atlases handed out at its original scale.
            Self::Moved(images) => (images, p.variants.len()),
        };
        preferred_variants(p, m).take(limit).find_map(|v| {
            let (image, _, native) = images.image(v.asset_id)?;
            (native == (v.width, v.height)
                && image.width() as u32 == v.width
                && image.height() as u32 == v.height)
                .then_some((v, image))
        })
    }
}

#[cfg(not(feature = "blood"))]
fn sample(p: &Primitive, time: f32) -> Sample {
    let frames = &p.samples.frames;
    let index = frames
        .partition_point(|s| s.time_ms <= time)
        .saturating_sub(1);
    let a = &frames[index];
    let Some(b) = frames.get(index + 1) else {
        return Sample {
            time_ms: time,
            transform: a.transform,
            opacity: a.opacity,
        };
    };
    let t = ((time - a.time_ms) / (b.time_ms - a.time_ms)).clamp(0., 1.);
    Sample {
        time_ms: time,
        transform: std::array::from_fn(|i| a.transform[i] + (b.transform[i] - a.transform[i]) * t),
        opacity: a.opacity + (b.opacity - a.opacity) * t,
    }
}
#[cfg(feature = "blood")]
fn mul(a: Affine, b: Affine) -> Affine {
    blood_geometry::compose(a, b)
}
#[cfg(feature = "blood")]
fn placement(p: &Placement, bounds: [f32; 4], vp: &Viewport) -> Affine {
    blood_geometry::placement(p, bounds, vp)
}
#[cfg(feature = "blood")]
fn projected_bounds(bounds: [f32; 4], m: Affine) -> [Point; 4] {
    blood_geometry::projected_bounds(bounds, m)
}
#[cfg(feature = "blood")]
fn visible_bounds(bounds: [f32; 4], m: Affine, vp: &Viewport) -> bool {
    blood_geometry::bounds_visible(bounds, m, None, vp)
}
#[cfg(feature = "blood")]
fn visible(p: &Primitive, m: Affine, vp: &Viewport, clip: Option<&[Point; 4]>) -> bool {
    blood_geometry::visible(p, m, vp, clip)
}
#[cfg(feature = "blood")]
fn potentially_visible(p: &Primitive, m: Affine, vp: &Viewport, clip: Option<&[Point; 4]>) -> bool {
    blood_geometry::track_visible(p, m, None, vp, clip)
}
#[cfg(feature = "blood")]
fn swept_visible(p: &Primitive, from: Affine, to: Affine, vp: &Viewport) -> bool {
    blood_geometry::track_visible(p, from, Some(to), vp, None)
}
#[cfg(feature = "blood")]
fn sample(p: &Primitive, time: f32) -> Sample {
    super::blood_timeline::sample(&p.samples.frames, time)
}

fn rgba(value: u32) -> Color {
    Color::from_argb(
        value as u8,
        (value >> 24) as u8,
        (value >> 16) as u8,
        (value >> 8) as u8,
    )
}
impl AnimationPlayer {
    /// Visible selected atlases join the existing admission/budget/LRU owner.
    /// Extents describe the full immutable atlas, never a single frame footprint.
    pub fn image_needs(
        &self,
        clips: &HashMap<u32, AnimationClip>,
        vp: &Viewport,
        show_labels: bool,
        now_ms: f64,
    ) -> HashMap<u32, (u32, u32)> {
        let mut needs = HashMap::new();
        for playing in &self.instances {
            let i = &playing.instance;
            if i.labels && !show_labels {
                continue;
            }
            let Some(clip) = clips.get(&i.clip_id) else {
                continue;
            };
            if clip.bounds[2] <= 0. || clip.bounds[3] <= 0. {
                continue;
            }
            let m = placement(&playing.placed(&self.growth, now_ms).0, clip.bounds, vp);
            let effective_clip = clip.clip.map(|bounds| projected_bounds(bounds, m));
            if clip
                .clip
                .is_some_and(|bounds| !visible_bounds(bounds, m, vp))
            {
                continue;
            }
            let primitives = if i.reduced_motion {
                &clip.reduced_primitives
            } else {
                &clip.primitives
            };
            for p in primitives {
                if let Some(v) = preferred_variants(p, m).next() {
                    if potentially_visible(p, m, vp, effective_clip.as_ref()) {
                        needs.insert(v.asset_id, (v.width, v.height));
                    }
                }
            }
        }
        needs
    }
    pub fn paint(
        &mut self,
        canvas: &Canvas,
        vp: &Viewport,
        images: &impl ImageProvider,
        clips: &HashMap<u32, AnimationClip>,
        now_ms: f64,
        show_labels: bool,
    ) {
        self.frame_demand = self.draw(
            canvas,
            vp,
            Atlases::Exact(images),
            clips,
            now_ms,
            show_labels,
        );
    }

    /// Paint the instances as they stand at `now_ms`. Whether one of them that
    /// is in view changes after it.
    pub(crate) fn draw(
        &self,
        canvas: &Canvas,
        vp: &Viewport,
        images: Atlases<'_, impl ImageProvider>,
        clips: &HashMap<u32, AnimationClip>,
        now_ms: f64,
        show_labels: bool,
    ) -> bool {
        let mut frame_demand = false;
        for playing in &self.instances {
            let i = &playing.instance;
            if i.labels && !show_labels {
                continue;
            }
            let Some(clip) = clips.get(&i.clip_id) else {
                continue;
            };
            if clip.bounds[2] <= 0. || clip.bounds[3] <= 0. {
                continue;
            }
            let elapsed = playing.elapsed(now_ms);
            let fade_elapsed = playing.fade_elapsed(now_ms);
            let (sampled, transitioning) = playing.placed(&self.growth, now_ms);
            let base = placement(&sampled, clip.bounds, vp);
            let primitives = if i.reduced_motion {
                &clip.reduced_primitives
            } else {
                &clip.primitives
            };
            if transitioning {
                let target = placement(&playing.target(), clip.bounds, vp);
                #[cfg(not(feature = "blood"))]
                let clip_can_enter = clip.clip.is_none_or(|r| {
                    overlaps(
                        projected_bounds(r, base)
                            .into_iter()
                            .chain(projected_bounds(r, target)),
                        vp,
                        1.,
                    )
                });
                #[cfg(feature = "blood")]
                let clip_can_enter = clip
                    .clip
                    .is_none_or(|r| blood_geometry::bounds_visible(r, base, Some(target), vp));
                frame_demand |= clip_can_enter
                    && primitives.iter().any(|p| {
                        (p.kind == 0 || i.sampled_tint(p.tint_slot, fade_elapsed) as u8 != 0)
                            && swept_visible(p, base, target, vp)
                    });
            }
            let effective_clip = clip.clip.map(|bounds| projected_bounds(bounds, base));
            if clip
                .clip
                .is_some_and(|bounds| !visible_bounds(bounds, base, vp))
            {
                continue;
            }
            let time = if i.reduced_motion {
                0.
            } else {
                phase(clip, elapsed)
            };
            canvas.save();
            if let Some(bounds) = clip.clip {
                canvas.clip_path(&rect_path(bounds, base), ClipOp::Intersect, true);
            }
            for p in primitives {
                if !potentially_visible(p, base, vp, effective_clip.as_ref()) {
                    continue;
                }
                let (variant, image) = images.select(p, base).unzip();
                if p.kind < 2 && image.is_none() {
                    continue;
                }
                let tint = i.sampled_tint(p.tint_slot, fade_elapsed);
                if i.tint_fade.is_some() && p.kind != 0 && (tint as u8) == 0 {
                    continue;
                }
                frame_demand |= !i.reduced_motion
                    && p.kind != 0
                    && i.tints.get(p.tint_slot as usize).is_some()
                    && i.tint_fade
                        .as_ref()
                        .is_some_and(|f| fade_elapsed < f.start_ms + f.duration_ms);
                // A single authored pose (for example an edit outline) responds to
                // host placement and tint changes, but time cannot move its pixels.
                let changes_with_time =
                    p.samples.frames.len() > 1 || variant.is_some_and(|v| v.frames.len() > 1);
                frame_demand |= changes_with_time && playing.moving(clip, now_ms);
                let s = sample(p, time);
                let m = mul(base, s.transform);
                if s.opacity <= 0. || !visible(p, m, vp, effective_clip.as_ref()) {
                    continue;
                }
                let mut paint = Paint::default();
                paint.set_anti_alias(true);
                paint.set_color(rgba(tint));
                paint.set_alpha_f(paint.alpha_f() * s.opacity);
                if p.kind == 3 {
                    let [x, y, w, h] = p.bounds;
                    canvas.save();
                    canvas.concat(&matrix(m));
                    canvas.draw_rrect(
                        skia_safe::RRect::new_rect_xy(
                            Rect::from_xywh(x, y, w, h),
                            p.radius,
                            p.radius,
                        ),
                        &paint,
                    );
                    canvas.restore();
                } else if p.kind == 2 {
                    let mut path = PathBuilder::new();
                    for (n, pt) in p.points.iter().enumerate() {
                        let pt = map(m, pt[0], pt[1]);
                        if n == 0 {
                            path.move_to(pt);
                        } else {
                            path.line_to(pt);
                        }
                    }
                    if p.closed {
                        path.close();
                    }
                    paint
                        .set_style(skia_safe::paint::Style::Stroke)
                        .set_stroke_width(p.width_css_px * vp.dpr);
                    canvas.draw_path(&path.detach(), &paint);
                } else if let (Some(v), Some(image)) = (variant, image) {
                    if p.kind == 1 {
                        paint.set_color_filter(skia_safe::color_filters::blend(
                            rgba(tint),
                            BlendMode::SrcIn,
                        ));
                        paint.set_alpha_f(s.opacity);
                    } else {
                        paint.set_color(Color::WHITE).set_alpha_f(s.opacity);
                    }
                    #[cfg(not(feature = "blood"))]
                    let (source, destination) = {
                        let idx = v
                            .frames
                            .partition_point(|f| f.time_ms <= time)
                            .saturating_sub(1);
                        let [x, y, w, h] = v.frames[idx].rect;
                        let [dx, dy, dw, dh] = p.bounds;
                        // Subpixel sampling includes the transparent gutter.
                        let padding = v.padding as f32;
                        let px = padding * dw / w;
                        let py = padding * dh / h;
                        (
                            [x - padding, y - padding, w + 2. * padding, h + 2. * padding],
                            [dx - px, dy - py, dw + 2. * px, dh + 2. * py],
                        )
                    };
                    #[cfg(feature = "blood")]
                    let (source, destination) =
                        super::blood_timeline::atlas_rects(&v.frames, time, &p.bounds, v.padding);
                    let [x, y, w, h] = source;
                    let [dx, dy, dw, dh] = destination;
                    canvas.save();
                    canvas.concat(&matrix(m));
                    canvas.draw_image_rect_with_sampling_options(
                        image,
                        Some((&Rect::from_xywh(x, y, w, h), SrcRectConstraint::Strict)),
                        Rect::from_xywh(dx, dy, dw, dh),
                        SamplingOptions::new(FilterMode::Linear, MipmapMode::None),
                        &paint,
                    );
                    canvas.restore();
                }
            }
            canvas.restore();
        }
        frame_demand
    }
}
