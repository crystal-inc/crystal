//! Image residency follows source-valid observations of current interest roots.
//! These controls use actual Metal pressure and normal public frame progression.
use super::*;
use crate::render::{InstantClock, Viewport};
use crate::scene::shapes_pool::{ShapeSource, ROOT_PARENT};
use crate::tiles::grid::TILE_SIZE;
use skia_safe::{Color, Surface};
use std::collections::HashSet;

fn pixels(surface: &mut Surface, ctx: &mut skia_safe::gpu::DirectContext) -> Vec<u8> {
    use skia_safe::{image::CachingHint, AlphaType, ColorType, ImageInfo};
    let info = ImageInfo::new(
        (TILE_SIZE as i32, TILE_SIZE as i32),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    let mut bytes = vec![0; TILE_SIZE as usize * TILE_SIZE as usize * 4];
    assert!(surface.image_snapshot().read_pixels_with_context(
        Some(ctx),
        &info,
        &mut bytes,
        TILE_SIZE as usize * 4,
        (0, 0),
        CachingHint::Disallow
    ));
    bytes
}

fn fixture_unprepared_with_budget(budget: crate::budget::VramBudget) -> RenderState {
    use crate::scene::paint_data::{
        BlendMode as ShapeBlend, Effect, EffectKind, Fill, ImageRef, Paint as ShapePaint,
    };
    use crate::scene::shape::{Kind, Shape};
    let (ctx, screen) =
        crate::platform::metal::offscreen_pair(512, 512).expect("actual Metal required");
    let mut state = RenderState::with_budget(
        ctx,
        screen,
        Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
            ..Default::default()
        },
        budget,
    );
    crate::testing::configure_test_background(&mut state);
    let shape = |id, parent, kind, x, y, w, h, rgba| Shape {
        id,
        parent,
        kind,
        x,
        y,
        w,
        h,
        visible: true,
        opacity: 1.0,
        fills: vec![Fill {
            visible: true,
            blend_mode: ShapeBlend::Normal,
            opacity: 1.0,
            paint: ShapePaint::Solid { rgba },
        }],
        ..Default::default()
    };
    state.pool.upsert(shape(
        1,
        ROOT_PARENT,
        Kind::Rect,
        0.,
        0.,
        512.,
        512.,
        0x143060ff,
    ));
    state.pool.upsert(shape(
        2,
        ROOT_PARENT,
        Kind::Rect,
        24.,
        20.,
        300.,
        360.,
        0xff7020ff,
    ));
    let mut clipped = shape(
        3,
        ROOT_PARENT,
        Kind::Frame,
        75.,
        55.,
        280.,
        310.,
        0x20b07088,
    );
    clipped.clip_content = true;
    clipped.opacity = 0.6;
    state.pool.upsert(clipped);
    state
        .pool
        .upsert(shape(4, 3, Kind::Rect, -40., 180., 390., 180., 0x8020e0ff));
    let mut glass = shape(
        5,
        ROOT_PARENT,
        Kind::Rect,
        155.,
        170.,
        270.,
        180.,
        0xffffff60,
    );
    glass.effects = vec![Effect {
        program: None,
        kind: EffectKind::BackgroundBlur,
        visible: true,
        blend_mode: ShapeBlend::Normal,
        rgba: 0,
        offset: (0., 0.),
        radius: 12.,
        spread: 0.,
    }];
    state.pool.upsert(glass);
    let mut edge = shape(6, ROOT_PARENT, Kind::Rect, 496., 40., 48., 300., 0x20d080ff);
    edge.effects = vec![Effect {
        program: None,
        kind: EffectKind::Blur,
        visible: true,
        blend_mode: ShapeBlend::Normal,
        rgba: 0,
        offset: (0., 0.),
        radius: 16.,
        spread: 0.,
    }];
    state.pool.upsert(edge);
    let mut image = shape(7, ROOT_PARENT, Kind::Image, 120., 280., 100., 120., 0);
    image.fills.clear();
    image.image = Some(ImageRef {
        asset_id: 77,
        ..Default::default()
    });
    state.pool.upsert(image);
    state.register_asset_rgba(77, vec![220, 20, 80, 255], 1, 1);
    state.register_font(
        1,
        1,
        include_bytes!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/src/text/text_fonts/Inter-Regular.ttf"
        )),
        400,
        0,
        0,
    );
    let span = crate::text::doc::TextSpan {
        font_id: 1,
        font_alias: "1-400-normal".into(),
        pm_start: 0,
        text: "Ordered tile text".into(),
        font_size: 26.,
        font_weight: 400,
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: 0x101018ff },
        }],
        letter_spacing: 0.,
        letter_spacing_unit: Default::default(),
        line_height: 0.,
        line_height_unit: Default::default(),
        italic: false,
        text_case: Default::default(),
        decoration: Default::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.,
        decoration_offset: 0.,
    };
    let paragraph = crate::text::doc::TextParagraph {
        align: Default::default(),
        list_style: Default::default(),
        paragraph_spacing: 0.,
        paragraph_indent: 0.,
        list_level: 0,
        wrap_strategy: Default::default(),
        spans: vec![span],
    };
    let mut text = shape(8, ROOT_PARENT, Kind::Text, 80., 100., 350., 70., 0);
    text.fills.clear();
    text.text = Some(crate::text::doc::TextData {
        paragraphs: vec![paragraph],
        ..Default::default()
    });
    state.pool.upsert(text);

    super::tiles::reindex_grid(&mut state);
    state
}

fn image_fixture() -> RenderState {
    use crate::scene::paint_data::{BlendMode, Fill, Paint};
    let mut state =
        fixture_unprepared_with_budget(crate::budget::VramBudget::with_cap_bytes(32 * 1024 * 1024));
    let mut image = state.pool.get(7).unwrap().clone();
    let image_ref = image.image.take().unwrap();
    image.kind = crate::scene::shape::Kind::Rect;
    image.fills = vec![
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.,
            paint: Paint::Solid { rgba: 0 }
        };
        128
    ];
    image.fills.push(Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.,
        paint: Paint::Image { image: image_ref },
    });
    state.pool.upsert(image.clone());
    image.id = 9;
    image.x = 300.;
    image.y = 280.;
    state.pool.upsert(image);
    super::tiles::reindex_grid(&mut state);
    for _ in 0..24 {
        state.render(1000., &InstantClock::new());
    }
    assert!(state.resource_needs.complete);
    assert!(state.assets.get(&77).unwrap().gpu_texture.is_some());
    assert!(state.resource_needs.users.get(&7).unwrap().contains(&77));
    assert!(state.resource_needs.users.get(&9).unwrap().contains(&77));
    state
}
fn pressure(state: &mut RenderState) -> Surface {
    let mut pressure =
        alloc_render_target(&mut state.ctx, 3072, 3072).expect("actual pressure surface");
    pressure.canvas().clear(Color::RED);
    state.ctx.flush_submit_and_sync_cpu().expect("Skia flush");
    assert!(state.ctx.resource_cache_usage().resource_bytes >= 3072 * 3072 * 4);
    // This deliberate pinned allocation exceeds the32MiB cap. No cap-compliance
    // or cheap-eviction assertion is made: actual synchronized pressure remains.
    pressure
}
fn move_root(state: &mut RenderState, id: u32, x: f32) {
    let mut node = state.pool.get(id).unwrap().clone();
    node.x = x;
    state.pool.upsert(node);
    super::tiles::reindex_grid(state);
}
fn change_asset(state: &mut RenderState, id: u32, asset: u32) {
    let mut node = state.pool.get(id).unwrap().clone();
    match &mut node.fills.last_mut().unwrap().paint {
        crate::scene::paint_data::Paint::Image { image } => image.asset_id = asset,
        _ => panic!("fixture image fill missing"),
    }
    state.pool.upsert(node);
}

fn settle(state: &mut RenderState) {
    let mut quiet = 0;
    for _ in 0..128 {
        let full = state.render(1000., &InstantClock::new()) == crate::render::FrameType::Full;
        quiet = if full && crate::metrics::frame_metrics().text_nodes_laid_out == 0 {
            quiet + 1
        } else {
            0
        };
        if quiet == 24 {
            break;
        }
    }
    assert_eq!(quiet, 24, "full-quality settle did not complete");
}
fn assert_unrediscovered_survival(state: &RenderState) {
    assert!(!state.resource_needs.complete);
    assert!(!state.resource_needs.images.iter().any(|n| n.asset == 77));
    assert!(state
        .resource_needs
        .current_image_assets()
        .any(|id| id == 77));
    assert!(state.assets.get(&77).unwrap().gpu_texture.is_some());
    assert!(state.assets.get(&77).unwrap().last_used < state.frame_counter);
    assert_eq!(state.last_eviction.images, 0);
    assert_eq!(crate::metrics::frame_metrics().image_uploads, 0);
}
#[test]
fn camera_and_modifier_continuity_preserves_pixels_and_avoids_churn() {
    let mut state = image_fixture();
    let mut ctx = state.ctx.clone();
    let before = pixels(&mut state.screen, &mut ctx);
    let scene = state.pool.scene_revision();
    let pinned = pressure(&mut state);
    for round in 0..4 {
        match round {
            0 => {
                assert!(state.set_viewport(13., 0., 1., 512., 512., 1.));
            }
            1 => {
                assert!(state.set_modifier(7, 13., 0.));
            }
            2 => {
                assert!(state.set_modifier_box(7, 40., 200., 180., 90., 4., 0., false));
            }
            _ => {
                assert!(state.set_modifier_corner(7, [12.; 4]));
            }
        }
        state.render(0., &InstantClock::new());
        assert_eq!(state.pool.scene_revision(), scene);
        if round == 0 {
            // The pan keeps the same ordered consumers and root visibility.
            // Completed discovery stays current, including under pressure.
            assert!(state.resource_needs.complete);
            assert!(state
                .resource_needs
                .images
                .iter()
                .any(|need| need.asset == 77));
            assert!(state.assets.get(&77).unwrap().gpu_texture.is_some());
            assert_eq!(state.last_eviction.images, 0);
            assert_eq!(crate::metrics::frame_metrics().image_uploads, 0);
        } else {
            assert_unrediscovered_survival(&state);
        }
    }
    drop(pinned);
    settle(&mut state);
    assert_ne!(
        pixels(&mut state.screen, &mut ctx),
        before,
        "real modifiers must affect live pixels"
    );
    state.clean_modifiers();
    state.set_viewport(0., 0., 1., 512., 512., 1.);
    settle(&mut state);
    assert_eq!(pixels(&mut state.screen, &mut ctx), before);
}
#[test]
fn offscreen_reentry_keeps_proof_without_pinning_offscreen_images() {
    let mut state = image_fixture();
    let scene = state.pool.scene_revision();
    state.set_viewport(-6000., 0., 1., 512., 512., 1.);
    state.render(0., &InstantClock::new());
    assert!(!state
        .resource_needs
        .current_image_assets()
        .any(|id| id == 77));
    assert!(
        state.assets.get(&77).unwrap().gpu_texture.is_some(),
        "reentry survival needs resident precondition"
    );
    let pinned = pressure(&mut state);
    state.set_viewport(0., 0., 1., 512., 512., 1.);
    state.render(0., &InstantClock::new());
    assert_eq!(state.pool.scene_revision(), scene);
    assert_unrediscovered_survival(&state);
    state.set_viewport(-6000., 0., 1., 512., 512., 1.);
    state.render(0., &InstantClock::new());
    assert!(!state
        .resource_needs
        .current_image_assets()
        .any(|id| id == 77));
    assert!(state.resource_needs.users.get(&7).unwrap().contains(&77));
    assert!(state.assets.get(&77).unwrap().gpu_texture.is_none());
    assert_eq!(state.last_eviction.images, 1);
    drop(pinned);
}
#[test]
fn semantic_change_releases_old_image_before_discovery_completes() {
    let mut state = image_fixture();
    state.register_asset_rgba(78, vec![20, 220, 60, 255], 1, 1);
    change_asset(&mut state, 7, 78);
    change_asset(&mut state, 9, 78);
    let pinned = pressure(&mut state);
    state.render(0., &InstantClock::new());
    assert!(!state.resource_needs.complete);
    assert!(!state
        .resource_needs
        .current_image_assets()
        .any(|id| id == 77));
    assert!(state.resource_needs.users.get(&7).unwrap().contains(&77));
    assert!(state.assets.get(&77).unwrap().gpu_texture.is_none());
    assert_eq!(state.last_eviction.images, 1);
    drop(pinned);
    settle(&mut state);
    assert!(state.resource_needs.complete);
    assert!(state.assets.get(&78).unwrap().gpu_texture.is_some());
    assert!(!state.resource_needs.users.get(&7).unwrap().contains(&77));
    let mut ctx = state.ctx.clone();
    let actual = pixels(&mut state.screen, &mut ctx);
    let mut fresh = image_fixture();
    fresh.register_asset_rgba(78, vec![20, 220, 60, 255], 1, 1);
    change_asset(&mut fresh, 7, 78);
    change_asset(&mut fresh, 9, 78);
    settle(&mut fresh);
    let mut fresh_ctx = fresh.ctx.clone();
    assert_eq!(actual, pixels(&mut fresh.screen, &mut fresh_ctx));
}
fn add_later_cycle(state: &mut RenderState) {
    use crate::scene::shape::{Kind, Shape};
    state.pool.upsert(Shape {
        id: 100,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        instance_variant: Some(100),
        x: 440.,
        y: 440.,
        w: 40.,
        h: 40.,
        visible: true,
        opacity: 1.,
        ..Default::default()
    });
    super::tiles::reindex_grid(state);
}
#[test]
fn repeated_failed_semantic_edits_do_not_accumulate_warm_gpu_assets() {
    let mut state = image_fixture();
    add_later_cycle(&mut state);
    let pinned = pressure(&mut state);
    for asset in 78..=80 {
        state.register_asset_rgba(asset, vec![20, 220, 60, 255], 1, 1);
        change_asset(&mut state, 7, asset);
        change_asset(&mut state, 9, asset);
        state.render(1000., &InstantClock::new());
        assert!(state.resource_needs.failed && !state.resource_needs.complete);
        assert_eq!(
            state
                .resource_needs
                .current_image_assets()
                .collect::<HashSet<_>>(),
            HashSet::from([asset])
        );
        assert!(state.resource_needs.images.iter().any(|n| n.asset == asset));
        assert!(state.assets.get(&asset).unwrap().gpu_texture.is_some());
        for obsolete in 77..asset {
            assert!(state
                .resource_needs
                .users
                .get(&7)
                .unwrap()
                .contains(&obsolete));
            assert!(state.assets.get(&obsolete).unwrap().gpu_texture.is_none());
        }
        assert_eq!(state.last_eviction.images, 1);
        assert_eq!(crate::metrics::frame_metrics().image_uploads, 1);
        for _ in 0..3 {
            state.render(1000., &InstantClock::new());
            assert_eq!(state.last_eviction.images, 0);
            assert_eq!(crate::metrics::frame_metrics().image_uploads, 0);
            assert!(state.assets.get(&asset).unwrap().gpu_texture.is_some());
        }
    }
    state.set_viewport(-6000., 0., 1., 512., 512., 1.);
    state.render(0., &InstantClock::new());
    assert!(state.assets.get(&80).unwrap().gpu_texture.is_none());
    assert_eq!(state.last_eviction.images, 1);
    drop(pinned);
}
#[test]
fn same_root_failed_prefix_protects_only_positively_observed_image() {
    use crate::scene::shape::{Kind, Shape};
    let mut state = image_fixture();
    state.register_asset_rgba(78, vec![20, 220, 60, 255], 1, 1);
    move_root(&mut state, 9, 6000.);
    let mut variant = state.pool.get(7).unwrap().clone();
    variant.id = 200;
    variant.x = 6000.;
    variant.kind = Kind::Frame;
    variant.fills = vec![variant.fills.last().unwrap().clone()];
    if let crate::scene::paint_data::Paint::Image { image } = &mut variant.fills[0].paint {
        image.asset_id = 78;
    } else {
        panic!("image fixture missing");
    }
    state.pool.upsert(variant);
    let mut instance = state.pool.get(7).unwrap().clone();
    instance.kind = Kind::Instance;
    instance.instance_variant = Some(200);
    instance.fills.clear();
    state.pool.upsert(instance);
    state.pool.upsert(Shape {
        id: 201,
        parent: 200,
        kind: Kind::Instance,
        instance_variant: Some(200),
        x: 10.,
        y: 10.,
        w: 20.,
        h: 20.,
        visible: true,
        opacity: 1.,
        ..Default::default()
    });
    super::tiles::reindex_grid(&mut state);
    let pinned = pressure(&mut state);
    state.render(1000., &InstantClock::new());
    assert!(state.resource_needs.failed && !state.resource_needs.complete);
    assert!(state.resource_needs.users.get(&7).unwrap().contains(&77));
    assert!(state.resource_needs.users.get(&7).unwrap().contains(&78));
    assert_eq!(
        state
            .resource_needs
            .current_image_assets()
            .collect::<HashSet<_>>(),
        HashSet::from([78])
    );
    assert!(state.assets.get(&78).unwrap().gpu_texture.is_some());
    assert!(state.assets.get(&77).unwrap().gpu_texture.is_none());
    drop(pinned);
}

#[test]
fn newly_discovered_current_asset_is_protected() {
    use crate::scene::paint_data::{BlendMode, Fill, ImageRef, Paint};
    let mut state = image_fixture();
    state.register_asset_rgba(78, vec![20, 220, 60, 255], 1, 1);
    let mut historical = state.pool.get(7).unwrap().clone();
    historical.id = 10;
    historical.x = 3200.;
    historical.fills = vec![Fill {
        visible: true,
        blend_mode: BlendMode::Normal,
        opacity: 1.,
        paint: Paint::Image {
            image: ImageRef {
                asset_id: 78,
                ..Default::default()
            },
        },
    }];
    state.pool.upsert(historical);
    super::tiles::reindex_grid(&mut state);
    state.set_viewport(0., 0., 1., 4096., 512., 1.);
    for _ in 0..24 {
        state.render(1000., &InstantClock::new());
    }
    assert!(state.assets.get(&78).unwrap().gpu_texture.is_some());
    assert!(!state.resource_needs.users.get(&7).unwrap().contains(&78));
    let mut current = state.pool.get(7).unwrap().clone();
    current.fills.insert(
        0,
        Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.,
            paint: Paint::Image {
                image: ImageRef {
                    asset_id: 78,
                    ..Default::default()
                },
            },
        },
    );
    state.pool.upsert(current);
    let pressure = pressure(&mut state);
    state.set_viewport(0., 0., 1., 512., 512., 1.);
    state.render(0., &InstantClock::new());
    assert!(!state.resource_needs.complete);
    assert!(state
        .resource_needs
        .images
        .iter()
        .any(|need| need.asset == 78));
    assert!(state.resource_needs.users.get(&7).unwrap().contains(&78));
    assert!(state
        .resource_needs
        .current_image_assets()
        .any(|id| id == 78));
    assert!(state.assets.get(&78).unwrap().gpu_texture.is_some());
    // Visible assets are stamped before the upload deadline, even when the
    // frame has no upload budget.
    assert_eq!(
        state.assets.get(&78).unwrap().last_used,
        state.frame_counter
    );
    assert_eq!(crate::metrics::frame_metrics().image_uploads, 0);

    // Keep pressure pinned. Once both users leave the interest region, the
    // same resident texture must become eligible for eviction.
    state.set_viewport(-6000., 0., 1., 512., 512., 1.);
    state.render(0., &InstantClock::new());
    assert!(!state
        .resource_needs
        .current_image_assets()
        .any(|id| id == 78));
    assert!(state.assets.get(&78).unwrap().gpu_texture.is_none());
    drop(pressure);
}

#[test]
fn shared_asset_protection_tracks_current_roots_under_same_source_modifiers() {
    let mut state = image_fixture();
    let scene = state.pool.scene_revision();
    let pinned = pressure(&mut state);
    assert!(state.set_modifier(9, 6000., 0.));
    state.render(0., &InstantClock::new());
    assert_eq!(state.pool.scene_revision(), scene);
    assert_eq!(
        state
            .resource_needs
            .current_image_assets()
            .filter(|id| *id == 77)
            .count(),
        1
    );
    assert!(state.assets.get(&77).unwrap().gpu_texture.is_some());
    assert_eq!(state.last_eviction.images, 0);
    assert!(state.set_modifier(7, 6000., 0.));
    state.render(0., &InstantClock::new());
    assert_eq!(state.pool.scene_revision(), scene);
    assert!(!state
        .resource_needs
        .current_image_assets()
        .any(|id| id == 77));
    assert!(state.assets.get(&77).unwrap().gpu_texture.is_none());
    assert_eq!(state.last_eviction.images, 1);
    drop(pinned);
}

#[test]
fn a_malformed_image_settles_on_its_placeholder() {
    let mut state = fixture_unprepared_with_budget(crate::budget::VramBudget::default());
    super::tiles::reindex_grid(&mut state);
    state.register_asset(77, vec![1, 2, 3, 4]);
    for _ in 0..24 {
        state.render(1000., &InstantClock::new());
        assert!(state
            .raster_prep
            .wait_idle(std::time::Duration::from_secs(5)));
    }
    for _ in 0..8 {
        assert_eq!(
            state.render(1000., &InstantClock::new()),
            crate::render::FrameType::Full
        );
        assert!(state
            .raster_prep
            .wait_idle(std::time::Duration::from_secs(5)));
    }
}

#[test]
fn a_prepared_raster_the_upload_budget_defers_is_kept_for_the_next_frame() {
    use super::raster::{ensure_asset_uploaded, UploadOutcome};
    let (mut ctx, _) =
        crate::platform::metal::offscreen_pair(64, 64).expect("actual Metal required");
    let mut surface = skia_safe::surfaces::raster_n32_premul((512, 512)).expect("surface");
    surface.canvas().clear(Color::from_rgb(30, 160, 90));
    let png = surface
        .image_snapshot()
        .encode(None, skia_safe::EncodedImageFormat::PNG, None)
        .expect("png")
        .as_bytes()
        .to_vec();
    let registration = std::sync::Arc::new(
        super::resources::pinned_assets::AssetRegistration::encoded(png),
    );
    let mut entry = super::assets::AssetEntry::new(registration, None);
    let mut prep = super::raster_prep::RasterPrep::new();
    let mut footprint = crate::render::images::AssetFootprint::new();
    footprint.accumulate(64., 64.);
    assert!(matches!(
        ensure_asset_uploaded(&mut entry, &mut ctx, &mut prep, 1, footprint, |_| 0),
        UploadOutcome::Deferred
    ));
    assert!(prep.wait_idle(std::time::Duration::from_secs(5)));
    // The decode lands, but this frame's upload budget is spent.
    assert!(matches!(
        ensure_asset_uploaded(&mut entry, &mut ctx, &mut prep, 1, footprint, |_| 0),
        UploadOutcome::Deferred
    ));
    assert!(entry.cpu_source.is_some());
    assert!(
        matches!(
            ensure_asset_uploaded(&mut entry, &mut ctx, &mut prep, 1, footprint, |_| 1),
            UploadOutcome::Uploaded
        ),
        "the next frame uploads the raster already prepared, without resampling again"
    );
}
