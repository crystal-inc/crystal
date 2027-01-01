//! A still of the settled screen, small enough to keep and to show again before
//! anything else about the file is known.
use super::{alloc_render_target, RenderState};
use skia_safe::{
    AlphaType, BlendMode, ColorType, FilterMode, Image, ImageInfo, MipmapMode, Paint, Rect,
    SamplingOptions,
};

#[cfg(feature = "blood")]
use crate::export::blood::{readback_size, ExportSize};

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_export_still_size(
        width: i32,
        height: i32,
        max_side: i32,
        out: &mut ExportSize,
    ) -> bool;
    fn crystal_export_still_step(from_w: i32, from_h: i32, to_w: i32, to_h: i32) -> ExportSize;
}

/// Tightly packed, unpremultiplied RGBA8888 pixels, row-major, top-left first.
#[derive(Debug, PartialEq, Eq)]
pub struct ScreenStill {
    pub width: i32,
    pub height: i32,
    pub pixels: Vec<u8>,
}

impl RenderState {
    /// What the screen shows after the last `render`, chrome included, with its
    /// longer side reduced to at most `max_side` device pixels. The GPU halves it
    /// step by step, so every screen pixel counts and only the small result
    /// crosses back. `None` without a positive side or when a surface or the
    /// read-back fails.
    pub fn screen_still(&mut self, max_side: i32) -> Option<ScreenStill> {
        let (width, height) = (self.screen.width(), self.screen.height());
        #[cfg(feature = "blood")]
        let (width, height) = {
            let mut size = ExportSize::default();
            crate::blood::checked(|| unsafe {
                crystal_export_still_size(width, height, max_side, &mut size)
            })
            .then_some(size.into())?
        };
        #[cfg(not(feature = "blood"))]
        let (width, height) = {
            let longer = width.max(height);
            if max_side <= 0 || longer <= 0 {
                return None;
            }
            let reduced = |side: i32| {
                if longer <= max_side {
                    return side;
                }
                let side = f64::from(side) * f64::from(max_side) / f64::from(longer);
                (side.round() as i32).max(1)
            };
            (reduced(width), reduced(height))
        };
        super::compose::add_overlay_left_out(self);
        let mut image = self.screen.image_snapshot();
        while image.width() != width || image.height() != height {
            image = self.halved_towards(&image, width, height)?;
        }
        let info = ImageInfo::new(
            (width, height),
            ColorType::RGBA8888,
            AlphaType::Unpremul,
            None,
        );
        #[cfg(feature = "blood")]
        let (row_bytes, total_bytes) = readback_size(width, height)?;
        #[cfg(not(feature = "blood"))]
        let (row_bytes, total_bytes) = (width as usize * 4, width as usize * 4 * height as usize);
        let mut pixels = vec![0_u8; total_bytes];
        image
            .read_pixels_with_context(
                &mut self.ctx,
                &info,
                &mut pixels,
                row_bytes,
                (0, 0),
                skia_safe::image::CachingHint::Disallow,
            )
            .then_some(ScreenStill {
                width,
                height,
                pixels,
            })
    }

    fn halved_towards(&mut self, image: &Image, width: i32, height: i32) -> Option<Image> {
        #[cfg(feature = "blood")]
        let (width, height) = crate::blood::checked(|| unsafe {
            crystal_export_still_step(image.width(), image.height(), width, height)
        })
        .into();
        #[cfg(not(feature = "blood"))]
        let (width, height) = {
            let step = |from: i32, to: i32| to.max(from / 2 + from % 2);
            (step(image.width(), width), step(image.height(), height))
        };
        let mut surface = alloc_render_target(&mut self.ctx, width, height)?;
        let mut paint = Paint::default();
        paint.set_blend_mode(BlendMode::Src);
        surface.canvas().draw_image_rect_with_sampling_options(
            image,
            None,
            Rect::from_iwh(width, height),
            SamplingOptions::new(FilterMode::Linear, MipmapMode::None),
            &paint,
        );
        Some(surface.image_snapshot())
    }
}
