use super::*;
use crate::platform::metal::{make_context, offscreen_surface};
use skia_safe::{surfaces, ImageInfo, PictureRecorder};

fn source(size: [u32; 2], color: Color) -> Picture {
    let mut recorder = PictureRecorder::new();
    let canvas = recorder.begin_recording(Rect::from_wh(size[0] as f32, size[1] as f32), false);
    let mut paint = Paint::default();
    paint.set_color(color);
    // Color up to the input boundary exposes accidental sampling of another
    // atlas cell, including after anisotropic progressive reductions.
    canvas.draw_rect(Rect::from_wh(size[0] as f32, size[1] as f32), &paint);
    paint.set_color(Color::from_argb(128, 19, 201, 77));
    canvas.draw_rect(Rect::from_xywh(1.375, 1.625, 9.0, 17.0), &paint);
    recorder.finish_recording_as_picture(None).unwrap()
}

fn pixels(surface: &mut Surface, size: [u32; 2]) -> Vec<u8> {
    let info = ImageInfo::new(
        (size[0] as i32, size[1] as i32),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
    let mut bytes = vec![0; size[0] as usize * size[1] as usize * 4];
    assert!(surface.read_pixels(&info, &mut bytes, size[0] as usize * 4, (0, 0)));
    bytes
}

#[test]
fn packed_cells_equal_independent_execution_with_decal_edges() {
    let mut metal = make_context().unwrap();
    let mut executor = GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap();
    for input in [[31, 129], [229, 229]] {
        for sigma in [
            [0.0, 0.0],
            [0.75, 0.75],
            [14.0, 14.0],
            [64.0, 64.0],
            [0.0, 64.0],
            [64.0, 0.75],
        ] {
            let plan = GaussianPlan::new(input, sigma).unwrap();
            let pictures: Vec<_> = [Color::RED, Color::BLUE, Color::GREEN, Color::BLACK]
                .map(|color| source(input, color))
                .into_iter()
                .collect();
            let mut independent = Vec::new();
            let mut actual: Vec<_> = (0..pictures.len())
                .map(|_| {
                    offscreen_surface(&mut metal.skia, input[0] as i32, input[1] as i32).unwrap()
                })
                .collect();
            for picture in &pictures {
                let mut target =
                    offscreen_surface(&mut metal.skia, input[0] as i32, input[1] as i32).unwrap();
                target.canvas().clear(Color::TRANSPARENT);
                let page = executor.page(&plan, 1).unwrap();
                executor
                    .render(
                        &mut metal.skia,
                        &plan,
                        page,
                        std::slice::from_ref(picture),
                        |output| {
                            output.draw(target.canvas(), 0, [0.0; 2], &Paint::default());
                        },
                    )
                    .unwrap();
                independent.push(pixels(&mut target, input));
            }
            let page = executor.page(&plan, pictures.len()).unwrap();
            assert_eq!(page.count, pictures.len());
            executor
                .render(&mut metal.skia, &plan, page, &pictures, |output| {
                    for (index, target) in actual.iter_mut().enumerate() {
                        target.canvas().clear(Color::TRANSPARENT);
                        output.draw(target.canvas(), index, [0.0; 2], &Paint::default());
                    }
                })
                .unwrap();
            for (expected, target) in independent.iter().zip(&mut actual) {
                let actual = pixels(target, input);
                let max = expected
                    .iter()
                    .zip(actual)
                    .map(|(a, b)| a.abs_diff(b))
                    .max()
                    .unwrap();
                assert!(max <= 1, "input={input:?} sigma={sigma:?} max={max}");
            }
            executor.poll();
            assert_eq!(
                executor.bytes(),
                0,
                "completed outputs must release all leases"
            );
        }
    }
}

#[test]
fn identity_and_composition_preserve_source_pixels() {
    let mut metal = make_context().unwrap();
    let mut executor = GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap();
    let input = [31, 129];
    let plan = GaussianPlan::new(input, [0.0; 2]).unwrap();
    let picture = source(input, Color::RED);
    let mut expected = surfaces::raster_n32_premul((31, 129)).unwrap();
    let mut target = offscreen_surface(&mut metal.skia, 31, 129).unwrap();
    let mut composition = Paint::default();
    composition
        .set_alpha_f(0.57)
        .set_blend_mode(skia_safe::BlendMode::Multiply);
    expected.canvas().clear(Color::WHITE);
    expected
        .canvas()
        .draw_picture(&picture, None, Some(&composition));
    target.canvas().clear(Color::WHITE);
    let page = executor.page(&plan, 1).unwrap();
    executor
        .render(&mut metal.skia, &plan, page, &[picture], |output| {
            output.draw(target.canvas(), 0, [0.0; 2], &composition);
        })
        .unwrap();
    let max = pixels(&mut expected, input)
        .iter()
        .zip(pixels(&mut target, input))
        .map(|(a, b)| a.abs_diff(b))
        .max()
        .unwrap();
    assert!(max <= 1, "opacity/blend applied incorrectly, max={max}");
}

#[test]
fn refusal_and_consumer_unwind_cannot_leak_accounted_resources() {
    let mut metal = make_context().unwrap();
    let plan = GaussianPlan::new([31, 129], [14.0; 2]).unwrap();
    let picture = source(plan.input, Color::RED);
    let mut tiny =
        GaussianExecutor::new(metal.queue.clone(), VramBudget::with_cap_bytes(1)).unwrap();
    let page = tiny.page(&plan, 1).unwrap();
    assert!(tiny
        .render(
            &mut metal.skia,
            &plan,
            page,
            std::slice::from_ref(&picture),
            |_| panic!("refused work cannot paint")
        )
        .is_none());
    assert_eq!(tiny.bytes(), 0);
    let mut executor = GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap();
    let page = executor.page(&plan, 1).unwrap();
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        executor.render(&mut metal.skia, &plan, page, &[picture], |_| {
            panic!("consumer failure")
        });
    }));
    assert!(result.is_err());
    assert_eq!(executor.retired.len(), 1);
    assert!(executor.bytes() > 0);
    // A blocking wait is confined to this lifetime test, never the renderer.
    executor
        .retired
        .front()
        .unwrap()
        .marker
        .waitUntilCompleted();
    executor.poll();
    assert_eq!(executor.bytes(), 0);
    assert!(executor.retired.is_empty());
}

#[test]
fn native_page_admission_covers_allocation_alignment_and_releases_large_batches() {
    let mut metal = make_context().unwrap();
    let mut executor = GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap();
    let mut target = offscreen_surface(&mut metal.skia, 128, 128).unwrap();
    for (input, sigma) in [([229, 229], 14.0), ([514, 482], 64.0)] {
        let plan = GaussianPlan::new(input, [sigma; 2]).unwrap();
        let picture = source(input, Color::RED);
        let mut remaining = 100;
        while remaining > 0 {
            let Some(page) = executor.page(&plan, remaining) else {
                // Exercise continuation/backpressure deterministically in the
                // harness; production never waits for GPU completion here.
                executor.retired.back().unwrap().marker.waitUntilCompleted();
                continue;
            };
            assert!(executor.allocation_size(&plan, page).unwrap() <= PAGE_BYTES);
            let pictures = vec![picture.clone(); page.count];
            executor
                .render(&mut metal.skia, &plan, page, &pictures, |output| {
                    for index in 0..page.count {
                        output.draw(target.canvas(), index, [0.0; 2], &Paint::default());
                    }
                })
                .expect("every admitted page must fit native allocation sizes");
            assert!(executor.bytes() <= IN_FLIGHT_BYTES);
            remaining -= page.count;
        }
        executor.retired.back().unwrap().marker.waitUntilCompleted();
        executor.poll();
        assert_eq!(executor.bytes(), 0);
    }
}

#[test]
fn mixed_filter_phases_share_one_page_without_sampling_another_cell() {
    let mut metal = make_context().unwrap();
    let mut executor = GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap();
    let input = [229, 229];
    let sigma = [14.0, 14.0];
    let plans: Vec<_> = [
        [111.25, 117.0],
        [111.75, 117.0],
        [116.0, 113.25],
        [113.5, 116.75],
    ]
    .into_iter()
    .map(|anchor| GaussianPlan::with_anchor(input, sigma, anchor).unwrap())
    .collect();
    assert!(plans.iter().all(|p| plans[0].compatible(p)));
    assert_ne!(plans[0], plans[1], "test needs distinct filter phases");
    let pictures: Vec<_> = [Color::RED, Color::BLUE, Color::GREEN, Color::BLACK]
        .map(|c| source(input, c))
        .into_iter()
        .collect();
    let mut independent = Vec::new();
    for (plan, picture) in plans.iter().zip(&pictures) {
        let mut target = offscreen_surface(&mut metal.skia, 229, 229).unwrap();
        target.canvas().clear(Color::TRANSPARENT);
        let page = executor.page(plan, 1).unwrap();
        executor
            .render(
                &mut metal.skia,
                plan,
                page,
                std::slice::from_ref(picture),
                |o| o.draw(target.canvas(), 0, [0.0; 2], &Paint::default()),
            )
            .unwrap();
        independent.push(pixels(&mut target, input));
    }
    let mut actual: Vec<_> = (0..plans.len())
        .map(|_| offscreen_surface(&mut metal.skia, 229, 229).unwrap())
        .collect();
    let page = executor.page(&plans[0], plans.len()).unwrap();
    assert_eq!(page.count, plans.len());
    executor
        .render_many(&mut metal.skia, &plans, page, &pictures, |o| {
            for (i, target) in actual.iter_mut().enumerate() {
                target.canvas().clear(Color::TRANSPARENT);
                o.draw(target.canvas(), i, [0.0; 2], &Paint::default());
            }
        })
        .unwrap();
    for (expected, target) in independent.iter().zip(&mut actual) {
        let a = pixels(target, input);
        let max = expected
            .iter()
            .zip(&a)
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap();
        assert!(
            max <= 1,
            "per-cell phase differs from independent render: {max}"
        );
    }
}

#[test]
fn anisotropic_blur_does_not_translate_the_unfiltered_axis() {
    let mut metal = make_context().unwrap();
    let mut executor = GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap();
    for (input, sigma, stripe, inside, outside) in [
        (
            [31, 129],
            [0.0, 64.0],
            Rect::from_xywh(8.0, 0.0, 4.0, 129.0),
            (9, 64),
            (1, 64),
        ),
        (
            [129, 31],
            [64.0, 0.0],
            Rect::from_xywh(0.0, 8.0, 129.0, 4.0),
            (64, 9),
            (64, 1),
        ),
    ] {
        let plan = GaussianPlan::with_anchor(
            input,
            sigma,
            [input[0] as f32 * 0.5 + 0.25, input[1] as f32 * 0.5 - 0.25],
        )
        .unwrap();
        let mut recorder = PictureRecorder::new();
        let canvas =
            recorder.begin_recording(Rect::from_wh(input[0] as f32, input[1] as f32), false);
        let mut paint = Paint::default();
        paint.set_color(Color::RED);
        canvas.draw_rect(stripe, &paint);
        let picture = recorder.finish_recording_as_picture(None).unwrap();
        let mut target =
            offscreen_surface(&mut metal.skia, input[0] as i32, input[1] as i32).unwrap();
        target.canvas().clear(Color::TRANSPARENT);
        let page = executor.page(&plan, 1).unwrap();
        executor
            .render(&mut metal.skia, &plan, page, &[picture], |output| {
                output.draw(target.canvas(), 0, [0.0; 2], &Paint::default());
            })
            .unwrap();
        let rgba = pixels(&mut target, input);
        let alpha = |(x, y): (usize, usize)| rgba[(y * input[0] as usize + x) * 4 + 3];
        assert!(alpha(inside) > 128, "stripe moved on the unfiltered axis");
        assert_eq!(alpha(outside), 0, "stripe leaked on the unfiltered axis");
    }
}

#[test]
fn oversized_single_source_is_unsupported_without_allocating_or_stalling() {
    let metal = make_context().unwrap();
    let mut executor = GaussianExecutor::new(metal.queue, VramBudget::desktop()).unwrap();
    let plan = GaussianPlan::with_anchor([3000, 3000], [64.0; 2], [1500.0; 2]).unwrap();
    assert!(plan.cell_bytes().unwrap() > IN_FLIGHT_BYTES);
    assert!(executor.page(&plan, 1).is_none());
    assert_eq!(executor.bytes(), 0);
}

#[test]
fn budget_retarget_preserves_submitted_retirement_ownership_and_counters() {
    use crate::render::effects::executor::EffectExecutor;
    let mut metal = make_context().expect("actual Metal device required; unavailable is not pass");
    let original = VramBudget::desktop();
    let mut executor = GaussianExecutor::new(metal.queue.clone(), original)
        .expect("actual Gaussian executor required");
    let plan = GaussianPlan::new([31, 129], [14.0; 2]).unwrap();
    let picture = source(plan.input, Color::RED);
    let page = executor.page(&plan, 1).unwrap();
    executor
        .render(&mut metal.skia, &plan, page, &[picture], |_| {})
        .unwrap();
    assert_eq!(executor.retired.len(), 1);
    let marker = executor.retired.front().unwrap().marker.clone();
    let textures = executor.retired.front().unwrap().output._textures.clone();
    let bytes = executor.bytes;
    let frame_bytes = executor.frame_bytes;
    let unavailable = executor.unavailable;
    assert!(
        bytes > 0,
        "submitted resources must be accounted before retarget"
    );
    for budget in [VramBudget::with_cap_bytes(1024 * 1024), original] {
        executor.set_budget(budget);
        assert_eq!(executor.budget.cap_bytes(), budget.cap_bytes());
        assert_eq!(executor.bytes, bytes);
        assert_eq!(executor.frame_bytes, frame_bytes);
        assert_eq!(executor.unavailable, unavailable);
        assert_eq!(executor.retired.len(), 1);
        let retired = executor.retired.front().unwrap();
        assert!(std::ptr::eq(&*retired.marker, &*marker));
        assert_eq!(retired.output._textures.len(), textures.len());
        assert!(retired
            .output
            ._textures
            .iter()
            .zip(&textures)
            .all(|(current, original)| std::ptr::eq(&**current, &**original)));
    }
}

#[test]
fn detached_effect_retirement_tracks_gpu_pressure_only_and_wakes_on_completion() {
    use crate::render::effects::executor::{Admission, EffectExecutor};
    use std::{sync::mpsc, time::Duration};

    let metal = make_context().unwrap();
    let mut executor = GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap();
    let (wake, observed) = mpsc::channel();
    executor.set_retirement_wake(Arc::new(move || {
        let _ = wake.send(());
    }));

    // Hold a real marker before commit so the GPU cannot race the assertions.
    let marker = metal.queue.commandBuffer().unwrap();
    executor.detached.as_mut().unwrap().observe(&marker);
    let plan = GaussianPlan::new([31, 129], [14.0; 2]).unwrap();
    executor.frame_bytes = IN_FLIGHT_BYTES;
    assert!(matches!(
        executor.admit(&metal.skia, &plan, 1),
        Admission::Pending
    ));
    assert!(!executor.waiting_for_retirement());

    executor.begin_frame();
    executor.bytes = IN_FLIGHT_BYTES;
    assert!(matches!(
        executor.admit(&metal.skia, &plan, 1),
        Admission::Pending
    ));
    assert!(executor.waiting_for_retirement());
    marker.commit();
    observed.recv_timeout(Duration::from_secs(2)).unwrap();
    assert!(!executor.waiting_for_retirement());
    assert_eq!(
        executor.bytes(),
        IN_FLIGHT_BYTES,
        "only poll credits capacity"
    );
}
