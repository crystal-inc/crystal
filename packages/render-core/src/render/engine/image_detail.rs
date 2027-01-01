//! Preparing image details (`render::images::detail`): the part of an image's
//! source on screen, at the resolution it is drawn, when that is finer than
//! the whole-image texture.
//!
//! Draws report what they would need while tiles bake. After the frame this
//! pass asks the preparation pool for each wanted part, uploads what is ready
//! within the frame's upload budget and repaints the image's tiles, which then
//! draw from it. Until then they draw the whole texture enlarged.

use std::collections::HashMap;

use crate::render::images::DetailWant;

use super::assets::DetailTexture;
use super::raster_prep::{Prepared, Target};
use super::{image_upload_fits, RenderState};

/// How far a detail's resolution may sit from the one a draw needs and still
/// serve it, unless the draw shows hard pixel edges (`DetailWant::hard_edges`).
const RESOLUTION_SLACK: f32 = 1.1;

/// The longest edge a detail texture is prepared at; a want past it is
/// prepared at a lower resolution.
const MAX_DETAIL_EDGE: u32 = 8192;

/// The parts of image sources wanted sharper than the resident detail, by
/// asset, carried until prepared.
#[derive(Default)]
pub(super) struct DetailWants(HashMap<u32, DetailWant>);

impl DetailWants {
    pub(super) fn is_pending(&self) -> bool {
        !self.0.is_empty()
    }
}

/// Fold this frame's wants into the pending ones, then prepare and upload
/// what is ready. Returns whether a detail arrived (its tiles repaint).
pub(super) fn update_image_details(state: &mut RenderState) -> bool {
    for (asset, want) in state.assets.take_detail_wants() {
        let Some(entry) = state.assets.get(&asset) else {
            continue;
        };
        let served = entry.detail.as_ref().is_some_and(|detail| {
            entry
                .native()
                .is_some_and(|native| serves(detail, &want, native))
        });
        if served || !whole_falls_short(entry, &want) {
            continue;
        }
        let pending = state.image_detail_wants.0.entry(asset).or_insert(want);
        *pending = if same_resolution(pending.texels_per_source_px, want.texels_per_source_px) {
            pending.union(want)
        } else {
            want
        };
    }
    let mut arrived = false;
    let wanted: Vec<(u32, DetailWant)> = state
        .image_detail_wants
        .0
        .iter()
        .map(|(&a, &w)| (a, w))
        .collect();
    for (asset, want) in wanted {
        match prepare(state, asset, want) {
            Step::Waiting => {}
            Step::Done(uploaded) => {
                state.image_detail_wants.0.remove(&asset);
                if uploaded {
                    super::resource_needs::invalidate_resource_users(
                        state,
                        asset,
                        super::resource_needs::ResourceChange::Resolution,
                    );
                    arrived = true;
                }
            }
        }
    }
    arrived
}

enum Step {
    Waiting,
    /// Settled; `true` when a detail was uploaded.
    Done(bool),
}

fn prepare(state: &mut RenderState, asset: u32, want: DetailWant) -> Step {
    let Some(entry) = state.assets.get_mut(&asset) else {
        return Step::Done(false);
    };
    if !whole_falls_short(entry, &want) {
        return Step::Done(false);
    }
    // Without a source here the pool decodes it, or (the web worker) keeps it.
    let source = entry.cpu_source.clone();
    let Some(native) = entry.native() else {
        return Step::Done(false);
    };
    let Some((region, size, texels)) = plan(want, native) else {
        return Step::Done(false);
    };
    let target = Target::Region { region, size };
    let registration = entry.registration.clone();
    let raster = match state
        .raster_prep
        .request(asset, &registration, source.as_ref(), &[], target)
    {
        Prepared::Pending => return Step::Waiting,
        // A source decoded for this asset stays: the region is prepared from
        // it next frame rather than decoded again.
        Prepared::Decoded(decoded) => {
            entry.set_cpu_source(Some(decoded));
            return Step::Waiting;
        }
        Prepared::Ready {
            raster: Some(raster),
            decoded,
            ..
        } => {
            if decoded.is_some() {
                entry.set_cpu_source(decoded);
            }
            raster
        }
        Prepared::Ready { raster: None, .. } | Prepared::Failed => return Step::Done(false),
    };
    let bytes = (size.0 as f64) * (size.1 as f64) * 4.0;
    if !image_upload_fits(bytes) {
        state
            .raster_prep
            .keep(asset, &registration, raster, size, target);
        return Step::Waiting;
    }
    let (image, _) = super::raster::upload_raster(&raster, &mut state.ctx, false);
    crate::metrics::bump_image_uploads(bytes as u64);
    let [left, top, right, bottom] = region;
    let entry = state.assets.get_mut(&asset).expect("asset checked above");
    entry.detail = Some(DetailTexture {
        image,
        region: skia_safe::Rect::from_ltrb(left as f32, top as f32, right as f32, bottom as f32),
        texels_per_source_px: texels,
    });
    Step::Done(true)
}

/// The source region (whole source pixels), texture size and resolution a
/// detail for `want` is prepared at, or `None` when it would hold nothing
/// finer than the source itself already is.
#[cfg(not(feature = "blood"))]
fn plan(want: DetailWant, native: (u32, u32)) -> Option<([u32; 4], (u32, u32), f32)> {
    let left = want.region.left.floor().max(0.0) as u32;
    let top = want.region.top.floor().max(0.0) as u32;
    let right = (want.region.right.ceil().max(0.0) as u32).min(native.0);
    let bottom = (want.region.bottom.ceil().max(0.0) as u32).min(native.1);
    if right <= left || bottom <= top {
        return None;
    }
    let (w, h) = (right - left, bottom - top);
    let edge = w.max(h) as f32;
    let texels = want
        .texels_per_source_px
        .min(1.0)
        .min(MAX_DETAIL_EDGE as f32 / edge);
    if texels.is_nan() || texels <= 0.0 {
        return None;
    }
    let size = (
        ((w as f32 * texels).ceil() as u32).clamp(1, w),
        ((h as f32 * texels).ceil() as u32).clamp(1, h),
    );
    Some(([left, top, right, bottom], size, texels))
}

#[cfg(feature = "blood")]
fn plan(want: DetailWant, native: (u32, u32)) -> Option<([u32; 4], (u32, u32), f32)> {
    use crate::render::images::blood_image;
    let plan = blood_image::detail_plan(want, native, MAX_DETAIL_EDGE)?;
    Some((plan.area, plan.size(), plan.resolution))
}

/// Whether the whole-image texture the asset is being brought to is coarser
/// than `want`. A draw that enlarged a texture about to be replaced at its
/// footprint asks for nothing the replacement will not give.
fn whole_falls_short(entry: &super::assets::AssetEntry, want: &DetailWant) -> bool {
    let Some((native_w, _)) = entry.native() else {
        return false;
    };
    let whole = entry.target_px.0 as f32 / native_w.max(1) as f32;
    let slack = if want.hard_edges {
        1.0
    } else {
        RESOLUTION_SLACK
    };
    whole * slack < want.texels_per_source_px.min(1.0)
}

/// Whether `detail` is what `want` would be prepared as (`plan`): it covers
/// that region at about that resolution, or at least at it for hard pixel edges.
/// Compared with the plan, not the raw
/// want, so a want reaching a hair past the source's edge or past the largest
/// texture is served by the detail made for it rather than prepared again.
fn serves(detail: &DetailTexture, want: &DetailWant, native: (u32, u32)) -> bool {
    serves_region(detail.region, detail.texels_per_source_px, want, native)
}

#[cfg(not(feature = "blood"))]
fn serves_region(
    region: skia_safe::Rect,
    texels_per_source_px: f32,
    want: &DetailWant,
    native: (u32, u32),
) -> bool {
    let Some(([left, top, right, bottom], _, texels)) = plan(*want, native) else {
        return true;
    };
    let covers = region.left <= left as f32
        && region.top <= top as f32
        && region.right >= right as f32
        && region.bottom >= bottom as f32;
    let fine_enough = if want.hard_edges {
        texels_per_source_px >= texels
    } else {
        same_resolution(texels_per_source_px, texels)
    };
    covers && fine_enough
}

#[cfg(feature = "blood")]
fn serves_region(
    region: skia_safe::Rect,
    texels_per_source_px: f32,
    want: &DetailWant,
    native: (u32, u32),
) -> bool {
    crate::render::images::blood_image::detail_serves(
        region,
        texels_per_source_px,
        want,
        native,
        MAX_DETAIL_EDGE,
        RESOLUTION_SLACK,
    )
}

fn same_resolution(a: f32, b: f32) -> bool {
    a <= b * RESOLUTION_SLACK && b <= a * RESOLUTION_SLACK
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::Rect;

    /// The detail prepared for a want serves it, even when the want reaches a
    /// hair past the source's edge or past the largest texture; otherwise it
    /// would be prepared, uploaded and repainted again every frame.
    #[test]
    fn the_detail_made_for_a_want_serves_it() {
        let native = (3000, 2000);
        let made = |want: DetailWant| {
            let ([l, t, r, b], _, texels) = plan(want, native).expect("a plan");
            (
                Rect::from_ltrb(l as f32, t as f32, r as f32, b as f32),
                texels,
            )
        };
        for want in [
            // Past the right edge by float error.
            DetailWant {
                region: Rect::from_ltrb(2000.0, 100.0, 3_000.000_2, 900.0),
                texels_per_source_px: 0.9,
                hard_edges: false,
            },
            // Longer than the largest texture: prepared at a lower resolution.
            DetailWant {
                region: Rect::from_ltrb(0.0, 0.0, 3000.0, 2000.0),
                texels_per_source_px: 1.0,
                hard_edges: true,
            },
        ] {
            let (region, texels) = made(want);
            assert!(
                serves_region(region, texels, &want, native),
                "{want:?} is served by its own detail"
            );
        }
        // A finer want is not served by a coarse detail.
        let coarse = DetailWant {
            region: Rect::from_ltrb(0.0, 0.0, 500.0, 500.0),
            texels_per_source_px: 0.3,
            hard_edges: false,
        };
        let (region, texels) = made(coarse);
        let finer = DetailWant {
            texels_per_source_px: 0.9,
            ..coarse
        };
        assert!(!serves_region(region, texels, &finer, native));
    }

    #[test]
    fn a_plan_holds_the_wanted_part_at_its_resolution_within_the_source() {
        let want = |region, texels_per_source_px| DetailWant {
            region,
            texels_per_source_px,
            hard_edges: false,
        };
        let native = (8000, 6000);
        // A quarter of the source, drawn at half its resolution.
        assert_eq!(
            plan(
                want(Rect::from_ltrb(1000.4, 500.0, 3000.0, 2000.6), 0.5),
                native
            ),
            Some(([1000, 500, 3000, 2001], (1000, 751), 0.5))
        );
        // Past the source's pixels: never above them.
        assert_eq!(
            plan(want(Rect::from_ltrb(-10.0, 0.0, 100.0, 50.0), 3.0), native),
            Some(([0, 0, 100, 50], (100, 50), 1.0))
        );
        // A part longer than the largest texture comes down to fit.
        let wide = Rect::from_ltrb(0.0, 0.0, 12000.0, 4000.0);
        let (_, size, _) = plan(want(wide, 1.0), (12000, 6000)).unwrap();
        assert_eq!(size, (MAX_DETAIL_EDGE, 2731));
        assert_eq!(
            plan(
                want(Rect::from_ltrb(9000.0, 0.0, 9100.0, 10.0), 1.0),
                native
            ),
            None
        );
    }
}
