//! Shipping quota/lifecycle accounting. Cache reads do not measure physical device residency.
use crate::budget::VramBudget;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResourceBudgetError {
    InvalidBudget,
    StaleOwner,
    HostDead,
}
#[derive(Debug, Clone)]
pub struct ResourceBudgetSnapshot {
    /// Native RenderHost identity; a bare/Web RenderState has no native host.
    pub host_instance: Option<u64>,
    pub owner_generation: u64,
    pub revision: u64,
    pub reference_bytes: usize,
    pub cap_bytes: usize,
    pub cache_limit_bytes: usize,
    pub tile_pool_bytes: usize,
    pub cpu_decoded_limit_bytes: usize,
    pub retained_text_limit_bytes: usize,
    pub context_budgeted_bytes: usize,
    pub context_purgeable_bytes: usize,
    pub external_effect_bytes: usize,
    pub cpu_encoded_bytes_estimate: usize,
    pub cpu_rgba_bytes_estimate: usize,
}
pub fn valid_budget(budget: VramBudget) -> bool {
    budget.cap_bytes() > 0
        && budget.tile_pool_bytes() <= budget.cap_bytes()
        && budget.skia_cache_limit_bytes() <= budget.cap_bytes()
}
pub const MINIMUM_CAP_BYTES: usize = crate::tiles::pool::TILE_BYTES;
