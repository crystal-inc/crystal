//! Tests reach the actual region driver, not only the compute kernel.
use super::{paint_region_root_slice, paint_region_root_slice_with_effects, RegionPaintPlan};
use crate::{
    budget::VramBudget,
    platform::metal::{gaussian::GaussianExecutor, make_context, offscreen_surface},
    render::{
        effects::{
            executor::{Admission, EffectExecutor, FilteredOutput},
            gaussian::{GaussianPlan, Page},
        },
        EmptyImageProvider, EmptyInstanceProvider, EmptyTextLayoutProvider, LodFlags, Viewport,
    },
    scene::{
        modifiers::Modifiers,
        paint_data::{BlendMode, Effect, EffectKind, Fill, Paint},
        shape::{Kind, Shape},
        shapes_pool::ShapesPool,
    },
};
use skia_safe::{gpu, AlphaType, ColorType, ImageInfo, Picture, Surface};
struct CheckedExecutor {
    backend: GaussianExecutor,
    identity: bool,
    calls: usize,
}
impl CheckedExecutor {
    fn plan(&self, plan: &GaussianPlan) -> GaussianPlan {
        if self.identity {
            GaussianPlan::new(plan.input, [0.0; 2]).unwrap()
        } else {
            plan.clone()
        }
    }
}
impl EffectExecutor for CheckedExecutor {
    fn set_budget(&mut self, budget: VramBudget) {
        self.backend.set_budget(budget);
    }

    fn begin_frame(&mut self) {
        self.backend.begin_frame();
    }
    fn admit(&mut self, ctx: &gpu::DirectContext, plan: &GaussianPlan, count: usize) -> Admission {
        {
            let plan = self.plan(plan);
            self.backend.admit(ctx, &plan, count)
        }
    }
    fn execute(
        &mut self,
        ctx: &mut gpu::DirectContext,
        plans: &[GaussianPlan],
        page: Page,
        sources: &[Picture],
        draw: &mut dyn FnMut(&dyn FilteredOutput),
    ) -> bool {
        let plans: Vec<_> = plans.iter().map(|p| self.plan(p)).collect();
        self.calls += sources.len();
        EffectExecutor::execute(&mut self.backend, ctx, &plans, page, sources, draw)
    }
}
fn fill(rgba: u32) -> Fill {
    Fill {
        visible: true,
        opacity: 0.8,
        blend_mode: BlendMode::Normal,
        paint: Paint::Solid { rgba },
    }
}
fn scene(blurred: bool, rotation: f32) -> ShapesPool {
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        w: 480.0,
        h: 480.0,
        fills: vec![fill(0x7db881ff)],
        ..Shape::default()
    });
    pool.upsert(Shape {
        id: 2,
        kind: Kind::Frame,
        x: 32.375,
        y: 29.625,
        w: 350.0,
        h: 370.0,
        rotation,
        blend_mode: BlendMode::PassThrough,
        clip_content: true,
        ..Shape::default()
    });
    for index in 0..20 {
        let effects = if blurred {
            vec![Effect {
                program: None,
                kind: EffectKind::Blur,
                visible: true,
                radius: 14.0,
                rgba: 0,
                blend_mode: BlendMode::Normal,
                offset: (0.0, 0.0),
                spread: 0.0,
            }]
        } else {
            vec![]
        };
        pool.upsert(Shape {
            id: index + 3,
            parent: 2,
            x: (index % 4) as f32 * 91.0 - 15.0,
            y: (index / 4) as f32 * 76.0 - 10.0,
            w: 70.0,
            h: 63.0,
            opacity: 0.57,
            blend_mode: BlendMode::Multiply,
            fills: vec![fill(0xd5354cbd), fill(0x175cd497)],
            effects,
            ..Shape::default()
        });
    }
    pool
}
fn pixels(surface: &mut Surface) -> Vec<u8> {
    let info = ImageInfo::new((512, 512), ColorType::RGBA8888, AlphaType::Premul, None);
    let mut bytes = vec![0; 512 * 512 * 4];
    assert!(surface.read_pixels(&info, &mut bytes, 512 * 4, (0, 0)));
    bytes
}
fn draw(
    ctx: &mut gpu::DirectContext,
    surface: &mut Surface,
    pool: &ShapesPool,
    scale: f32,
    executor: Option<&mut dyn EffectExecutor>,
    slice: usize,
    layers: u32,
) {
    let plan = RegionPaintPlan::new(&(1..23).collect(), pool);
    let modifiers = Modifiers::new();
    let viewport = Viewport {
        scale,
        ..Viewport::default()
    };
    let mut next = 0;
    let mut executor = executor;
    let mut iterations = 0;
    while next < plan.unit_count() {
        iterations += 1;
        assert!(iterations < 200, "driver failed to make bounded progress");
        let range = next..next + slice;
        let clear = next == 0;
        let end = if let Some(executor) = executor.as_deref_mut() {
            executor.begin_frame();
            paint_region_root_slice_with_effects(
                surface.canvas(),
                (0, 0),
                1,
                1,
                128,
                pool,
                &modifiers,
                &viewport,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                Some(&plan),
                range,
                layers,
                clear,
                ctx,
                executor,
            )
        } else {
            paint_region_root_slice(
                surface.canvas(),
                (0, 0),
                1,
                1,
                128,
                pool,
                &modifiers,
                &viewport,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                Some(&plan),
                range,
                layers,
                clear,
            )
        };
        assert!(end > next, "small admitted sources must advance");
        next = end;
    }
}
#[test]
fn source_mapping_preserves_fractional_transform_clip_opacity_and_blend() {
    let mut metal = make_context().unwrap();
    let mut identity = CheckedExecutor {
        backend: GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap(),
        identity: true,
        calls: 0,
    };
    // Identity compares exact device-aligned coverage. Rotated textures necessarily
    // resample edges; positive Gaussian rotation is covered by the paired driver test.
    for rotation in [0.0] {
        for scale in [0.5, 1.0, 2.0] {
            let mut expected = offscreen_surface(&mut metal.skia, 512, 512).unwrap();
            let mut actual = offscreen_surface(&mut metal.skia, 512, 512).unwrap();
            draw(
                &mut metal.skia,
                &mut expected,
                &scene(false, rotation),
                scale,
                None,
                1024,
                u32::MAX,
            );
            draw(
                &mut metal.skia,
                &mut actual,
                &scene(true, rotation),
                scale,
                Some(&mut identity),
                1024,
                u32::MAX,
            );
            assert!(identity.calls > 0, "test must execute the injected backend");
            let a = pixels(&mut expected);
            let b = pixels(&mut actual);
            let max = a.iter().zip(&b).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
            assert!(max<=1,"source isolation changes geometry/composition: rotation={rotation} scale={scale} max={max}");
        }
    }
}
#[test]
fn region_batches_and_resumed_slices_have_identical_pixels() {
    let mut metal = make_context().unwrap();
    let mut executor = CheckedExecutor {
        backend: GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap(),
        identity: false,
        calls: 0,
    };
    for rotation in [0.0, 17.0] {
        for scale in [0.5, 1.0, 2.0] {
            let pool = scene(true, rotation);
            let mut expected = offscreen_surface(&mut metal.skia, 512, 512).unwrap();
            draw(
                &mut metal.skia,
                &mut expected,
                &pool,
                scale,
                Some(&mut executor),
                1024,
                u32::MAX,
            );
            assert!(executor.calls > 0);
            let a = pixels(&mut expected);
            for (slice, layers) in [(1, u32::MAX), (3, 1), (1024, 1)] {
                let mut actual = offscreen_surface(&mut metal.skia, 512, 512).unwrap();
                draw(
                    &mut metal.skia,
                    &mut actual,
                    &pool,
                    scale,
                    Some(&mut executor),
                    slice,
                    layers,
                );
                let b = pixels(&mut actual);
                let max = a.iter().zip(&b).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
                assert!(max<=1,"batch/resume changes image rotation={rotation} scale={scale} slice={slice} layers={layers} max={max}");
            }
        }
    }
}

#[test]
fn native_layer_blur_keeps_its_authored_radius_at_high_zoom() {
    let mut metal = make_context().unwrap();
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        x: 64.0,
        y: 64.0,
        w: 128.0,
        h: 128.0,
        fills: vec![fill(0xec256aff), fill(0x6a9dd5ff)],
        effects: vec![Effect {
            program: None,
            kind: EffectKind::Blur,
            visible: true,
            radius: 128.0,
            rgba: 0,
            blend_mode: BlendMode::Normal,
            offset: (0.0, 0.0),
            spread: 0.0,
        }],
        ..Shape::default()
    });
    let plan = RegionPaintPlan::new(&std::collections::HashSet::from([1]), &pool);
    let viewport = Viewport {
        scale: 4.0,
        ..Viewport::default()
    };
    let modifiers = Modifiers::new();
    let mut expected = offscreen_surface(&mut metal.skia, 768, 768).unwrap();
    let mut actual = offscreen_surface(&mut metal.skia, 768, 768).unwrap();
    assert_eq!(
        paint_region_root_slice(
            expected.canvas(),
            (0, 0),
            1,
            1,
            0,
            &pool,
            &modifiers,
            &viewport,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            LodFlags::default(),
            false,
            Some(&plan),
            0..1,
            u32::MAX,
            true,
        ),
        1
    );
    let mut executor = CheckedExecutor {
        backend: GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap(),
        identity: false,
        calls: 0,
    };
    executor.begin_frame();
    assert_eq!(
        paint_region_root_slice_with_effects(
            actual.canvas(),
            (0, 0),
            1,
            1,
            128,
            &pool,
            &modifiers,
            &viewport,
            &EmptyImageProvider,
            &EmptyInstanceProvider,
            &EmptyTextLayoutProvider,
            &crate::render::programs::NoPrograms,
            LodFlags::default(),
            false,
            Some(&plan),
            0..1,
            u32::MAX,
            true,
            &mut metal.skia,
            &mut executor,
        ),
        1
    );
    assert!(
        executor.calls > 0,
        "large authored blur must reach the native executor"
    );
    assert!(
        executor.backend.bytes() <= crate::platform::metal::gaussian::IN_FLIGHT_BYTES,
        "large single-source page exceeded the bounded in-flight budget"
    );
    let read_alpha = |surface: &mut Surface, x: usize, y: usize| {
        let info = ImageInfo::new((768, 768), ColorType::RGBA8888, AlphaType::Premul, None);
        let mut bytes = vec![0; 768 * 768 * 4];
        assert!(surface.read_pixels(&info, &mut bytes, 768 * 4, (0, 0)));
        bytes[(y * 768 + x) * 4 + 3]
    };
    let center_before = read_alpha(&mut expected, 512, 512);
    let center_after = read_alpha(&mut actual, 512, 512);
    assert!(
        center_before.abs_diff(center_after) <= 8,
        "zoom changed blur center alpha: old={center_before}, native={center_after}"
    );
    executor.backend.poll();
    assert_eq!(
        executor.backend.bytes(),
        0,
        "completed page retained textures"
    );
}

fn large_layer_blur_scene(rotation: f32) -> ShapesPool {
    let mut pool = ShapesPool::new();
    pool.upsert(Shape {
        id: 1,
        w: 128.0,
        h: 128.0,
        rotation,
        fills: vec![fill(0xec256aff), fill(0x6a9dd5ff)],
        effects: vec![Effect {
            program: None,
            kind: EffectKind::Blur,
            visible: true,
            radius: 400.0,
            rgba: 0,
            blend_mode: BlendMode::Normal,
            offset: (0.0, 0.0),
            spread: 0.0,
        }],
        ..Shape::default()
    });
    pool
}

#[test]
fn native_layer_blur_with_multiple_fills_remains_visible_at_extreme_zoom() {
    let mut metal = make_context().unwrap();
    let pool = large_layer_blur_scene(0.0);
    let plan = RegionPaintPlan::new(&std::collections::HashSet::from([1]), &pool);
    let mut executor = CheckedExecutor {
        backend: GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap(),
        identity: false,
        calls: 0,
    };
    let info = ImageInfo::new((768, 768), ColorType::RGBA8888, AlphaType::Premul, None);
    let mut alphas = Vec::new();
    for scale in [1.0_f32, 2.0, 4.0, 8.0, 16.0] {
        let viewport = Viewport {
            scale,
            ..Viewport::default()
        };
        let mut surface = offscreen_surface(&mut metal.skia, 768, 768).unwrap();
        let calls_before = executor.calls;
        executor.begin_frame();
        assert_eq!(
            paint_region_root_slice_with_effects(
                surface.canvas(),
                (0, 0),
                1,
                1,
                128,
                &pool,
                &Modifiers::new(),
                &viewport,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                Some(&plan),
                0..1,
                u32::MAX,
                true,
                &mut metal.skia,
                &mut executor,
            ),
            1
        );
        let mut bytes = vec![0; 768 * 768 * 4];
        assert!(surface.read_pixels(&info, &mut bytes, 768 * 4, (0, 0)));
        let sample = (16.0 * scale) as usize;
        let alpha = bytes[(sample * 768 + sample) * 4 + 3];
        assert!(
            executor.calls > calls_before,
            "blur at {scale}x missed the native executor"
        );
        assert!(
            alpha >= 5,
            "large layered blur vanished at {scale}x: {alpha}"
        );
        alphas.push(alpha);
        executor.backend.poll();
    }
    let min = *alphas.iter().min().unwrap();
    let max = *alphas.iter().max().unwrap();
    assert!(
        max - min <= 3,
        "authored blur changed opacity with zoom: {alphas:?}"
    );
}

#[test]
fn large_layer_blur_has_the_same_pixels_across_tile_sizes_at_extreme_zoom() {
    let mut metal = make_context().unwrap();
    let viewport = Viewport {
        scale: 16.0,
        ..Viewport::default()
    };
    for rotation in [0.0, 17.0] {
        let pool = large_layer_blur_scene(rotation);
        let plan = RegionPaintPlan::new(&std::collections::HashSet::from([1]), &pool);
        let mut executor = CheckedExecutor {
            backend: GaussianExecutor::new(metal.queue.clone(), VramBudget::desktop()).unwrap(),
            identity: false,
            calls: 0,
        };
        let mut group = offscreen_surface(&mut metal.skia, 1280, 1280).unwrap();
        executor.begin_frame();
        assert_eq!(
            paint_region_root_slice_with_effects(
                group.canvas(),
                (0, 0),
                2,
                2,
                128,
                &pool,
                &Modifiers::new(),
                &viewport,
                &EmptyImageProvider,
                &EmptyInstanceProvider,
                &EmptyTextLayoutProvider,
                &crate::render::programs::NoPrograms,
                LodFlags::default(),
                false,
                Some(&plan),
                0..1,
                u32::MAX,
                true,
                &mut metal.skia,
                &mut executor,
            ),
            1
        );
        for tile in [(0, 0), (1, 0), (0, 1), (1, 1)] {
            let mut single = offscreen_surface(&mut metal.skia, 768, 768).unwrap();
            executor.begin_frame();
            assert_eq!(
                paint_region_root_slice_with_effects(
                    single.canvas(),
                    tile,
                    1,
                    1,
                    128,
                    &pool,
                    &Modifiers::new(),
                    &viewport,
                    &EmptyImageProvider,
                    &EmptyInstanceProvider,
                    &EmptyTextLayoutProvider,
                    &crate::render::programs::NoPrograms,
                    LodFlags::default(),
                    false,
                    Some(&plan),
                    0..1,
                    u32::MAX,
                    true,
                    &mut metal.skia,
                    &mut executor,
                ),
                1
            );
            let info = ImageInfo::new((768, 768), ColorType::RGBA8888, AlphaType::Premul, None);
            let mut group_bytes = vec![0; 768 * 768 * 4];
            let mut single_bytes = vec![0; 768 * 768 * 4];
            assert!(group.read_pixels(
                &info,
                &mut group_bytes,
                768 * 4,
                (tile.0 * 512, tile.1 * 512)
            ));
            assert!(single.read_pixels(&info, &mut single_bytes, 768 * 4, (0, 0)));
            let max = group_bytes
                .iter()
                .zip(&single_bytes)
                .map(|(a, b)| a.abs_diff(*b))
                .max()
                .unwrap();
            assert!(
                max <= 3,
                "tile {tile:?} changed a large blur at {rotation}°: max pixel difference {max}"
            );
            executor.backend.poll();
        }
    }
}
