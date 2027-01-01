//! Form the ordered pre-paint upload plan from visible and prefetched
//! consumers. The caller supplies immutable registration dimensions.

use super::{AssetFootprint, RenderState};

pub(super) struct Candidate {
    pub(super) id: u32,
    pub(super) footprint: AssetFootprint,
    pub(super) visible: bool,
    pub(super) animation_only: bool,
}

#[cfg(not(feature = "blood"))]
pub(super) fn collect(state: &RenderState) -> Vec<Candidate> {
    use crate::render::images::fit_device_footprint;
    use std::collections::{HashMap, HashSet};

    let factor = state.bake_viewport().factor();
    let mut footprints = HashMap::<u32, AssetFootprint>::new();
    let mut visible_assets = HashSet::new();
    for need in &state.resource_needs.images {
        if need.visible {
            visible_assets.insert(need.asset);
        }
        let (dw, dh) = dimensions(state, need.asset).map_or(
            (need.width * factor, need.height * factor),
            |(native_w, native_h)| {
                fit_device_footprint(
                    need.fit,
                    need.width,
                    need.height,
                    native_w as f32,
                    native_h as f32,
                    factor,
                )
            },
        );
        footprints.entry(need.asset).or_default().accumulate(dw, dh);
    }
    let scene_assets: HashSet<_> = footprints.keys().copied().collect();
    for (&id, &(w, h)) in &state.resource_needs.animation_images {
        visible_assets.insert(id);
        let footprint = footprints.entry(id).or_default();
        footprint.accumulate(w as f32, h as f32);
        footprint.atlas = true;
    }
    let mut plan: Vec<_> = footprints
        .into_iter()
        .map(|(id, footprint)| Candidate {
            id,
            footprint,
            visible: visible_assets.contains(&id),
            animation_only: !scene_assets.contains(&id),
        })
        .collect();
    plan.sort_by_key(|candidate| (!candidate.visible, candidate.id));
    plan
}

#[cfg(feature = "blood")]
#[repr(C)]
struct Need {
    asset: u32,
    native_width: u32,
    native_height: u32,
    width: f32,
    height: f32,
    fit: u8,
    native_known: bool,
    visible: bool,
    atlas: bool,
}

#[cfg(feature = "blood")]
#[derive(Clone, Default)]
#[repr(C)]
struct Aggregate {
    asset: u32,
    max_width: f32,
    max_height: f32,
    min_width: f32,
    min_height: f32,
    visible: bool,
    scene: bool,
    atlas: bool,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_res_image_plan(
        needs: *const Need,
        needs_len: usize,
        factor: f32,
        out: *mut Aggregate,
        out_len: usize,
    ) -> u64;
}

#[cfg(feature = "blood")]
pub(super) fn collect(state: &RenderState) -> Vec<Candidate> {
    let factor = state.bake_viewport().factor();
    let needs = &state.resource_needs.images;
    let animation = &state.resource_needs.animation_images;
    if needs.is_empty() && animation.is_empty() {
        return Vec::new();
    }
    let mut input = Vec::with_capacity(needs.len() + animation.len());
    input.extend(needs.iter().map(|need| {
        let native = dimensions(state, need.asset);
        let (native_width, native_height) = native.unwrap_or((0, 0));
        Need {
            asset: need.asset,
            native_width,
            native_height,
            width: need.width,
            height: need.height,
            fit: need.fit.to_byte(),
            native_known: native.is_some(),
            visible: need.visible,
            atlas: false,
        }
    }));
    input.extend(animation.iter().map(|(&asset, &(width, height))| Need {
        asset,
        width: width as f32,
        height: height as f32,
        native_width: 0,
        native_height: 0,
        fit: 0,
        native_known: false,
        visible: true,
        atlas: true,
    }));
    let mut out = vec![Aggregate::default(); input.len()];
    let count = crate::blood::checked(|| unsafe {
        crystal_res_image_plan(
            input.as_ptr(),
            input.len(),
            factor,
            out.as_mut_ptr(),
            out.len(),
        )
    });
    let count = usize::try_from(count).expect("native resource count");
    assert!(count <= out.len());
    out.truncate(count);
    out.into_iter()
        .map(|entry| Candidate {
            id: entry.asset,
            visible: entry.visible,
            animation_only: !entry.scene,
            footprint: AssetFootprint {
                max_w: entry.max_width,
                max_h: entry.max_height,
                min_w: entry.min_width,
                min_h: entry.min_height,
                atlas: entry.atlas,
            },
        })
        .collect()
}

fn dimensions(state: &RenderState, asset: u32) -> Option<(u32, u32)> {
    state.assets.get(&asset).and_then(|entry| {
        entry
            .native()
            .or_else(|| entry.registration.pixel_dimensions())
    })
}
