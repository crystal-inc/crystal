//! Shared source preparation and ordered composition for an injected filter
//! executor. No retained scene cache: all pictures/scopes belong to this slice.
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
    fn leave(&self, active: &mut ActivePath) {
        for step in self.steps.iter().rev() {
            active.leave(step.id);
        }
    }
    pub fn apply(&self, canvas: &Canvas, paint: impl FnOnce(&Canvas)) {
        canvas.save();
        for step in &self.steps {
            canvas.concat(&step.matrix);
            if let Some(path) = &step.clip {
                canvas.clip_path(path, ClipOp::Intersect, true);
                crate::metrics::with_paint(|p| p.clips = p.clips.saturating_add(1));
            }
        }
        paint(canvas);
        canvas.restore();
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
) -> Option<SourceMapping> {
    let shape = pass.pool.get(id)?;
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
    // The injected executor records the complete input domain, including its
    // own filter halo. The scratch margin bounds only the destination crop;
    // limiting sigma to that margin would change the authored effect on zoom.
    let sigma = single_layer_sigma(shape, f32::INFINITY)?;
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
    let Some(mapping) = mapping(canvas, pass, &scope, id) else {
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
    let mut recorder = PictureRecorder::new();
    let source = recorder.begin_recording(
        Rect::from_wh(mapping.domain.width(), mapping.domain.height()),
        false,
    );
    source.concat(&mapping.source_base);
    let source_pass = PaintPass {
        tile_world: mapping.world_input,
        ..*pass
    };
    let mut active = ActivePath::default();
    scope.active(&mut active)?;
    for _ in &scope.steps {
        crate::metrics::bump_paint_walk_nodes();
    }
    let composition = paint_subtree_scope(
        source,
        &source_pass,
        id,
        &scope.world,
        1.0,
        scope.steps.len(),
        &mut active,
        RootPaintScope::LayerBlurSource,
    )?
    .unwrap_or_default();
    scope.leave(&mut active);
    let picture = recorder.finish_recording_as_picture(None).unwrap();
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
