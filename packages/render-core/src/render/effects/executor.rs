//! Injected GPU execution for already prepared effect inputs. Scene, clipping,
//! composition and filter-space mapping remain owned by the shared paint walk.

use super::gaussian::{GaussianPlan, Page};
use crate::budget::VramBudget;
use skia_safe::{gpu, Canvas, Paint, Picture};

#[cfg_attr(not(feature = "metal"), allow(dead_code))]
pub(crate) enum Admission {
    Ready(Page),
    /// Submitted work or this frame's budget must drain before continuing.
    Pending,
    /// This input cannot fit the backend's individual-operation limits.
    Unsupported,
}

pub(crate) trait FilteredOutput {
    fn draw(&self, canvas: &Canvas, index: usize, origin: [f32; 2], composition: &Paint);
}

pub(crate) trait EffectExecutor {
    /// Retarget future admission without releasing submitted or retired resources.
    fn set_budget(&mut self, budget: VramBudget);
    fn begin_frame(&mut self);
    /// Only an explicitly driven host can sleep between attempts. A backend
    /// that reports a blocked attempt must wake it when capacity can return.
    #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
    fn set_retirement_wake(&mut self, _wake: std::sync::Arc<dyn Fn() + Send + Sync>) {}
    #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
    fn waiting_for_retirement(&self) -> bool {
        false
    }
    /// External textures are not counted by Skia's budgeted-resource counter.
    fn transient_bytes(&self) -> usize {
        0
    }
    fn admit(
        &mut self,
        ctx: &gpu::DirectContext,
        plan: &GaussianPlan,
        remaining: usize,
    ) -> Admission;
    fn execute(
        &mut self,
        ctx: &mut gpu::DirectContext,
        plans: &[GaussianPlan],
        page: Page,
        sources: &[Picture],
        draw: &mut dyn FnMut(&dyn FilteredOutput),
    ) -> bool;
}
