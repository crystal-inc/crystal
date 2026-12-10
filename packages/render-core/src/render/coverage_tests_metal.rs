use super::*;

#[test]
fn reused_target_reserves_lazy_stencil_before_opacity_change() {
    let mut ctx = crate::platform::metal::make_context()
        .expect("Metal is required")
        .skia;
    let info = ImageInfo::new((256, 256), ColorType::RGBA8888, AlphaType::Premul, None);
    let mut output = gpu::surfaces::render_target(
        &mut ctx,
        Budgeted::Yes,
        &info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )
    .unwrap();
    let path = Path::rect(Rect::from_xywh(20.0, 20.0, 100.0, 100.0), None);
    let mut batch = StrokeBatch::new(path, Color::BLUE, 3.0);
    let mut coverage = CoverageRasterizer::default();
    output.canvas().clear(Color::WHITE);
    coverage.draw(
        &mut ctx,
        output.canvas(),
        (256, 256),
        VramBudget::desktop(),
        std::slice::from_ref(&batch),
    );
    ctx.flush_submit_and_sync_cpu().expect("Skia flush");
    let target = coverage.surface.as_ref().expect("initial mask allocated");
    let pixels = target.width() as usize * target.height() as usize;
    let pinned = ctx.resource_cache_usage().resource_bytes - ctx.resource_cache_purgeable_bytes();
    // This limit admits resolved image copies, but not an additional four-sample
    // stencil attachment. It distinguishes reuse admission from the old estimate.
    let desired_limit = pinned + 2 * pixels;
    let cap = ((desired_limit as f64 + 16.0)
        / (1.0 - f64::from(crate::budget::SKIA_LIMIT_HEADROOM)))
    .ceil() as usize;
    let budget = VramBudget::with_cap_bytes(cap);
    assert!(budget.admits_gpu_allocation(pinned, 0, 2 * pixels));
    assert!(!budget.admits_gpu_allocation(pinned, 0, SAMPLES * pixels));
    batch.paint.set_alpha(128);
    output.canvas().clear(Color::WHITE);
    coverage.draw(
        &mut ctx,
        output.canvas(),
        (256, 256),
        budget,
        std::slice::from_ref(&batch),
    );
    assert!(
        !coverage.has_surface(),
        "reuse omitted the lazy attachment reservation"
    );
    ctx.flush_submit_and_sync_cpu().expect("Skia flush");
    let pixel_info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Premul, None);
    let mut pixel = [0; 4];
    assert!(output.read_pixels(&pixel_info, &mut pixel, 4, (70, 20)));
    assert_eq!(
        pixel,
        [127, 127, 255, 255],
        "fallback must preserve opacity"
    );
}
