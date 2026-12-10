#![cfg(all(feature = "metal", target_os = "macos"))]
//! Cross-feature contract: a submitted Partial frame is never an on-screen
//! completion proof, including text preparation and automatic fidelity restore.

use std::sync::mpsc::{self, Receiver, Sender};
use std::time::Duration;

use render_core::native_api::{
    FramePresentOutcome, FrameTarget, HostConfig, OffscreenTarget, PresentedFrameCallback,
    RenderDrivePolicy, RenderHost, RenderSettleStatus,
};
use render_core::render::{RenderState, Viewport};
use render_core::testing::export_fixture;
use skia_safe::gpu::DirectContext;

const SIZE: i32 = 512;

struct SubmittedFrame {
    partial: bool,
    text_layouts: u32,
    image_uploads: u32,
    completion: Option<PresentedFrameCallback>,
}

struct ObservedTarget(Sender<SubmittedFrame>);

impl ObservedTarget {
    fn submit(
        &self,
        ctx: &mut DirectContext,
        completion: Option<PresentedFrameCallback>,
    ) -> FramePresentOutcome {
        ctx.flush_and_submit().expect("Skia flush");
        let metrics = render_core::metrics::frame_metrics();
        self.0
            .send(SubmittedFrame {
                partial: metrics.frame_type == 1,
                text_layouts: metrics.text_nodes_laid_out,
                image_uploads: metrics.image_uploads,
                completion,
            })
            .expect("test observes every submitted frame");
        FramePresentOutcome::Presented
    }
}

impl FrameTarget for ObservedTarget {
    fn begin_frame(&mut self, _: &mut DirectContext, _: &mut RenderState) -> bool {
        true
    }

    fn end_frame(&mut self, ctx: &mut DirectContext) -> FramePresentOutcome {
        self.submit(ctx, None)
    }

    fn end_frame_observed(
        &mut self,
        ctx: &mut DirectContext,
        completion: PresentedFrameCallback,
    ) -> FramePresentOutcome {
        self.submit(ctx, Some(completion))
    }
}

fn host() -> Option<(RenderHost, Receiver<SubmittedFrame>)> {
    let (sender, receiver) = mpsc::channel();
    let host = RenderHost::spawn(
        move || {
            let mut built = OffscreenTarget::build_metal(SIZE, SIZE)?;
            built.target = Box::new(ObservedTarget(sender));
            Some(built)
        },
        HostConfig {
            viewport: Viewport {
                scale: 0.25,
                dpr: 1.0,
                surface_w: SIZE as f32,
                surface_h: SIZE as f32,
                ..Default::default()
            },
            budget: None,
            frame_budget_ms: 1000.0,
            // One real render at a time, without a race against the autonomous
            // loop; production mutation, scheduling and presentation paths stay.
            render_drive: RenderDrivePolicy::Explicit,
        },
    )
    .ok()?;
    Some((host, receiver))
}

fn step(host: &RenderHost, frames: &Receiver<SubmittedFrame>) -> SubmittedFrame {
    let settled = host.wait_until_full(1, 1000.0).unwrap();
    assert_eq!(settled.frames, 1, "the test drives one outstanding frame");
    let submitted = frames.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(
        submitted.partial,
        settled.status == RenderSettleStatus::Exhausted
    );
    assert_eq!(
        submitted.completion.is_some(),
        !submitted.partial,
        "only a fully settled render may carry a presentation callback"
    );
    submitted
}

#[test]
fn text_preparation_must_finish_before_a_generation_can_be_presented() {
    let Some((host, frames)) = host() else {
        eprintln!("no Metal device; skipping native text/presentation test");
        return;
    };
    host.register_font(1, 1, export_fixture::FONT_BYTES.to_vec(), 400, 0, 0)
        .unwrap();
    assert_eq!(
        host.apply_deltas(export_fixture::scene(export_fixture::Flavor::Amber))
            .unwrap(),
        0
    );
    host.set_background(0xffffff, 0, 0).unwrap();
    let generation = host.read_presentation_state().unwrap().scene_generation;
    let mut laid_out = 0;
    for (partials, _) in (0..40).enumerate() {
        let submitted = step(&host, &frames);
        laid_out += submitted.text_layouts;
        let before = host.read_presentation_state().unwrap();
        assert_eq!(before.scene_generation, generation);
        assert_eq!(before.presented_scene_generation, None);
        if let Some(completion) = submitted.completion {
            assert!(
                partials > 0,
                "fixture must actually cross a preparation boundary"
            );
            assert_eq!(laid_out, export_fixture::TEXT_COUNT);
            completion(1.0);
            assert_eq!(
                host.read_presentation_state()
                    .unwrap()
                    .presented_scene_generation,
                Some(generation)
            );
            host.shutdown();
            return;
        }
    }
    panic!("budgeted text preparation must converge to a presented generation");
}

/// Images sit in rows of 20, 96 world px apart: all on screen at scale 0.25.
fn grid_cell(index: u32) -> (u32, u32) {
    (index % 20, index / 20)
}

fn image_scene(count: u32) -> Vec<u8> {
    use render_core::delta::generated_layout_v2::*;
    let mut out = DELTA_MAGIC_BYTES.to_vec();
    out.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    for id in 1..=count {
        let mut core = vec![0; UPSERT_CORE_SIZE];
        core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
        core[OFFSET_KIND] = KIND_IMAGE;
        core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
        core[OFFSET_BLENDMODE] = BLEND_NORMAL;
        let (column, row) = grid_cell(id - 1);
        for (at, value) in [
            (OFFSET_X, 16.0 + column as f32 * 96.0),
            (OFFSET_Y, 20.0 + row as f32 * 96.0),
            (OFFSET_W, 64.0),
            (OFFSET_H, 64.0),
            (OFFSET_OPACITY, 1.0),
        ] {
            core[at..at + 4].copy_from_slice(&value.to_le_bytes());
        }
        core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
            .copy_from_slice(&SECTION_BIT_IMAGE.to_le_bytes());
        out.extend_from_slice(&[OP_UPSERT, 0, 0, 0]);
        out.extend_from_slice(&((UPSERT_CORE_SIZE + 8) as u32).to_le_bytes());
        out.extend_from_slice(&core);
        out.extend_from_slice(&id.to_le_bytes());
        out.extend_from_slice(&[IMAGE_FIT_FILL, 0, 0, 0]);
    }
    out
}

#[test]
fn budgeted_image_uploads_must_replace_placeholders_before_presentation_proof() {
    let Some((host, frames)) = host() else {
        eprintln!("no Metal device; skipping native images/presentation test");
        return;
    };
    // More than three frames' worth of the per-frame upload count.
    const IMAGES: u32 = 3 * render_core::render::engine::MAX_IMAGE_UPLOADS_PER_FRAME + 1;
    for id in 1..=IMAGES {
        host.register_asset_rgba(id, vec![208, 48, 16, 255], 1, 1)
            .unwrap();
    }
    assert_eq!(host.apply_deltas(image_scene(IMAGES)).unwrap(), 0);
    host.set_background(0xffffff, 0, 0).unwrap();
    let generation = host.read_presentation_state().unwrap().scene_generation;
    let mut uploads = 0;
    for (partials, _) in (0..40).enumerate() {
        let submitted = step(&host, &frames);
        uploads += submitted.image_uploads;
        assert_eq!(
            host.read_presentation_state()
                .unwrap()
                .presented_scene_generation,
            None
        );
        if let Some(completion) = submitted.completion {
            assert!(
                partials >= 3,
                "upload admission must actually span multiple frames"
            );
            assert_eq!(uploads, IMAGES);
            for index in 0..IMAGES {
                let (column, row) = grid_cell(index);
                assert_eq!(
                    host.sample_pixels(12 + column as i32 * 24, 13 + row as i32 * 24, 1, 1)
                        .unwrap(),
                    [208, 48, 16, 255],
                    "Full must contain each image, not its placeholder"
                );
            }
            completion(1.0);
            assert_eq!(
                host.read_presentation_state()
                    .unwrap()
                    .presented_scene_generation,
                Some(generation)
            );
            host.shutdown();
            return;
        }
    }
    panic!("image upload continuation must converge to a presented generation");
}

#[test]
fn automatic_fidelity_restore_keeps_the_previous_receipt_until_full_completion() {
    let Some((host, frames)) = host() else {
        eprintln!("no Metal device; skipping native fidelity/presentation test");
        return;
    };
    let (scene, node) = render_core::testing::tiny_scene_delta_v2();
    assert_eq!(host.apply_deltas(scene).unwrap(), 0);
    host.set_background(0xffffff, 0, 0).unwrap();
    let initial = step(&host, &frames);
    initial.completion.expect("resting tiny scene is complete")(1.0);
    let previous = host.read_presentation_state().unwrap();
    assert_eq!(
        previous.presented_scene_generation,
        Some(previous.scene_generation)
    );

    // Resizing changes the raster. Translating the only root can reuse its
    // full-quality texture immediately and requires no fidelity restore.
    host.set_modifier_box(node, 5.0, 5.0, 50.0, 45.0, 8.0, 0.0, false)
        .unwrap();
    let changed = host.read_presentation_state().unwrap();
    assert!(changed.scene_generation > previous.scene_generation);
    for (partials, _) in (0..20).enumerate() {
        let submitted = step(&host, &frames);
        let before = host.read_presentation_state().unwrap();
        assert_eq!(before.scene_generation, changed.scene_generation);
        assert_eq!(
            before.presented_scene_generation,
            previous.presented_scene_generation
        );
        if let Some(completion) = submitted.completion {
            assert!(
                partials > 0,
                "a presence change must engage automatic fast mode"
            );
            completion(1.0);
            assert_eq!(
                host.read_presentation_state()
                    .unwrap()
                    .presented_scene_generation,
                Some(changed.scene_generation)
            );
            let first_full = host.sample_pixels(0, 0, SIZE, SIZE).unwrap();
            host.set_viewport(0.0, 0.0, 0.25, SIZE as f32, SIZE as f32, 1.0)
                .unwrap();
            step(&host, &frames)
                .completion
                .expect("unchanged idle frame stays Full")(2.0);
            assert_eq!(
                host.sample_pixels(0, 0, SIZE, SIZE).unwrap(),
                first_full,
                "first proven Full must not need another idle render to restore pixels"
            );
            host.shutdown();
            return;
        }
    }
    panic!("automatic fidelity restoration must converge to a presented generation");
}

/// A noisy PNG large enough that its decode and resample take real pool time.
fn noisy_png(side: i32) -> Vec<u8> {
    let mut seed = 0x9e37_79b9_u32;
    let mut pixels = vec![0u8; (side * side * 4) as usize];
    for px in pixels.chunks_exact_mut(4) {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        px[..3].copy_from_slice(&seed.to_le_bytes()[..3]);
        px[3] = 255;
    }
    let info = skia_safe::ImageInfo::new_n32_premul((side, side), None);
    let image = skia_safe::images::raster_from_data(
        &info,
        skia_safe::Data::new_copy(&pixels),
        side as usize * 4,
    )
    .expect("raster");
    image
        .encode(None, skia_safe::EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec()
}

#[test]
fn an_explicit_settle_waits_for_image_preparation_instead_of_spinning_frames() {
    let Some((host, frames)) = host() else {
        eprintln!("no Metal device; skipping native image preparation settle test");
        return;
    };
    const IMAGES: u32 = 20;
    let png = noisy_png(1536);
    for id in 1..=IMAGES {
        host.register_asset(id, png.clone()).unwrap();
    }
    assert_eq!(host.apply_deltas(image_scene(IMAGES)).unwrap(), 0);
    host.set_background(0xffffff, 0, 0).unwrap();
    let settled = host.wait_until_full(40, 30_000.0).unwrap();
    assert_eq!(
        settled.status,
        RenderSettleStatus::Full,
        "every image decodes and resamples within the frame cap: {settled:?}"
    );
    let uploads: u32 = frames.try_iter().map(|frame| frame.image_uploads).sum();
    assert_eq!(uploads, IMAGES);
    host.shutdown();
}
