//! Apple adapter for the shared Gaussian program. Every submitted output is
//! immutable. Its input/intermediates stay owned until final Skia use completes;
//! no CPU wait, retained scene cache or reuse of a borrowed output texture.

use crate::{
    budget::VramBudget,
    render::effects::gaussian::{linear_taps, GaussianPlan, Page},
};
use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_foundation::NSString;
use objc2_metal::{
    MTLCommandBuffer, MTLCommandBufferStatus, MTLCommandEncoder, MTLCommandQueue,
    MTLComputeCommandEncoder, MTLComputePipelineState, MTLDevice, MTLLibrary, MTLPixelFormat,
    MTLResource, MTLSize, MTLStorageMode, MTLTexture, MTLTextureDescriptor, MTLTextureUsage,
};
use skia_safe::{
    gpu::{self, backend_render_targets, backend_textures, mtl, Mipmapped, SurfaceOrigin},
    AlphaType, Canvas, ClipOp, Color, ColorType, Image, Paint, Picture, Rect, Surface,
};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};
use std::{collections::VecDeque, ffi::c_void, ptr::NonNull};

pub(crate) const PAGE_BYTES: usize = 8 * 1024 * 1024;
pub(crate) use crate::render::effects::gaussian::MAX_FILTER_BYTES as IN_FLIGHT_BYTES;
use crate::render::effects::gaussian::MAX_FILTER_EDGE as TEXTURE_EDGE;

pub(crate) struct GaussianOutput {
    image: Image,
    plans: Vec<GaussianPlan>,
    page: Page,
    _textures: Vec<Retained<ProtocolObject<dyn MTLTexture>>>,
    bytes: usize,
}

impl GaussianOutput {
    pub fn draw(&self, canvas: &Canvas, index: usize, input_origin: [f32; 2], composition: &Paint) {
        assert!(index < self.page.count);
        let columns = self.page.columns as usize;
        self.plans[index].draw_output(
            canvas,
            &self.image,
            [(index % columns) as u32, (index / columns) as u32],
            input_origin,
            composition,
        );
    }
}

struct Retired {
    marker: Retained<ProtocolObject<dyn MTLCommandBuffer>>,
    output: GaussianOutput,
}

/// Only installed by the explicit host. Observe existing retirement markers,
/// never submit a fence or retain a texture for the wait. The latest marker
/// covers the submitted batch on this ordered queue. Callbacks may race or
/// arrive after the host has cancelled, so they own only the signal.
struct DetachedRetirement {
    wake: Arc<dyn Fn() + Send + Sync>,
    submitted: u64,
    completed: Arc<AtomicU64>,
    blocked: bool,
}

impl DetachedRetirement {
    fn observe(&mut self, marker: &ProtocolObject<dyn MTLCommandBuffer>) {
        self.submitted += 1;
        let serial = self.submitted;
        let completed = Arc::clone(&self.completed);
        let wake = Arc::clone(&self.wake);
        let handler =
            block2::RcBlock::new(move |_: NonNull<ProtocolObject<dyn MTLCommandBuffer>>| {
                // Error also retires a marker. Only poll() credits the bytes.
                completed.fetch_max(serial, Ordering::Release);
                wake();
            });
        // SAFETY: Metal copies the block before commit. Both captures are
        // thread-safe and independent of the renderer's lifetime.
        unsafe { marker.addCompletedHandler(block2::RcBlock::as_ptr(&handler)) };
    }
}

pub(crate) struct GaussianExecutor {
    device: Retained<ProtocolObject<dyn MTLDevice>>,
    queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    blur: Retained<ProtocolObject<dyn MTLComputePipelineState>>,
    resample: Retained<ProtocolObject<dyn MTLComputePipelineState>>,
    bytes: usize,
    frame_bytes: usize,
    unavailable: bool,
    budget: VramBudget,
    retired: VecDeque<Retired>,
    detached: Option<Box<DetachedRetirement>>,
}

impl GaussianExecutor {
    pub fn new(
        queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
        budget: VramBudget,
    ) -> Option<Self> {
        let device = queue.device();
        let library = device
            .newLibraryWithSource_options_error(
                &NSString::from_str(include_str!("gaussian.metal")),
                None,
            )
            .ok()?;
        let blur_function = library.newFunctionWithName(&NSString::from_str("cell_blur"))?;
        let blur = device
            .newComputePipelineStateWithFunction_error(&blur_function)
            .ok()?;
        let resample_function =
            library.newFunctionWithName(&NSString::from_str("cell_resample"))?;
        let resample = device
            .newComputePipelineStateWithFunction_error(&resample_function)
            .ok()?;
        Some(Self {
            device,
            queue,
            blur,
            resample,
            bytes: 0,
            budget,
            frame_bytes: 0,
            unavailable: false,
            retired: VecDeque::new(),
            detached: None,
        })
    }

    pub fn poll(&mut self) {
        while self.retired.front().is_some_and(|r| {
            matches!(
                r.marker.status(),
                MTLCommandBufferStatus::Completed | MTLCommandBufferStatus::Error
            )
        }) {
            let retired = self.retired.pop_front().unwrap();
            self.bytes -= retired.output.bytes;
        }
    }

    #[cfg(test)]
    pub fn bytes(&self) -> usize {
        self.bytes
    }

    pub fn page(&mut self, plan: &GaussianPlan, remaining: usize) -> Option<Page> {
        self.poll();
        let limit = self
            .page_limit(plan)?
            .min(IN_FLIGHT_BYTES.saturating_sub(self.bytes));
        let mut count = remaining;
        loop {
            let page = plan.page(count, limit, TEXTURE_EDGE)?;
            let allocation = self.allocation_size(plan, page)?;
            if allocation <= limit {
                return Some(page);
            }
            if page.count == 1 {
                return None;
            }
            count = page
                .count
                .checked_mul(limit)?
                .checked_div(allocation)?
                .max(1)
                .min(page.count - 1);
        }
    }

    /// Keep ordinary atlas pages small. A single source whose complete halo
    /// exceeds that page size still fits if the actual Metal allocations stay
    /// within the global in-flight limit; splitting its pixels would change the
    /// Gaussian. This is a storage decision, not a different filter algorithm.
    fn page_limit(&self, plan: &GaussianPlan) -> Option<usize> {
        if plan.cell_bytes()? <= PAGE_BYTES {
            return Some(PAGE_BYTES);
        }
        let single = plan.page(1, IN_FLIGHT_BYTES, TEXTURE_EDGE)?;
        let minimum = self.allocation_size(plan, single)?;
        (minimum <= IN_FLIGHT_BYTES).then_some(PAGE_BYTES.max(minimum))
    }

    /// All source pictures use the same filter-space input domain. Source raster
    /// and filter submission are in the SAME queue as the consuming Skia context.
    #[cfg(test)]
    pub fn render(
        &mut self,
        ctx: &mut gpu::DirectContext,
        plan: &GaussianPlan,
        page: Page,
        pictures: &[Picture],
        draw: impl FnOnce(&GaussianOutput),
    ) -> Option<()> {
        let plans = vec![plan.clone(); pictures.len()];
        self.render_many(ctx, &plans, page, pictures, draw)
    }

    fn render_many(
        &mut self,
        ctx: &mut gpu::DirectContext,
        plans: &[GaussianPlan],
        page: Page,
        pictures: &[Picture],
        draw: impl FnOnce(&GaussianOutput),
    ) -> Option<()> {
        self.poll();
        // Allocate the retirement marker before any GPU submission: failure must
        // not transfer an unretirable borrowed image to a caller.
        let marker = self.queue.commandBuffer()?;
        let output = self.execute(ctx, plans, page, pictures)?;
        if let Some(detached) = &mut self.detached {
            detached.observe(&marker);
        }
        self.bytes += output.bytes;
        let retirement = Retirement {
            ctx,
            marker: Some(marker),
            output: Some(output),
            retired: &mut self.retired,
        };
        draw(retirement.output.as_ref().unwrap());
        drop(retirement);
        Some(())
    }

    fn pending(&mut self, minimum: usize) -> crate::render::effects::executor::Admission {
        if let Some(detached) = &mut self.detached {
            // A frame credit resets immediately. Only real outstanding
            // allocations that exclude even one source warrant a wait.
            detached.blocked |= minimum > IN_FLIGHT_BYTES.saturating_sub(self.bytes);
        }
        crate::render::effects::executor::Admission::Pending
    }

    fn admits(&self, ctx: &gpu::DirectContext, additional: usize) -> bool {
        let Some(external) = self.bytes.checked_add(additional) else {
            return false;
        };
        external <= IN_FLIGHT_BYTES
            && self.budget.admits_gpu_allocation(
                ctx.resource_cache_usage().resource_bytes,
                ctx.resource_cache_purgeable_bytes(),
                external,
            )
    }

    fn execute(
        &self,
        ctx: &mut gpu::DirectContext,
        plans: &[GaussianPlan],
        page: Page,
        pictures: &[Picture],
    ) -> Option<GaussianOutput> {
        let plan = plans.first()?;
        let page_limit = self.page_limit(plan)?;
        if plans.len() != page.count
            || !plans.iter().all(|p| plan.compatible(p))
            || pictures.len() != page.count
            || !plan.valid_page(page, page_limit, TEXTURE_EDGE)
            || !self.admits(ctx, page.bytes)
        {
            return None;
        }
        let dimensions = |cell: [u32; 2]| {
            Some([
                cell[0].checked_mul(page.columns)?,
                cell[1].checked_mul(page.rows)?,
            ])
        };
        let source_size = dimensions(plan.input)?;
        let mut source = self.target(ctx, source_size)?;
        let stages = plan
            .stages
            .iter()
            .map(|s| self.texture(dimensions(s.size)?))
            .collect::<Option<Vec<_>>>()?;
        let temporary = self.texture(dimensions(plan.output_size())?)?;
        let output = self.texture(dimensions(plan.output_size())?)?;
        let command = self.queue.commandBuffer()?;
        // Metal allocation size includes backend alignment, unlike pixel bytes.
        let bytes = std::iter::once(&source.0)
            .chain(stages.iter())
            .chain([&temporary, &output])
            .try_fold(0_usize, |sum, t| sum.checked_add(t.allocatedSize()))?;
        if bytes > page_limit || !self.admits(ctx, bytes) {
            return None;
        }
        let size = dimensions(plan.output_size())?;
        let info = unsafe { mtl::TextureInfo::new(Retained::as_ptr(&output) as mtl::Handle) };
        let backend = unsafe {
            backend_textures::make_mtl(
                (size[0] as i32, size[1] as i32),
                Mipmapped::No,
                &info,
                "effect-gaussian-output",
            )
        };
        let image = gpu::images::borrow_texture_from(
            ctx,
            &backend,
            SurfaceOrigin::TopLeft,
            ColorType::RGBA8888,
            AlphaType::Premul,
            None,
        )?;
        let mut texture = &source.0;
        let mut previous_size = plan.input;
        for (stage_index, (step, destination)) in plan.stages.iter().zip(&stages).enumerate() {
            let (inverse, _) = plan.resample(stage_index);
            let offsets: Vec<_> = plans
                .iter()
                .map(|source| source.resample(stage_index).1)
                .collect();
            self.encode_resample(
                &command,
                texture,
                destination,
                previous_size,
                step.size,
                inverse,
                &offsets,
            )?;
            texture = destination;
            previous_size = step.size;
        }
        self.encode_blur(
            &command,
            texture,
            &temporary,
            plan.output_size(),
            plan.output_sigma()[0],
            true,
        )?;
        self.encode_blur(
            &command,
            &temporary,
            &output,
            plan.output_size(),
            plan.output_sigma()[1],
            false,
        )?;
        source.1.canvas().clear(Color::TRANSPARENT);
        for (index, picture) in pictures.iter().enumerate() {
            let x = (index % page.columns as usize) as f32 * plan.input[0] as f32;
            let y = (index / page.columns as usize) as f32 * plan.input[1] as f32;
            let canvas = source.1.canvas();
            canvas.save();
            canvas.clip_rect(
                Rect::from_xywh(x, y, plan.input[0] as f32, plan.input[1] as f32),
                ClipOp::Intersect,
                false,
            );
            canvas.translate((x, y));
            canvas.draw_picture(picture, None, None);
            canvas.restore();
        }
        let _ = ctx.flush_and_submit();
        command.commit();
        let mut textures = stages;
        textures.push(source.0);
        textures.push(temporary);
        textures.push(output);
        Some(GaussianOutput {
            image,
            plans: plans.to_vec(),
            page,
            _textures: textures,
            bytes,
        })
    }

    fn descriptor([w, h]: [u32; 2]) -> Option<Retained<MTLTextureDescriptor>> {
        if w == 0 || h == 0 || w > TEXTURE_EDGE || h > TEXTURE_EDGE {
            return None;
        }
        let descriptor = unsafe {
            MTLTextureDescriptor::texture2DDescriptorWithPixelFormat_width_height_mipmapped(
                MTLPixelFormat::RGBA8Unorm,
                w as usize,
                h as usize,
                false,
            )
        };
        descriptor.setStorageMode(MTLStorageMode::Private);
        descriptor.setUsage(
            MTLTextureUsage::RenderTarget
                | MTLTextureUsage::ShaderRead
                | MTLTextureUsage::ShaderWrite,
        );
        Some(descriptor)
    }

    fn allocation_size(&self, plan: &GaussianPlan, page: Page) -> Option<usize> {
        std::iter::once(plan.input)
            .chain(plan.stages.iter().map(|s| s.size))
            .chain([plan.output_size(); 2])
            .try_fold(0_usize, |bytes, cell| {
                let dimensions = [
                    cell[0].checked_mul(page.columns)?,
                    cell[1].checked_mul(page.rows)?,
                ];
                let descriptor = Self::descriptor(dimensions)?;
                bytes.checked_add(
                    self.device
                        .heapTextureSizeAndAlignWithDescriptor(&descriptor)
                        .size,
                )
            })
    }

    fn texture(&self, size: [u32; 2]) -> Option<Retained<ProtocolObject<dyn MTLTexture>>> {
        let descriptor = Self::descriptor(size)?;
        self.device.newTextureWithDescriptor(&descriptor)
    }

    fn target(
        &self,
        ctx: &mut gpu::DirectContext,
        size: [u32; 2],
    ) -> Option<(Retained<ProtocolObject<dyn MTLTexture>>, Surface)> {
        let texture = self.texture(size)?;
        let info = unsafe { mtl::TextureInfo::new(Retained::as_ptr(&texture) as mtl::Handle) };
        let target = backend_render_targets::make_mtl((size[0] as i32, size[1] as i32), &info);
        let surface = gpu::surfaces::wrap_backend_render_target(
            ctx,
            &target,
            SurfaceOrigin::TopLeft,
            ColorType::RGBA8888,
            None,
            None,
        )?;
        Some((texture, surface))
    }

    fn encode_blur(
        &self,
        command: &ProtocolObject<dyn MTLCommandBuffer>,
        source: &ProtocolObject<dyn MTLTexture>,
        output: &ProtocolObject<dyn MTLTexture>,
        cell: [u32; 2],
        sigma: f32,
        horizontal: bool,
    ) -> Option<()> {
        let taps = linear_taps(sigma);
        let params = BlurParams {
            width: output.width() as u32,
            height: output.height() as u32,
            cell_width: cell[0],
            cell_height: cell[1],
            count: taps.len() as u32,
            horizontal: u32::from(horizontal),
        };
        let encoder = command.computeCommandEncoder()?;
        encoder.setComputePipelineState(&self.blur);
        unsafe {
            encoder.setTexture_atIndex(Some(source), 0);
            encoder.setTexture_atIndex(Some(output), 1);
            encoder.setBytes_length_atIndex(
                NonNull::from(&params).cast::<c_void>(),
                size_of::<BlurParams>(),
                0,
            );
            encoder.setBytes_length_atIndex(
                NonNull::new(taps.as_ptr().cast_mut().cast::<c_void>())?,
                size_of_val(taps.as_slice()),
                1,
            );
        }
        self.dispatch(&encoder, &self.blur, params.width, params.height);
        encoder.endEncoding();
        Some(())
    }

    #[allow(clippy::too_many_arguments)]
    fn encode_resample(
        &self,
        command: &ProtocolObject<dyn MTLCommandBuffer>,
        source: &ProtocolObject<dyn MTLTexture>,
        output: &ProtocolObject<dyn MTLTexture>,
        source_cell: [u32; 2],
        output_cell: [u32; 2],
        scale: [f32; 2],
        offsets: &[[f32; 2]],
    ) -> Option<()> {
        let params = ResampleParams {
            source_cell,
            output_cell,
            output_size: [output.width() as u32, output.height() as u32],
            scale,
        };
        let slots = (params.output_size[0] / output_cell[0] * params.output_size[1]
            / output_cell[1]) as usize;
        let mut cell_offsets = offsets.to_vec();
        cell_offsets.resize(slots, offsets[0]);
        let encoder = command.computeCommandEncoder()?;
        encoder.setComputePipelineState(&self.resample);
        unsafe {
            encoder.setTexture_atIndex(Some(source), 0);
            encoder.setTexture_atIndex(Some(output), 1);
            encoder.setBytes_length_atIndex(
                NonNull::from(&params).cast::<c_void>(),
                size_of::<ResampleParams>(),
                0,
            );
            encoder.setBytes_length_atIndex(
                NonNull::new(cell_offsets.as_mut_ptr().cast::<c_void>())?,
                size_of_val(cell_offsets.as_slice()),
                1,
            );
        }
        self.dispatch(
            &encoder,
            &self.resample,
            params.output_size[0],
            params.output_size[1],
        );
        encoder.endEncoding();
        Some(())
    }

    fn dispatch(
        &self,
        encoder: &ProtocolObject<dyn MTLComputeCommandEncoder>,
        pipeline: &ProtocolObject<dyn MTLComputePipelineState>,
        w: u32,
        h: u32,
    ) {
        let width = pipeline.threadExecutionWidth();
        encoder.dispatchThreads_threadsPerThreadgroup(
            MTLSize {
                width: w as usize,
                height: h as usize,
                depth: 1,
            },
            MTLSize {
                width,
                height: (pipeline.maxTotalThreadsPerThreadgroup() / width).max(1),
                depth: 1,
            },
        );
    }
}

#[repr(C)]
struct BlurParams {
    width: u32,
    height: u32,
    cell_width: u32,
    cell_height: u32,
    count: u32,
    horizontal: u32,
}
#[repr(C)]
struct ResampleParams {
    source_cell: [u32; 2],
    output_cell: [u32; 2],
    output_size: [u32; 2],
    scale: [f32; 2],
}

// The output never escapes its renderer-owned retirement scope. Even unwinding
// the consumer flushes its final use before enqueuing the same-queue marker.
// Dropping the renderer drops wrappers; submitted Metal commands independently
// retain the resources they reference until GPU completion.
struct Retirement<'a> {
    ctx: &'a mut gpu::DirectContext,
    marker: Option<Retained<ProtocolObject<dyn MTLCommandBuffer>>>,
    output: Option<GaussianOutput>,
    retired: &'a mut VecDeque<Retired>,
}

impl Drop for Retirement<'_> {
    fn drop(&mut self) {
        let _ = self.ctx.flush_and_submit();
        let marker = self.marker.take().unwrap();
        marker.commit();
        self.retired.push_back(Retired {
            marker,
            output: self.output.take().unwrap(),
        });
    }
}

#[cfg(test)]
mod tests;

impl crate::render::effects::executor::FilteredOutput for GaussianOutput {
    fn draw(&self, canvas: &Canvas, index: usize, origin: [f32; 2], paint: &Paint) {
        GaussianOutput::draw(self, canvas, index, origin, paint);
    }
}

impl crate::render::effects::executor::EffectExecutor for GaussianExecutor {
    fn set_budget(&mut self, budget: VramBudget) {
        // Submitted outputs and their completion markers retain ownership. A
        // changed admission target neither polls retirement nor credits release.
        self.budget = budget;
    }

    fn set_retirement_wake(&mut self, wake: Arc<dyn Fn() + Send + Sync>) {
        self.detached = Some(Box::new(DetachedRetirement {
            wake,
            submitted: 0,
            completed: Arc::new(AtomicU64::new(0)),
            blocked: false,
        }));
    }

    fn waiting_for_retirement(&self) -> bool {
        self.detached
            .as_ref()
            .is_some_and(|d| d.blocked && d.completed.load(Ordering::Acquire) < d.submitted)
    }

    fn begin_frame(&mut self) {
        if let Some(detached) = &mut self.detached {
            detached.blocked = false;
        }
        self.frame_bytes = 0;
        self.poll();
    }
    fn transient_bytes(&self) -> usize {
        self.bytes
    }

    fn admit(
        &mut self,
        ctx: &gpu::DirectContext,
        plan: &GaussianPlan,
        remaining: usize,
    ) -> crate::render::effects::executor::Admission {
        use crate::render::effects::executor::Admission;
        self.poll();
        if self.unavailable {
            return Admission::Unsupported;
        }
        let Some(page_limit) = self.page_limit(plan) else {
            return Admission::Unsupported;
        };
        let Some(minimum) = plan
            .page(1, page_limit, TEXTURE_EDGE)
            .and_then(|p| self.allocation_size(plan, p))
        else {
            return Admission::Unsupported;
        };
        if minimum > page_limit
            || !self.budget.admits_gpu_allocation(
                ctx.resource_cache_usage().resource_bytes,
                ctx.resource_cache_purgeable_bytes(),
                minimum,
            )
        {
            return Admission::Unsupported;
        }
        if minimum > IN_FLIGHT_BYTES.saturating_sub(self.frame_bytes) {
            return self.pending(minimum);
        }
        match self.page(plan, remaining) {
            Some(page)
                if self.allocation_size(plan, page).is_some_and(|n| {
                    n <= IN_FLIGHT_BYTES.saturating_sub(self.frame_bytes) && self.admits(ctx, n)
                }) =>
            {
                Admission::Ready(page)
            }
            Some(_) => match self.page(plan, 1) {
                Some(page) if self.admits(ctx, minimum) => Admission::Ready(page),
                _ => self.pending(minimum),
            },
            None => self.pending(minimum),
        }
    }

    fn execute(
        &mut self,
        ctx: &mut gpu::DirectContext,
        plans: &[GaussianPlan],
        page: Page,
        sources: &[Picture],
        draw: &mut dyn FnMut(&dyn crate::render::effects::executor::FilteredOutput),
    ) -> bool {
        let bytes = plans
            .first()
            .and_then(|p| self.allocation_size(p, page))
            .unwrap_or(usize::MAX);
        if bytes > IN_FLIGHT_BYTES.saturating_sub(self.frame_bytes) {
            return false;
        }
        if self
            .render_many(ctx, plans, page, sources, |output| draw(output))
            .is_none()
        {
            // Admission already proved the operation fits. An allocation or
            // encoder failure must not leave a tile retrying the same cursor
            // forever. Subsequent units use the existing portable effect owner.
            self.unavailable = true;
            return false;
        }
        self.frame_bytes += bytes;
        crate::metrics::bump_effect_rebakes(page.count as u32);
        true
    }
}
