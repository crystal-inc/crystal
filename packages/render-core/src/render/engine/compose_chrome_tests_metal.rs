use super::*;
use crate::scene::chrome_state::{ChromeBox, ChromeSelection, ChromeState};
use skia_safe::{AlphaType, Color, ColorType, ImageInfo};

fn member(x: f32, component: bool) -> ChromeSelection {
    ChromeSelection {
        bbox: ChromeBox {
            x,
            y: 10.5,
            w: 40.0,
            h: 40.0,
            ..Default::default()
        },
        contour: crate::testing::hover_box_contour(x, 10.5, 40.0, 40.0, 0.0),
        uses_component_accent: component,
        is_primary: false,
        show_handles: false,
        is_drop_target: false,
        handle_mask: 0,
    }
}

fn renderer(dpr: f32) -> RenderState {
    let mut ctx = crate::platform::metal::make_context()
        .expect("Metal is required")
        .skia;
    let w = (192.0 * dpr) as i32;
    let h = (144.0 * dpr) as i32;
    let screen = super::super::alloc_render_target(&mut ctx, w, h).unwrap();
    let mut state = RenderState::new(
        ctx,
        screen,
        crate::render::Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr,
            surface_w: w as f32,
            surface_h: h as f32,
        },
    );
    crate::testing::configure_test_background(&mut state);
    state
}

fn pixels(state: &mut RenderState) -> Vec<u8> {
    state.screen.canvas().clear(Color::WHITE);
    blit_overlay(state);
    state.ctx.flush_submit_and_sync_cpu().expect("Skia flush");
    let info = ImageInfo::new(
        (state.screen.width(), state.screen.height()),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    let row = state.screen.width() as usize * 4;
    let mut bytes = vec![0; row * state.screen.height() as usize];
    assert!(state.screen.read_pixels(&info, &mut bytes, row, (0, 0)));
    bytes
}

#[test]
fn a_replaced_screen_does_not_get_the_overlay_of_the_old_one() {
    for resized in [false, true] {
        let mut state = renderer(1.);
        state.chrome.selection = vec![member(10., true)];
        state.chrome.component_selection_color = 0x9747FFFF;
        state.leave_overlay_out(true, 0);
        state.render(100., &crate::render::test_fixtures::FakeClock::new(0.));
        let (width, height) = if resized {
            (250, 170)
        } else {
            state.screen_size()
        };
        let mut screen = super::super::alloc_render_target(&mut state.ctx, width, height).unwrap();
        screen.canvas().clear(Color::WHITE);
        if resized {
            assert!(state.resize_screen(width as f32, height as f32, |_| Some(screen)));
        } else {
            state.swap_screen(screen);
        }
        let read = state.sample_pixels(0, 0, width, height);
        assert_eq!(read.len(), (width * height * 4) as usize);
        assert!(
            read.iter().all(|&channel| channel == 255),
            "resized: {resized}"
        );
    }
}

#[test]
fn coincident_translucent_contours_preserve_coverage_during_fractional_pan() {
    for dpr in [1.0, 2.0] {
        let mut state = renderer(dpr);
        for phase in 0..8 {
            state.viewport.tx = phase as f32 * 0.137 / dpr;
            *state.chrome = ChromeState {
                selection: vec![member(10.0, true)],
                component_selection_color: 0x9747FF80,
                ..Default::default()
            };
            let one = pixels(&mut state);
            if phase == 0 {
                let offset = ((10.5 * dpr) as usize * state.screen.width() as usize
                    + (20.0 * dpr) as usize)
                    * 4;
                assert_eq!(
                    &one[offset..offset + 4],
                    &[203, 163, 255, 255],
                    "alpha must be applied once"
                );
            }

            state.chrome.selection.push(member(10.0, true));
            let two = pixels(&mut state);
            let changed = one.iter().zip(&two).filter(|(a, b)| a != b).count();
            assert_eq!(
                changed, 0,
                "duplicating a contour changed coverage at DPR {dpr}, phase {phase}"
            );
        }
    }
}

#[test]
fn shared_composition_preserves_component_overlap_hover_and_handles() {
    for dpr in [1.0, 2.0] {
        let mut state = renderer(dpr);
        let frame = ChromeSelection {
            bbox: ChromeBox {
                x: 5.0,
                y: 5.0,
                w: 70.0,
                h: 55.0,
                ..Default::default()
            },
            contour: vec![],
            uses_component_accent: false,
            is_primary: true,
            show_handles: true,
            is_drop_target: false,
            handle_mask: 255,
        };
        *state.chrome = ChromeState {
            selection: vec![member(10.0, false), member(30.0, true), frame],
            selection_color: 0x0000FFFF,
            component_selection_color: 0x9747FFFF,
            hover: crate::testing::hover_box_contour(30.0, 10.5, 40.0, 40.0, 0.0),
            hover_uses_component_accent: false,
            ..Default::default()
        };
        let forward = pixels(&mut state);
        state.chrome.selection.swap(0, 1);
        assert_eq!(pixels(&mut state), forward);
        for (x, y, want) in [
            (20.0, 10.5, [0, 0, 255, 255]),
            (45.0, 10.5, [151, 71, 255, 255]),
            (5.0, 5.0, [255, 255, 255, 255]),
            (20.0, 25.0, [255, 255, 255, 255]),
        ] {
            let offset =
                ((y * dpr) as usize * state.screen.width() as usize + (x * dpr) as usize) * 4;
            assert_eq!(&forward[offset..offset + 4], &want);
        }
    }
}

#[test]
fn coverage_lifetime_follows_renderer_and_budget_not_swapchain_surface() {
    let mut state = renderer(2.0);
    *state.chrome = ChromeState {
        selection: vec![member(10.0, true)],
        component_selection_color: 0x9747FFFF,
        ..Default::default()
    };
    let expected = pixels(&mut state);
    assert!(state.coverage.has_surface());
    let replacement = super::super::alloc_render_target(&mut state.ctx, 384, 288).unwrap();
    state.swap_screen(replacement);
    assert!(
        state.coverage.has_surface(),
        "same-size drawable swap must retain scratch"
    );
    assert_eq!(pixels(&mut state), expected);

    // Admission includes pinned work and refuses the optional target. The
    // fallback must draw complete chrome, never a partial mask or blank image.
    state.budget = crate::budget::VramBudget::with_cap_bytes(1);
    let fallback = pixels(&mut state);
    assert!(!state.coverage.has_surface());
    state.screen.canvas().clear(Color::WHITE);
    crate::render::paint_chrome(
        state.screen.canvas(),
        &state.chrome,
        &state.viewport,
        &state.fonts,
        state.lod_flags.show_labels,
    );
    state.ctx.flush_submit_and_sync_cpu().expect("Skia flush");
    let info = ImageInfo::new((384, 288), ColorType::RGBA8888, AlphaType::Premul, None);
    let mut direct = vec![0; 384 * 288 * 4];
    assert!(state
        .screen
        .read_pixels(&info, &mut direct, 384 * 4, (0, 0)));
    assert_eq!(fallback, direct);

    state.budget = crate::budget::VramBudget::desktop();
    pixels(&mut state);
    assert!(state.coverage.has_surface());
    assert!(
        state.resize_screen(300.0, 200.0, |ctx| super::super::alloc_render_target(
            ctx, 300, 200
        ))
    );
    assert!(
        !state.coverage.has_surface(),
        "resizing releases the obsolete target"
    );
    pixels(&mut state);
    assert!(state.coverage.has_surface());
    assert!(state.set_chrome(&[]));
    assert!(
        !state.coverage.has_surface(),
        "clearing chrome must release even without another draw"
    );
    assert!(pixels(&mut state).iter().all(|&channel| channel == 255));
}

#[test]
fn abandoned_context_releases_coverage_without_panicking() {
    let mut state = renderer(2.0);
    *state.chrome = ChromeState {
        selection: vec![member(10.0, true)],
        ..Default::default()
    };
    pixels(&mut state);
    assert!(state.coverage.has_surface());
    state.ctx.abandon();
    blit_overlay(&mut state);
    assert!(!state.coverage.has_surface());
}

#[test]
fn retiring_a_scene_releases_overlay_images_and_preserves_screen_reads() {
    let mut state = renderer(1.);
    *state.chrome = ChromeState {
        selection: vec![member(10., true)],
        component_selection_color: 0x9747FF80,
        ..Default::default()
    };
    state.screen.canvas().clear(Color::WHITE);
    hand_out_overlay(&mut state);
    let mut atlas = skia_safe::surfaces::raster_n32_premul((4, 4)).unwrap();
    state.overlay_images.insert(77, (1, atlas.image_snapshot()));
    assert!(state.retire_closed_scene());
    assert!(state.overlay_images.is_empty());
    assert!(state.overlay_left_out.is_none());
    for _ in 0..2 {
        assert_eq!(state.sample_pixels(20, 10, 1, 1), [203, 163, 255, 255]);
    }
}
