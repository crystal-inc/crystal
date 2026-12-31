//! What lies over the design and keeps its own size on the screen: the pixel
//! grid, the editor's chrome and the animations of an agent, in this order.
//!
//! A frame paints it last. A target that shows a finished picture at newer
//! cameras takes it as an [`Overlay`] instead and paints it over that picture,
//! so nothing of it is ever scaled. Both use [`OverlayView::paint`].

use std::{collections::HashMap, sync::Arc};

use skia_safe::{Canvas, Image};

use super::animations::{paint::Atlases, player::AnimationPlayer, AnimationClip};
use super::background::{paint_pixel_grid_overlay, BackgroundState};
use super::chrome::paint_chrome_with_strokes;
use super::coverage::StrokeBatch;
use super::images::ImageProvider;
use super::Viewport;
use crate::budget::VramBudget;
use crate::scene::chrome_state::ChromeState;
use crate::text::fonts::FontStore;

pub(crate) struct OverlayView<'a> {
    pub background: &'a BackgroundState,
    pub chrome: &'a ChromeState,
    pub player: Option<&'a AnimationPlayer>,
    pub clips: &'a HashMap<u32, AnimationClip>,
    /// The moment the animations are shown at.
    pub animation_ms: f64,
    pub show_labels: bool,
}

impl OverlayView<'_> {
    /// Whether an animation in view needs another frame.
    pub(crate) fn paint(
        &self,
        canvas: &Canvas,
        viewport: &Viewport,
        fonts: &FontStore,
        images: Atlases<'_, impl ImageProvider>,
        draw_strokes: impl FnMut(&Canvas, &[StrokeBatch]),
    ) -> bool {
        paint_pixel_grid_overlay(canvas, self.background, viewport);
        paint_chrome_with_strokes(
            canvas,
            self.chrome,
            viewport,
            fonts,
            self.show_labels,
            draw_strokes,
        );
        self.animate(canvas, viewport, images)
    }

    pub(crate) fn animate(
        &self,
        canvas: &Canvas,
        viewport: &Viewport,
        images: Atlases<'_, impl ImageProvider>,
    ) -> bool {
        self.player.is_some_and(|player| {
            player.draw(
                canvas,
                viewport,
                images,
                self.clips,
                self.animation_ms,
                self.show_labels,
            )
        })
    }
}

/// The overlay of one frame, to be painted elsewhere and for other cameras.
#[derive(Clone)]
pub(crate) struct Overlay {
    pub background: BackgroundState,
    pub chrome: Arc<ChromeState>,
    pub animations: Option<Arc<PlayingAnimations>>,
    pub show_labels: bool,
    /// The camera the frame was painted for.
    pub viewport: Viewport,
    /// What the scene leaves of the GPU's memory to the outlines of several layers.
    pub budget: VramBudget,
}

pub(crate) struct PlayingAnimations {
    pub player: AnimationPlayer,
    pub clips: Arc<HashMap<u32, AnimationClip>>,
    /// The pictures in view, as pixels: a texture belongs to one context.
    pub images: OverlayImages,
    pub now_ms: f64,
}

#[derive(Clone, Default)]
pub(crate) struct OverlayImages(pub HashMap<u32, Image>);

impl ImageProvider for OverlayImages {
    fn image(&self, asset_id: u32) -> Option<(&Image, bool, (u32, u32))> {
        let image = self.0.get(&asset_id)?;
        Some((image, false, (image.width() as u32, image.height() as u32)))
    }
}

impl Overlay {
    /// Paint it for `viewport`, over a picture of the same frame.
    pub(crate) fn paint(
        &self,
        canvas: &Canvas,
        viewport: &Viewport,
        fonts: &FontStore,
        draw_strokes: impl FnMut(&Canvas, &[StrokeBatch]),
    ) {
        let (no_clips, no_images) = Default::default();
        let animations = self.animations.as_deref();
        let view = OverlayView {
            background: &self.background,
            chrome: &self.chrome,
            player: animations.map(|playing| &playing.player),
            clips: animations.map_or(&no_clips, |playing| &playing.clips),
            animation_ms: animations.map_or(0., |playing| playing.now_ms),
            show_labels: self.show_labels,
        };
        let images = animations.map_or(&no_images, |playing| &playing.images);
        let atlases = if viewport.scale == self.viewport.scale {
            Atlases::Exact(images)
        } else {
            Atlases::Moved(images)
        };
        view.paint(canvas, viewport, fonts, atlases, draw_strokes);
    }
}
