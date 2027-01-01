//! Shared Gaussian source preparation and ordered composition. The native
//! executor batches adjacent sources. Skia can render one isolated source
//! wherever the tile's ordinary bleed would truncate its blur.
use super::{
    walk::{paint_subtree_scope, ActivePath, PaintWalkError, RootPaintScope},
    PaintPass,
};
use crate::render::effects::gaussian::{GaussianPlan, Page};
use crate::render::{
    effects::{
        body_painted_outset_per_side,
        executor::{Admission, EffectExecutor, FilteredOutput},
        fused_leaf_blur_sigma, single_layer_sigma,
    },
    geometry::silhouette,
    transform::local_matrix,
};
use crate::scene::shape::Kind;
use skia_safe::{Canvas, ClipOp, Matrix, Paint, Path, Picture, PictureRecorder, Rect};

pub(super) struct UnitScope {
    world: Matrix,
    local: Matrix,
    steps: Vec<Step>,
}
struct Step {
    id: u32,
    matrix: Matrix,
    clip: Option<Path>,
}

impl Step {
    fn apply(&self, canvas: &Canvas) {
        canvas.concat(&self.matrix);
        if let Some(path) = &self.clip {
            canvas.clip_path(path, ClipOp::Intersect, true);
            crate::metrics::with_paint(|p| p.clips = p.clips.saturating_add(1));
        }
    }
}

impl UnitScope {
    pub fn new(pass: &PaintPass<'_>, ancestors: &[u32], base: &Matrix) -> Option<Self> {
        let mut world = *base;
        let mut local = Matrix::new_identity();
        let mut steps = Vec::with_capacity(ancestors.len());
        for &id in ancestors {
            let shape = pass.pool.get(id)?;
            let effective = pass.modifiers.effective_local(shape);
            let matrix = local_matrix(&effective);
            world = world * matrix;
            local = local * matrix;
            let clip = if matches!(shape.kind, Kind::Frame) && shape.clip_content {
                silhouette(shape, &effective)
            } else {
                None
            };
            steps.push(Step { id, matrix, clip });
        }
        Some(Self {
            world,
            local,
            steps,
        })
    }
    #[cfg(not(feature = "blood"))]
    fn active(&self, active: &mut ActivePath) -> Result<(), PaintWalkError> {
        for (i, step) in self.steps.iter().enumerate() {
            if !active.enter(step.id) {
                for step in self.steps[..i].iter().rev() {
                    active.leave(step.id);
                }
                return Err(PaintWalkError::Cycle);
            }
        }
        Ok(())
    }
    #[cfg(not(feature = "blood"))]
    fn leave(&self, active: &mut ActivePath) {
        for step in self.steps.iter().rev() {
            active.leave(step.id);
        }
    }

    #[cfg(feature = "blood")]
    fn active(&self, active: &mut ActivePath) -> Result<(), PaintWalkError> {
        self.active_sequence(active, true)
            .then_some(())
            .ok_or(PaintWalkError::Cycle)
    }

    #[cfg(feature = "blood")]
    fn leave(&self, active: &mut ActivePath) {
        let completed = self.active_sequence(active, false);
        debug_assert!(completed);
    }

    #[cfg(feature = "blood")]
    fn active_sequence(&self, active: &mut ActivePath, enter: bool) -> bool {
        use super::walk::blood::{active_ancestors, DrawCommand};

        let mut depth = if enter { 0 } else { self.steps.len() };
        active_ancestors(self.steps.len(), enter, |command| {
            match command {
                DrawCommand::EnterActiveAncestor => {
                    if active.enter(self.steps[depth].id) {
                        depth += 1;
                        return 1;
                    }
                }
                DrawCommand::LeaveActiveAncestor => {
                    depth -= 1;
                    active.leave(self.steps[depth].id);
                }
                _ => unreachable!("unexpected active ancestor command"),
            }
            0
        })
    }

    #[cfg(not(feature = "blood"))]
    pub fn apply(&self, canvas: &Canvas, paint: impl FnOnce(&Canvas)) {
        canvas.save();
        for step in &self.steps {
            step.apply(canvas);
        }
        paint(canvas);
        canvas.restore();
    }

    #[cfg(feature = "blood")]
    pub fn apply(&self, canvas: &Canvas, paint: impl FnOnce(&Canvas)) {
        use super::walk::blood::{apply_ancestor_scope, DrawCommand};

        let mut steps = self.steps.iter();
        let mut paint = Some(paint);
        apply_ancestor_scope(self.steps.len(), |command| {
            match command {
                DrawCommand::SaveAncestors => {
                    canvas.save();
                }
                DrawCommand::ApplyAncestor => {
                    steps.next().expect("next ancestor scope").apply(canvas)
                }
                DrawCommand::PaintUnit => paint.take().expect("one paint unit")(canvas),
                DrawCommand::Restore => {
                    canvas.restore();
                }
                _ => unreachable!("unexpected ancestor paint command"),
            }
            0
        });
    }
    pub fn paint(
        &self,
        canvas: &Canvas,
        pass: &PaintPass<'_>,
        id: u32,
        active: &mut ActivePath,
        root_scope: RootPaintScope,
    ) -> Result<(), PaintWalkError> {
        self.active(active)?;
        for step in &self.steps {
            let _ = step;
            crate::metrics::bump_paint_walk_nodes();
        }
        let mut result = Ok(());
        self.apply(canvas, |canvas| {
            result = paint_subtree_scope(
                canvas,
                pass,
                id,
                &self.world,
                1.0,
                self.steps.len(),
                active,
                root_scope,
            )
            .map(|_| ());
        });
        self.leave(active);
        result
    }
    fn device_clip(&self, canvas: &Canvas) -> Option<Rect> {
        let mut clip = Rect::from(canvas.device_clip_bounds()?);
        let mut matrix = canvas.local_to_device_as_3x3();
        for step in &self.steps {
            matrix = matrix * step.matrix;
            if let Some(path) = &step.clip {
                // Only a conservative domain bound here; the actual rounded
                // ancestor contour is applied to the final result, never input.
                let bounds = matrix.map_rect(path.bounds()).0.with_outset((1.0, 1.0));
                if !clip.intersect(bounds) {
                    return None;
                }
            }
        }
        Some(clip)
    }
}

pub(super) struct PreparedSource {
    pub plan: GaussianPlan,
    picture: Picture,
    composition: Paint,
    origin: [f32; 2],
    placement: Matrix,
    scope: UnitScope,
}

struct SourceMapping {
    plan: GaussianPlan,
    domain: Rect,
    source_base: Matrix,
    placement: Matrix,
    world_input: Rect,
}

const MAX_RASTER_SOURCE_EDGE: f32 = 1536.0;
const MIN_REDUCED_SIGMA: f32 = 4.0;

fn mapping(
    canvas: &Canvas,
    pass: &PaintPass<'_>,
    scope: &UnitScope,
    id: u32,
    min_sigma: f32,
) -> Option<SourceMapping> {
    let shape = pass.pool.get(id)?;
    let sigma = single_layer_sigma(shape)?;
    if sigma <= min_sigma {
        return None;
    }
    // An outer instance's appearance is payload for the effective variant root;
    // it cannot be detached at its physical stub. Its ordinary walk owns that.
    if !shape.visible || matches!(shape.kind, Kind::Instance | Kind::Slice) {
        return None;
    }
    // A program effect wraps the subtree too, drawn from its own node image by
    // the ordinary walk; the blur is part of that image.
    if shape
        .effects
        .iter()
        .any(|e| e.visible && crate::render::effects::reads_node_image(e))
    {
        return None;
    }
    let container = !pass.pool.children_of(id).is_empty();
    if fused_leaf_blur_sigma(shape, container).is_some() {
        return None;
    }
    let effective = pass.modifiers.effective_local(shape);
    let local = local_matrix(&effective);
    let parent = canvas.local_to_device_as_3x3() * scope.local;
    let target = parent * local;
    if target.has_perspective() {
        return None;
    }
    let mut residual = Matrix::new_identity();
    let scale = target.decompose_scale(Some(&mut residual))?;
    let scales = [scale.width.abs(), scale.height.abs()];
    if scales.iter().any(|s| !s.is_finite() || *s <= 0.0) {
        return None;
    }
    // Anchor the filter plane to the device origin, retaining fractional root
    // placement in source pixels. Rotation/shear/reflection remain residual.
    residual.set_translate_x(0.0).set_translate_y(0.0);
    let filter = residual.invert()? * target;
    let device_sigma = [sigma * scales[0], sigma * scales[1]];
    let support = (3.0 * device_sigma[0], 3.0 * device_sigma[1]);
    let clip = residual.invert()?.map_rect(scope.device_clip(canvas)?).0;
    let mut domain = clip.with_outset(support);
    let mut canonical_center = skia_safe::Point::new(effective.w * 0.5, effective.h * 0.5);
    let closed = !container || (matches!(shape.kind, Kind::Frame) && shape.clip_content);
    // A path/text source may overhang its logical box. Until its resolved ink
    // domain is supplied here, use the complete required region, not that box.
    if closed && !matches!(shape.kind, Kind::Path | Kind::Line | Kind::Arrow) {
        let [l, t, r, b] = body_painted_outset_per_side(shape);
        let [x0, y0, x1, y1] = if matches!(shape.kind, Kind::Text) {
            crate::render::text::text_paint_extent(
                shape.text.as_ref(),
                effective.w,
                effective.h,
                pass.text_layout.layout(id),
            )
        } else {
            [0.0, 0.0, effective.w, effective.h]
        };
        let body = Rect::new(x0 - l, y0 - t, x1 + r, y1 + b);
        canonical_center = body.center();
        if !domain.intersect(filter.map_rect(body).0.with_outset(support)) {
            return None;
        }
    }
    let (rounded_domain, source_reduction) = source_domain(domain, device_sigma)?;
    domain = rounded_domain;
    if source_reduction > 1.0 {
        let reduced = Matrix::scale((1.0 / source_reduction, 1.0 / source_reduction));
        domain = reduced.map_rect(domain).0;
        domain = Rect::new(
            domain.left.floor() - 1.0,
            domain.top.floor() - 1.0,
            domain.right.ceil() + 1.0,
            domain.bottom.ceil() + 1.0,
        );
    }
    let source_filter = if source_reduction == 1.0 {
        filter
    } else {
        Matrix::scale((1.0 / source_reduction, 1.0 / source_reduction)) * filter
    };
    let source_sigma = device_sigma.map(|sigma| sigma / source_reduction);
    let center = source_filter.map_point(canonical_center);
    let plan = GaussianPlan::with_anchor(
        [domain.width() as u32, domain.height() as u32],
        source_sigma,
        [center.x - domain.left, center.y - domain.top],
    )?;
    let source_base =
        Matrix::translate((-domain.left, -domain.top)) * source_filter * local.invert()?;
    let world_input = (scope.world * local * source_filter.invert()?)
        .map_rect(domain)
        .0;
    let placement = parent.invert()? * residual;
    let placement = if source_reduction == 1.0 {
        placement
    } else {
        placement * Matrix::scale((source_reduction, source_reduction))
    };
    Some(SourceMapping {
        plan,
        domain,
        source_base,
        placement,
        world_input,
    })
}

#[cfg(not(feature = "blood"))]
fn source_domain(mut domain: Rect, device_sigma: [f32; 2]) -> Option<(Rect, f32)> {
    domain = Rect::new(
        domain.left.floor() - 1.0,
        domain.top.floor() - 1.0,
        domain.right.ceil() + 1.0,
        domain.bottom.ceil() + 1.0,
    );
    if !domain.is_finite()
        || domain.is_empty()
        || domain.width() > i32::MAX as f32
        || domain.height() > i32::MAX as f32
    {
        return None;
    }
    // A huge authored blur needs a huge input halo, but the input is immediately
    // reduced by the Gaussian program. Rasterizing that halo at full device
    // resolution can exceed the native texture limit before reduction starts.
    // Move the source raster itself into a coarser filter plane. Its transform,
    // sigma, anchor and final placement all use that same plane, so the blur
    // still has its authored size in document space and a stable tile phase.
    let mut source_reduction = 1.0_f32;
    while domain.width() / source_reduction > MAX_RASTER_SOURCE_EDGE
        || domain.height() / source_reduction > MAX_RASTER_SOURCE_EDGE
    {
        source_reduction *= 2.0;
    }
    // A wide target with a tiny blur is not a reason to discard source detail.
    // Reduce only when the blur itself already removes frequencies finer than
    // the smaller source raster can represent.
    if device_sigma
        .iter()
        .any(|sigma| sigma / source_reduction < MIN_REDUCED_SIGMA)
    {
        source_reduction = 1.0;
    }
    Some((domain, source_reduction))
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_filter_domain(
        l: f32,
        t: f32,
        r: f32,
        b: f32,
        limit: f32,
        min_sigma: f32,
        sigma_x: f32,
        sigma_y: f32,
        rounded: *mut f32,
        rounded_len: usize,
    ) -> f32;
}

#[cfg(feature = "blood")]
fn source_domain(domain: Rect, device_sigma: [f32; 2]) -> Option<(Rect, f32)> {
    let mut bounds = [0.0; 4];
    // SAFETY: bounds is initialized and exclusive, and spans its stated length.
    let reduction = crate::blood::checked(|| unsafe {
        crystal_paint_filter_domain(
            domain.left,
            domain.top,
            domain.right,
            domain.bottom,
            MAX_RASTER_SOURCE_EDGE,
            MIN_REDUCED_SIGMA,
            device_sigma[0],
            device_sigma[1],
            bounds.as_mut_ptr(),
            bounds.len(),
        )
    });
    let [l, t, r, b] = bounds;
    (reduction > 0.0).then(|| (Rect::new(l, t, r, b), reduction))
}

fn record(
    mapping: &SourceMapping,
    pass: &PaintPass<'_>,
    id: u32,
    world: &Matrix,
    opacity: f32,
    depth: usize,
    active: &mut ActivePath,
) -> Result<(Picture, Paint), PaintWalkError> {
    let mut recorder = PictureRecorder::new();
    let source = recorder.begin_recording(
        Rect::from_wh(mapping.domain.width(), mapping.domain.height()),
        false,
    );
    source.concat(&mapping.source_base);
    let source_pass = PaintPass {
        tile_world: mapping.world_input,
        // Preserve the ordinary ordered stack inside the isolated source.
        // Nested filters must not recursively allocate more captures.
        isolate_wide_blurs: false,
        ..*pass
    };
    let composition = paint_subtree_scope(
        source,
        &source_pass,
        id,
        world,
        opacity,
        depth,
        active,
        RootPaintScope::LayerBlurSource,
    )?
    .unwrap_or_default();
    let picture = recorder
        .finish_recording_as_picture(None)
        .ok_or(PaintWalkError::ResourceLimit)?;
    Ok((picture, composition))
}

/// The ordinary walk already carries its ancestor transforms and clips.
/// Capture only the current node, then composite through that same canvas.
pub(super) fn paint_wide_blur(
    canvas: &Canvas,
    pass: &PaintPass<'_>,
    id: u32,
    world: &Matrix,
    opacity: f32,
    depth: usize,
    active: &mut ActivePath,
) -> Result<bool, PaintWalkError> {
    let scope = UnitScope {
        world: *world,
        local: Matrix::new_identity(),
        steps: Vec::new(),
    };
    let Some(mapping) = mapping(canvas, pass, &scope, id, pass.blur_sigma_cap) else {
        return Ok(false);
    };
    let (picture, composition) = record(&mapping, pass, id, world, opacity, depth, active)?;
    canvas.save();
    canvas.concat(&mapping.placement);
    let drawn = crate::render::effects::gaussian_skia::draw(
        canvas,
        &mapping.plan,
        &picture,
        [mapping.domain.left, mapping.domain.top],
        composition,
    );
    canvas.restore();
    if drawn {
        // This isolated layer replaces one ordinary blur saveLayer. Keep
        // charging it against the region continuation's layer budget.
        super::telemetry::bump_save_layer_count(1);
        crate::metrics::with_paint(|p| p.blur_layers = p.blur_layers.saturating_add(1));
        crate::metrics::bump_effect_rebakes(1);
    }
    Ok(drawn)
}

pub(super) enum Preparation {
    Ordinary(UnitScope),
    Pending,
    Different,
    Filtered(PreparedSource),
}

pub(super) fn prepare(
    canvas: &Canvas,
    pass: &PaintPass<'_>,
    scope: UnitScope,
    id: u32,
    ctx: &skia_safe::gpu::DirectContext,
    executor: &mut dyn EffectExecutor,
    expected: Option<&GaussianPlan>,
) -> Result<Preparation, PaintWalkError> {
    let Some(mapping) = mapping(canvas, pass, &scope, id, 0.0) else {
        return Ok(Preparation::Ordinary(scope));
    };
    if expected.is_some_and(|p| !p.compatible(&mapping.plan)) {
        return Ok(Preparation::Different);
    }
    match executor.admit(ctx, &mapping.plan, 1) {
        Admission::Pending => return Ok(Preparation::Pending),
        Admission::Unsupported => return Ok(Preparation::Ordinary(scope)),
        Admission::Ready(_) => {}
    }
    let mut active = ActivePath::default();
    scope.active(&mut active)?;
    for _ in &scope.steps {
        crate::metrics::bump_paint_walk_nodes();
    }
    let captured = record(
        &mapping,
        pass,
        id,
        &scope.world,
        1.0,
        scope.steps.len(),
        &mut active,
    );
    scope.leave(&mut active);
    let (picture, composition) = captured?;
    Ok(Preparation::Filtered(PreparedSource {
        plan: mapping.plan,
        picture,
        composition,
        origin: [mapping.domain.left, mapping.domain.top],
        placement: mapping.placement,
        scope,
    }))
}

pub(super) fn execute(
    canvas: &Canvas,
    ctx: &mut skia_safe::gpu::DirectContext,
    executor: &mut dyn EffectExecutor,
    page: Page,
    sources: &[PreparedSource],
) -> bool {
    let pictures: Vec<_> = sources.iter().map(|s| s.picture.clone()).collect();
    let plans: Vec<_> = sources.iter().map(|s| s.plan.clone()).collect();
    executor.execute(
        ctx,
        &plans,
        page,
        &pictures,
        &mut |output: &dyn FilteredOutput| {
            for (index, source) in sources.iter().enumerate() {
                source.scope.apply(canvas, |canvas| {
                    canvas.save();
                    canvas.concat(&source.placement);
                    output.draw(canvas, index, source.origin, &source.composition);
                    canvas.restore();
                });
            }
        },
    )
}
