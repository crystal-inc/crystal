//! Paints the overlay (pixel grid, names, outlines, handles, guides and an
//! agent's animations) over a picture on its way to the display, for the camera
//! that picture is shown at.
//!
//! Nothing of a fixed size on the screen may be scaled with a finished scene
//! that is moved to a newer camera. So the renderer leaves the overlay out of
//! every scene and the presenter adds it last, with the code a frame of any
//! other target paints it with, and so with the same pixels. It has a Skia
//! context of its own, because the renderer's belongs to a thread that may be
//! busy for long.

use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_metal::{MTLCommandQueue, MTLTexture};
use skia_safe::{
    gpu::{self, backend_render_targets, mtl, SurfaceOrigin},
    ColorType,
};
use std::{sync::Arc, time::Duration};

use super::zoom_overview::make_overview;
use crate::budget::VramBudget;
use crate::native_api::CameraPose;
use crate::render::coverage::CoverageRasterizer;
use crate::render::overlay::Overlay;
use crate::render::{BackgroundPattern, BackgroundState, Viewport};
use crate::scene::chrome_state::{
    ChromeBox, ChromeContourVertex, ChromeCornerHandles, ChromeLabel, ChromeLabelAlign,
    ChromeLabelPill, ChromeSelection, ChromeState,
};
use crate::text::fonts::FontStore;

/// GPU memory for glyphs, masks and buffers between two pictures.
const CACHE_BYTES: usize = 8 << 20;
const GLYPH_BYTES: usize = 1 << 20;
/// How long a mask of another size waits to be used again.
pub(super) const MASK_KEPT: Duration = Duration::from_millis(100);
/// How long the mask in use stays once nothing moves, as long as the scratch of the
/// renderer does. A mask with room to grow holds as much memory as five pictures.
pub(super) const MASK_AT_REST: Duration = Duration::from_secs(5);

/// The camera under which `overlay` lies on its scene as `projection` moves it.
#[cfg(not(feature = "blood"))]
fn moved_viewport(overlay: &Overlay, [scale, x, y]: [f32; 3]) -> Viewport {
    let factor = overlay.viewport.factor();
    Viewport {
        scale: overlay.viewport.scale / scale,
        tx: overlay.viewport.tx - x / factor,
        ty: overlay.viewport.ty - y / factor,
        ..overlay.viewport
    }
}

#[cfg(feature = "blood")]
fn moved_viewport(overlay: &Overlay, projection: [f32; 3]) -> Viewport {
    CameraPose::from_viewport(overlay.viewport)
        .moved_overlay(projection)
        .viewport()
}

pub(super) struct OverlayPainter {
    skia: gpu::DirectContext,
    fonts: FontStore,
    /// The mask the outlines of several layers share, while there are any.
    coverage: CoverageRasterizer,
}

// SAFETY: Skia lets a context change threads as long as one uses it at a time.
// Its owner keeps it behind a lock.
unsafe impl Send for OverlayPainter {}

impl OverlayPainter {
    /// Its commands follow, in `queue`, what was committed there before.
    /// Compiles the shaders, so call it where nobody waits.
    pub(super) fn new(queue: &Retained<ProtocolObject<dyn MTLCommandQueue>>) -> Option<Self> {
        let device = queue.device();
        // SAFETY: Skia retains both objects for the life of the context.
        let backend = unsafe {
            mtl::BackendContext::new(
                Retained::as_ptr(&device) as mtl::Handle,
                Retained::as_ptr(queue) as mtl::Handle,
            )
        };
        let mut options = crate::render::images::canvas_context_options();
        options.glyph_cache_texture_maximum_bytes = GLYPH_BYTES;
        let mut skia = gpu::direct_contexts::make_metal(&backend, Some(&options))?;
        skia.set_resource_cache_limit(CACHE_BYTES);
        let overlay = sample();
        let pose = CameraPose::from_viewport(overlay.viewport);
        let (_, _, scratch) = make_overview(&device, &mut skia, pose, (128, 128))?;
        let mut painter = Self {
            skia,
            fonts: FontStore::for_labels(),
            coverage: CoverageRasterizer::default(),
        };
        // Once at the scale of the sample, once so close that the pixel grid shows.
        for projection in [[1., 0., 0.], [0.1, 0., 0.]] {
            painter.paint(&scratch.texture, &overlay, projection)?;
        }
        painter.release_mask();
        Some(painter)
    }

    /// Add `overlay` to `target`, which already holds the scene as `projection`
    /// moved it.
    pub(super) fn paint(
        &mut self,
        target: &ProtocolObject<dyn MTLTexture>,
        overlay: &Overlay,
        projection: [f32; 3],
    ) -> Option<()> {
        let size = (target.width() as i32, target.height() as i32);
        // SAFETY: a live texture that Skia retains while it uses it.
        let info = unsafe { mtl::TextureInfo::new(std::ptr::from_ref(target) as mtl::Handle) };
        let mut surface = gpu::surfaces::wrap_backend_render_target(
            &mut self.skia,
            &backend_render_targets::make_mtl(size, &info),
            SurfaceOrigin::TopLeft,
            ColorType::BGRA8888,
            None,
            None,
        )?;
        let mut selection = overlay.chrome.selection.iter();
        let several = selection.any(|selected| !selected.contour.is_empty());
        if several {
            // The mask and the copies it is read through stay for the next picture.
            let limit = overlay.budget.skia_cache_limit_bytes();
            self.skia.set_resource_cache_limit(limit.max(CACHE_BYTES));
        } else {
            self.release_mask();
        }
        let (skia, coverage) = (&mut self.skia, &mut self.coverage);
        overlay.paint(
            surface.canvas(),
            &moved_viewport(overlay, projection),
            &self.fonts,
            |canvas, batches| coverage.draw(skia, canvas, size, overlay.budget, batches),
        );
        self.skia
            .flush_and_submit_surface(&mut surface, None)
            .ok()?;
        self.tidy();
        Some(())
    }

    /// A mask changes its size with the view. Those of the views before go.
    pub(super) fn tidy(&mut self) {
        if self.skia.resource_cache_limit() > CACHE_BYTES {
            self.skia.perform_deferred_cleanup(MASK_KEPT, None);
        }
    }

    /// The GPU memory it holds.
    pub(super) fn bytes(&self) -> usize {
        self.skia.resource_cache_usage().resource_bytes
    }

    #[cfg(test)]
    pub(super) fn keeps_masks(&self) -> bool {
        self.skia.resource_cache_limit() > CACHE_BYTES
    }

    pub(super) fn release_mask(&mut self) {
        self.coverage.clear();
        self.skia.set_resource_cache_limit(CACHE_BYTES);
    }

    pub(super) fn release_resources(&mut self) {
        self.release_mask();
        self.skia.free_gpu_resources();
    }
}

/// One of everything a canvas usually meets, so that its shaders are compiled.
pub(super) fn sample() -> Overlay {
    let bbox = ChromeBox {
        x: 30.,
        y: 40.,
        w: 80.,
        h: 60.,
        ..ChromeBox::default()
    };
    let label = |y: f32, pill| ChromeLabel {
        anchor_x: 10.,
        anchor_y: y,
        tangent_x: 1.,
        tangent_y: 0.,
        normal_x: 0.,
        normal_y: -1.,
        gap_px: 4.,
        font_size: 11.,
        color: 0x808080FF,
        align: ChromeLabelAlign::Start,
        text: "Name 1".to_owned(),
        fit_based_visibility: true,
        pill,
    };
    let pill = ChromeLabelPill {
        background: 0x202020FF,
        border: 0x404040FF,
        pad_x: 4.,
        pad_y: 2.,
        radius: 4.,
    };
    let selected = |contour: Vec<ChromeContourVertex>| ChromeSelection {
        is_primary: contour.is_empty(),
        show_handles: contour.is_empty(),
        contour,
        bbox: bbox.clone(),
        uses_component_accent: false,
        is_drop_target: false,
        handle_mask: 0xFF,
    };
    let corner = |ax: f32, ay: f32, starts_sub_path| ChromeContourVertex {
        ax,
        ay,
        starts_sub_path,
        ..ChromeContourVertex::default()
    };
    let contour = vec![
        corner(5., 5., true),
        corner(60., 20., false),
        corner(60., 70., false),
    ];
    let chrome = ChromeState {
        // Skia paints a small and a large outline with shaders of their own. The
        // close-up shows a large one.
        hover: contour.clone(),
        selection: vec![selected(contour), selected(Vec::new())],
        corner_handles: vec![ChromeCornerHandles {
            bbox: bbox.clone(),
            radii: [0.; 4],
        }],
        labels: vec![label(20., None), label(36., Some(pill))],
        selection_color: 0x0D99FFFF,
        ..ChromeState::default()
    };
    Overlay {
        background: BackgroundState {
            bg_color: 0x1E1E1E,
            dot_color: 0x808080,
            pattern: BackgroundPattern::Plain,
        },
        chrome: Arc::new(chrome),
        animations: None,
        show_labels: true,
        viewport: Viewport {
            tx: 0.,
            ty: 0.,
            scale: 1.,
            dpr: 1.,
            surface_w: 128.,
            surface_h: 128.,
        },
        budget: VramBudget::desktop(),
    }
}
