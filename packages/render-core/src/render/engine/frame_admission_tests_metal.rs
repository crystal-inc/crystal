//! Frame admission through real frames: a frame that spent its budget on
//! uploads does not also force a tile, and the next frame gives the owed tiles
//! the budget instead of uploading again. Tile cost is pinned far above any
//! budget and the clock advances a fixed step per read, so every count below
//! is decided by admission rather than by how fast this machine is.
use super::*;
use crate::render::{FrameType, InstantClock, Viewport};
use crate::scene::paint_data::ImageRef;
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ROOT_PARENT;

const IMAGES: u32 = 6;

/// Every read advances the clock by one millisecond.
struct StepClock(std::cell::Cell<f64>);

impl crate::render::Clock for StepClock {
    fn now_ms(&self) -> f64 {
        let now = self.0.get();
        self.0.set(now + 1.0);
        now
    }
}

fn step_clock() -> StepClock {
    StepClock(std::cell::Cell::new(0.0))
}

fn rgba(w: u32, h: u32, seed: u8) -> Vec<u8> {
    (0..w * h)
        .flat_map(|i| [seed, (i % 251) as u8, 255 - seed, 255])
        .collect()
}

fn image_page() -> RenderState {
    let (ctx, screen) =
        crate::platform::metal::offscreen_pair(512, 512).expect("actual Metal required");
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut state);
    for i in 0..IMAGES {
        state.pool.upsert(Shape {
            id: 10 + i,
            parent: ROOT_PARENT,
            kind: Kind::Image,
            x: 20. + (i % 3) as f32 * 160.,
            y: 20. + (i / 3) as f32 * 240.,
            w: 128.,
            h: 128.,
            visible: true,
            opacity: 1.0,
            image: Some(ImageRef {
                asset_id: 100 + i,
                ..Default::default()
            }),
            ..Default::default()
        });
        state.register_asset_rgba(100 + i, rgba(128, 128, 40), 128, 128);
    }
    super::tiles::reindex_grid(&mut state);
    for _ in 0..32 {
        if state.render(1000., &InstantClock::new()) == FrameType::Full {
            break;
        }
    }
    state
}

#[test]
fn uploads_and_an_unaffordable_tile_alternate_instead_of_stacking() {
    let mut state = image_page();
    assert_eq!(state.resident_image_textures(), IMAGES as usize);
    // Every image is replaced: each needs an upload, and its tiles repaint.
    for i in 0..IMAGES {
        state.register_asset_rgba(100 + i, rgba(128, 128, 200), 128, 128);
    }
    // A tile is known to cost more than any frame.
    state.admission.tile = super::frame_admission::WorkCost::default();
    state.admission.tile.observe(1.0e6, 1.0);

    state.render(16., &step_clock());
    let uploading = crate::metrics::frame_metrics();
    assert!(uploading.image_uploads > 0, "the frame uploads");
    assert_eq!(
        uploading.tiles_painted, 0,
        "and does not force a tile on top"
    );
    assert!(uploading.tiles_pending_remaining > 0);

    state.render(16., &step_clock());
    let painting = crate::metrics::frame_metrics();
    assert_eq!(
        painting.image_uploads, 0,
        "the next frame belongs to the owed tiles"
    );
    assert!(painting.tiles_painted > 0, "and paints one item of them");
    assert!(
        painting.tiles_painted <= 4,
        "only the forced item: no other fits"
    );

    // Both kinds of work still finish.
    for _ in 0..200 {
        state.render(16., &step_clock());
    }
    let settled = crate::metrics::frame_metrics();
    assert_eq!(settled.tiles_pending_remaining, 0);
    assert_eq!(settled.image_uploads, 0);
}
