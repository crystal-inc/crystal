//! Paints the chrome (names, outlines, handles, guides) over a picture on its
//! way to the display, for the camera that picture is shown at.
//!
//! While a zoom moves finished scenes to newer cameras, nothing with a fixed
//! size on the screen may be scaled along. The renderer then leaves the chrome
//! out of the scene and the presenter adds it last: the same code as in a
//! painted frame, and so the same pixels. It has a Skia context of its own,
//! because the renderer's belongs to a thread that may be busy for long.

use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_metal::{MTLCommandQueue, MTLTexture};
use skia_safe::{
    gpu::{self, backend_render_targets, mtl, SurfaceOrigin},
    ColorType,
};
use std::sync::Arc;

use super::zoom_overview::make_overview;
use crate::native_api::CameraPose;
use crate::render::chrome::paint_chrome;
use crate::render::{RenderState, Viewport};
use crate::scene::chrome_state::{
    ChromeBox, ChromeCornerHandles, ChromeLabel, ChromeLabelAlign, ChromeLabelPill,
    ChromeSelection, ChromeState,
};
use crate::text::fonts::FontStore;

/// GPU memory for glyphs, masks and buffers between two pictures.
const CACHE_BYTES: usize = 8 << 20;
const GLYPH_BYTES: usize = 1 << 20;

/// What a finished scene left out, and the camera it was painted for.
#[derive(Clone)]
pub(super) struct FrameChrome {
    state: Arc<ChromeState>,
    viewport: Viewport,
    show_labels: bool,
}

impl FrameChrome {
    pub(super) fn left_out_of(state: &RenderState) -> Option<Self> {
        let (chrome, viewport, show_labels) = state.chrome_left_out()?;
        Some(Self {
            state: Arc::clone(chrome),
            viewport,
            show_labels,
        })
    }

    #[cfg(test)]
    pub(super) fn for_test(state: ChromeState, viewport: Viewport) -> Self {
        Self {
            state: Arc::new(state),
            viewport,
            show_labels: true,
        }
    }

    /// The camera under which the chrome lies on the scene as `projection` moves it.
    fn viewport(&self, [scale, x, y]: [f32; 3]) -> Viewport {
        let factor = self.viewport.factor();
        Viewport {
            scale: self.viewport.scale / scale,
            tx: self.viewport.tx - x / factor,
            ty: self.viewport.ty - y / factor,
            ..self.viewport
        }
    }
}

pub(super) struct ChromePainter {
    skia: gpu::DirectContext,
    fonts: FontStore,
}

// SAFETY: Skia lets a context change threads as long as one uses it at a time.
// Its owner keeps it behind a lock.
unsafe impl Send for ChromePainter {}

impl ChromePainter {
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
        let viewport = Viewport {
            tx: 0.,
            ty: 0.,
            scale: 1.,
            dpr: 1.,
            surface_w: 128.,
            surface_h: 128.,
        };
        let pose = CameraPose::from_viewport(viewport);
        let (_, _, scratch) = make_overview(&device, &mut skia, pose, (128, 128))?;
        let mut painter = Self {
            skia,
            fonts: FontStore::for_labels(),
        };
        let sample = FrameChrome {
            state: Arc::new(sample()),
            viewport,
            show_labels: true,
        };
        painter.paint(&scratch.texture, &sample, [1., 0., 0.])?;
        Some(painter)
    }

    /// Add `chrome` to `target`, which already holds the scene as `projection`
    /// moved it.
    pub(super) fn paint(
        &mut self,
        target: &ProtocolObject<dyn MTLTexture>,
        chrome: &FrameChrome,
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
        paint_chrome(
            surface.canvas(),
            &chrome.state,
            &chrome.viewport(projection),
            &self.fonts,
            chrome.show_labels,
        );
        self.skia
            .flush_and_submit_surface(&mut surface, None)
            .ok()?;
        Some(())
    }

    pub(super) fn release_resources(&mut self) {
        self.skia.free_gpu_resources();
    }
}

/// One of everything a zoom usually meets, so that its shaders are compiled.
fn sample() -> ChromeState {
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
    ChromeState {
        selection: vec![ChromeSelection {
            contour: Vec::new(),
            bbox: bbox.clone(),
            uses_component_accent: false,
            is_primary: true,
            show_handles: true,
            is_drop_target: false,
            handle_mask: 0xFF,
        }],
        corner_handles: vec![ChromeCornerHandles {
            bbox,
            radii: [0.; 4],
        }],
        labels: vec![label(20., None), label(36., Some(pill))],
        selection_color: 0x0D99FFFF,
        ..ChromeState::default()
    }
}
