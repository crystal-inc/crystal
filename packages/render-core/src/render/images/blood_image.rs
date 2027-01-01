//! Value-only ABI for image geometry. Skia images, paints and contexts stay
//! with the caller; the Blood routines only access these scalar records.
use skia_safe::Rect;

use super::DetailWant;
use crate::scene::paint_data::{ImageFit, ImageRef};

const IDENTITY_CROP: [f32; 6] = [1., 0., 0., 0., 1., 0.];

#[derive(Default)]
#[repr(C)]
struct FloatSize {
    width: f32,
    height: f32,
}

impl From<(f32, f32)> for FloatSize {
    fn from((width, height): (f32, f32)) -> Self {
        Self { width, height }
    }
}

#[derive(Default)]
#[repr(C)]
struct PixelSize {
    width: u32,
    height: u32,
}

impl From<(u32, u32)> for PixelSize {
    fn from((width, height): (u32, u32)) -> Self {
        Self { width, height }
    }
}

#[derive(Default)]
#[repr(C)]
pub(crate) struct DetailPlan {
    pub(crate) area: [u32; 4],
    size: PixelSize,
    pub(crate) resolution: f32,
}

impl DetailPlan {
    pub(crate) fn size(&self) -> (u32, u32) {
        (self.size.width, self.size.height)
    }
}

unsafe extern "C" {
    fn crystal_resource_image_fit(fit: u8, w: f32, h: f32, iw: f32, ih: f32, out: *mut [f32; 4]);
    fn crystal_resource_image_crop(iw: f32, ih: f32, crop: *const [f32; 6], out: *mut [f32; 4]);
    fn crystal_resource_source_footprint(
        fit: u8,
        local: *const FloatSize,
        device: *const FloatSize,
        native: *const PixelSize,
        crop: *const [f32; 6],
        tile_scale: f32,
        out: *mut FloatSize,
    );
    fn crystal_resource_export_target(
        dw: f32,
        dh: f32,
        nw: u32,
        nh: u32,
        out: *mut PixelSize,
    ) -> bool;
    fn crystal_resource_upload_target(
        dw: f32,
        dh: f32,
        nw: u32,
        nh: u32,
        cap: u32,
        out: *mut PixelSize,
    ) -> bool;
    fn crystal_resource_image_sampling(mipmapped: bool, texels: f32, hard_edges: bool) -> u8;
    fn crystal_resource_image_period(w: u32, h: u32, tile_scale: f32, out: *mut FloatSize);
    fn crystal_resource_image_tile_matrix(
        w: u32,
        h: u32,
        iw: f32,
        ih: f32,
        tile_scale: f32,
        out: *mut FloatSize,
    );
    fn crystal_resource_image_detail_plan(
        area: *const [f32; 4],
        resolution: f32,
        native: *const PixelSize,
        cap: u32,
        out: *mut DetailPlan,
    ) -> bool;
    fn crystal_resource_image_detail_serves(
        held: *const [f32; 4],
        held_resolution: f32,
        area: *const [f32; 4],
        resolution: f32,
        native: *const PixelSize,
        cap: u32,
        hard_edges: bool,
        slack: f32,
    ) -> bool;
}

fn edges(rect: Rect) -> [f32; 4] {
    [rect.left, rect.top, rect.right, rect.bottom]
}

pub(super) fn fit(fit: ImageFit, w: f32, h: f32, iw: f32, ih: f32) -> Rect {
    let mut out = [0.; 4];
    crate::blood::checked(|| unsafe {
        crystal_resource_image_fit(fit.to_byte(), w, h, iw, ih, &mut out)
    });
    let [l, t, r, b] = out;
    Rect::from_ltrb(l, t, r, b)
}

pub(super) fn crop(iw: f32, ih: f32, crop: Option<[f32; 6]>) -> Rect {
    let mut out = [0.; 4];
    let crop = crop.unwrap_or(IDENTITY_CROP);
    crate::blood::checked(|| unsafe { crystal_resource_image_crop(iw, ih, &crop, &mut out) });
    let [l, t, r, b] = out;
    Rect::from_ltrb(l, t, r, b)
}

pub(super) fn footprint(
    image: &ImageRef,
    local: (f32, f32),
    device: (f32, f32),
    native: (u32, u32),
) -> (f32, f32) {
    let mut out = FloatSize::default();
    crate::blood::checked(|| unsafe {
        crystal_resource_source_footprint(
            image.fit.to_byte(),
            &local.into(),
            &device.into(),
            &native.into(),
            &image.crop.unwrap_or(IDENTITY_CROP),
            image.tile_scale.unwrap_or(1.),
            &mut out,
        )
    });
    (out.width, out.height)
}

pub(super) fn export_target(dw: f32, dh: f32, nw: u32, nh: u32) -> Option<(u32, u32)> {
    let mut out = PixelSize::default();
    let valid = crate::blood::checked(|| unsafe {
        crystal_resource_export_target(dw, dh, nw, nh, &mut out)
    });
    valid.then_some((out.width, out.height))
}

pub(super) fn upload_target(dw: f32, dh: f32, nw: u32, nh: u32, cap: u32) -> Option<(u32, u32)> {
    let mut out = PixelSize::default();
    let valid = crate::blood::checked(|| unsafe {
        crystal_resource_upload_target(dw, dh, nw, nh, cap, &mut out)
    });
    valid.then_some((out.width, out.height))
}

pub(super) fn sampling(mipmapped: bool, texels: f32, hard_edges: bool) -> u8 {
    crate::blood::checked(|| unsafe {
        crystal_resource_image_sampling(mipmapped, texels, hard_edges)
    })
}

pub(super) fn period((w, h): (u32, u32), tile_scale: Option<f32>) -> (f32, f32) {
    let mut out = FloatSize::default();
    crate::blood::checked(|| unsafe {
        crystal_resource_image_period(w, h, tile_scale.unwrap_or(1.), &mut out)
    });
    (out.width, out.height)
}

pub(super) fn tile_matrix(
    (w, h): (u32, u32),
    (iw, ih): (f32, f32),
    tile_scale: Option<f32>,
) -> (f32, f32) {
    let mut out = FloatSize::default();
    crate::blood::checked(|| unsafe {
        crystal_resource_image_tile_matrix(w, h, iw, ih, tile_scale.unwrap_or(1.), &mut out)
    });
    (out.width, out.height)
}

pub(crate) fn detail_plan(want: DetailWant, native: (u32, u32), cap: u32) -> Option<DetailPlan> {
    let mut out = DetailPlan::default();
    let valid = crate::blood::checked(|| unsafe {
        crystal_resource_image_detail_plan(
            &edges(want.region),
            want.texels_per_source_px,
            &native.into(),
            cap,
            &mut out,
        )
    });
    valid.then_some(out)
}

pub(crate) fn detail_serves(
    region: Rect,
    resolution: f32,
    want: &DetailWant,
    native: (u32, u32),
    cap: u32,
    slack: f32,
) -> bool {
    crate::blood::checked(|| unsafe {
        crystal_resource_image_detail_serves(
            &edges(region),
            resolution,
            &edges(want.region),
            want.texels_per_source_px,
            &native.into(),
            cap,
            want.hard_edges,
            slack,
        )
    })
}
