use super::{
    assets::enforce_cpu_asset_budget, frame::cancel_inflight_metatile, tiles::drop_tile,
    RenderState,
};
use crate::budget::VramBudget;
use crate::resource_budget::{valid_budget, ResourceBudgetError, ResourceBudgetSnapshot};
use skia_safe::gpu;

#[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
impl RenderState {
    /// Whether a rest would find something to give back.
    pub(crate) fn may_have_excess_scratch(&mut self) -> bool {
        self.ctx.resource_cache_usage().resource_bytes > self.idle_cache_target()
    }

    /// What a canvas keeps while nothing happens: live tiles, previews and one
    /// screenful of slack for each of the screen and three presentation buffers.
    /// A large view must not disable the normal desktop scratch cleanup.
    fn idle_cache_target(&mut self) -> usize {
        let screen = (self.viewport.surface_w * self.viewport.surface_h * 4.) as usize;
        self.textures
            .byte_usage()
            .saturating_add(self.preview_reservation())
            .saturating_add(screen.saturating_mul(4))
            .min(VramBudget::desktop().skia_cache_limit_bytes())
    }

    /// One LRU step on the context owner. A shadow mask can be cached behind
    /// a unique key and not count as immediately purgeable scratch. Ganesh's
    /// budget enforcement can release those references, unlike a scratch purge.
    /// Return whether another step can make progress. Never wait for the GPU.
    pub(crate) fn trim_idle_cache_step(&mut self) -> bool {
        let target = self.idle_cache_target();
        self.trim_cache_step(target)
    }

    pub(crate) fn trim_cache_step(&mut self, target: usize) -> bool {
        const STEP: usize = 4 * 1024 * 1024;
        self.ctx.check_async_work_completion();
        let before = self.ctx.resource_cache_usage().resource_bytes;
        let active = self.ctx.resource_cache_limit();
        if before <= target || active <= target {
            return false;
        }
        let limit = before.saturating_sub(STEP).max(target);
        if limit >= active {
            // The context already exceeds its active limit. Live resources
            // are pinned, so a tighter limit cannot request a bounded step.
            return false;
        }
        self.ctx.set_resource_cache_limit(limit);
        self.ctx.set_resource_cache_limit(active);
        let after = self.ctx.resource_cache_usage().resource_bytes;
        after < before && after > target
    }
}

impl RenderState {
    pub fn claim_resource_budget(
        &mut self,
        generation: u64,
    ) -> Result<ResourceBudgetSnapshot, ResourceBudgetError> {
        if generation == 0 || generation <= self.resource_owner_generation {
            return Err(ResourceBudgetError::StaleOwner);
        }
        self.resource_owner_generation = generation;
        self.resource_budget_revision = 0;
        Ok(self.resource_budget_snapshot())
    }
    pub fn apply_resource_budget(
        &mut self,
        generation: u64,
        revision: u64,
        cap_bytes: usize,
    ) -> Result<ResourceBudgetSnapshot, ResourceBudgetError> {
        let budget = self.reference_budget.with_runtime_cap(cap_bytes);
        if !valid_budget(budget) {
            return Err(ResourceBudgetError::InvalidBudget);
        }
        if generation != self.resource_owner_generation || revision <= self.resource_budget_revision
        {
            return Err(ResourceBudgetError::StaleOwner);
        }
        self.set_resource_budget(budget);
        self.resource_budget_revision = revision;
        Ok(self.resource_budget_snapshot())
    }
    pub(crate) fn set_resource_budget(&mut self, budget: VramBudget) {
        self.requested_budget = budget;
        self.apply_effective_budget();
    }

    /// Whether the system is short of memory. While it is, the canvas holds
    /// itself to no more than the fixed desktop budget
    /// (`VramBudget::under_memory_pressure`) and sheds what it holds above
    /// that; once it passes, the requested budget applies again.
    pub fn set_memory_pressure(&mut self, under_pressure: bool) {
        if self.memory_pressure == under_pressure {
            return;
        }
        self.memory_pressure = under_pressure;
        self.apply_effective_budget();
    }

    fn apply_effective_budget(&mut self) {
        let budget = if self.memory_pressure {
            self.requested_budget.under_memory_pressure()
        } else {
            self.requested_budget
        };
        if budget.cap_bytes() < self.budget.cap_bytes() {
            // Derived scratch may retain an allocation sized for the old quota.
            // A continuation's private pixels are discarded and its full-fidelity
            // tile group will be scheduled again; canonical scene is unchanged.
            self.release_zoom_preview();
            self.coverage.clear();
            cancel_inflight_metatile(self);
            self.bleed_scratches = Default::default();
        }
        if let Some(executor) = self.effect_executor.as_mut() {
            executor.set_budget(budget);
        }
        self.ctx
            .set_resource_cache_limit(budget.skia_cache_limit_bytes());
        self.retained_text_layout
            .set_working_byte_limit(budget.retained_text_limit_bytes());
        enforce_cpu_asset_budget(
            &mut self.assets,
            self.frame_counter,
            budget.cpu_decoded_limit_bytes(),
        );
        self.raster_prep
            .set_byte_limit(budget.cpu_decoded_limit_bytes());
        // Snapshot admission, soft pressure, coverage, effects and export all
        // consume this live field. Visible working sets and active jobs remain protected.
        self.scene_reveal_region.clear();
        self.budget = budget;
        self.sync_tile_pool_target();
    }

    fn preview_reservation(&mut self) -> usize {
        #[cfg(desktop_zoom_preview)]
        {
            self.zoom_preview_bytes()
        }
        #[cfg(not(desktop_zoom_preview))]
        {
            0
        }
    }

    /// Zoom-preview pixels share the tile pool's byte budget, so live tiles
    /// shrink by what the preview holds and the two never exceed it together.
    pub(super) fn sync_tile_pool_target(&mut self) {
        let preview = self.preview_reservation();
        self.textures
            .set_budget_bytes(self.budget.tile_pool_bytes().saturating_sub(preview));
    }
    pub fn read_resource_budget(
        &self,
        generation: u64,
    ) -> Result<ResourceBudgetSnapshot, ResourceBudgetError> {
        if generation != self.resource_owner_generation {
            return Err(ResourceBudgetError::StaleOwner);
        }
        Ok(self.resource_budget_snapshot())
    }
    pub fn discard_derived_resources(
        &mut self,
        generation: u64,
    ) -> Result<ResourceBudgetSnapshot, ResourceBudgetError> {
        if generation != self.resource_owner_generation {
            return Err(ResourceBudgetError::StaleOwner);
        }
        #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
        self.discard_overlay();
        self.clear_derived_resources();
        self.ctx
            .purge_unlocked_resources(gpu::PurgeResourceOptions::AllResources);
        // No GPU drain, completion or physical reclaim credit is inferred here.
        Ok(self.resource_budget_snapshot())
    }

    // The CPU scene, registrations and any pinned export remain independent.
    pub(crate) fn clear_derived_resources(&mut self) {
        let tiles: Vec<_> = self.bake_factors.keys().copied().collect();
        for tile in tiles {
            drop_tile(self, tile);
        }
        self.retained_prev.clear();
        self.release_zoom_preview();
        self.coverage.clear();
        cancel_inflight_metatile(self);
        self.bleed_scratches = Default::default();
        self.phantom_temp = None;
        self.discard_direct_paint();
        self.scene_reveal_region.clear();
        self.reveal_hold.release();
        self.staged_text.clear();
        self.snapshot_pool.clear();
        self.retained_text_layout.clear();
        *self.variant_bounds.get_mut() = Default::default();
        self.text_layout.clear();
        self.text_override_layout.clear();
        self.resource_needs = Default::default();
        self.image_detail_wants = Default::default();
        self.variant_facts.clear();
        self.instance_groups = None;
        self.pending = None;
        self.raster_prep.clear_finished();
        let asset_ids: Vec<_> = self.assets.iter().map(|(id, _)| *id).collect();
        for id in asset_ids {
            let entry = self.assets.get_mut(&id).expect("registered asset");
            entry.gpu_texture = None;
            entry.detail = None;
            entry.mipmapped = false;
            entry.upload_px = (0, 0);
            if entry.is_encoded() {
                entry.set_cpu_source(None);
            }
        }
    }

    pub fn resource_budget_snapshot(&self) -> ResourceBudgetSnapshot {
        let usage = self.ctx.resource_cache_usage();
        let (encoded, rgba) = self.cpu_asset_bytes();
        ResourceBudgetSnapshot {
            host_instance: None,
            owner_generation: self.resource_owner_generation,
            revision: self.resource_budget_revision,
            reference_bytes: self.reference_budget.cap_bytes(),
            // The owner's quota; the limits below are what applies now.
            cap_bytes: self.requested_budget.cap_bytes(),
            cache_limit_bytes: self.budget.skia_cache_limit_bytes(),
            tile_pool_bytes: self.budget.tile_pool_bytes(),
            cpu_decoded_limit_bytes: self.budget.cpu_decoded_limit_bytes(),
            retained_text_limit_bytes: self.budget.retained_text_limit_bytes(),
            context_budgeted_bytes: usage.resource_bytes,
            context_purgeable_bytes: self.ctx.resource_cache_purgeable_bytes(),
            external_effect_bytes: self.effect_transient_bytes(),
            cpu_encoded_bytes_estimate: encoded,
            cpu_rgba_bytes_estimate: rgba,
        }
    }
}
