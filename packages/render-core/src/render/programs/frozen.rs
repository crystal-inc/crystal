//! [`ExportPrograms`]: the programs of an export, one FROZEN frame.
//!
//! An export is a document, not a moment of the canvas: every program draws at
//! the export's own time (0 unless the request names one: a video frame does)
//! with no pointer, and a stateful fill draws its FIRST frame, computed on its
//! own buffers, never the state the live canvas has stepped to, whatever the
//! time. Two exports of one scene at one time are therefore the same pixels
//! whenever they run.
//!
//! `pixelScale` is the raster density the shader lands at on the surface being
//! drawn (the export, an island, an effect-content bake), read off the canvas
//! itself: an export's world matrix already carries its scale, so the walk's
//! `factor × world scale` would count it twice.
//!
//! Program effects are baked through the walk's node-local path like on the
//! canvas, always on demand: there is no frame pre-pass to borrow from, no
//! budget to defer past (a deferred effect would be missing from the file).
//! No bake is kept: each part of an export drawn in parts bakes the effects it
//! shows.

use std::cell::RefCell;
use std::hash::{DefaultHasher, Hash, Hasher};

use skia_safe::{Canvas, Shader};

use super::provider::allocate_on_device;
use super::{ProgramEffectUse, ProgramFillUse, ProgramFrame, ProgramProvider, ProgramStore, Role};
use crate::scene::paint_data::ProgramUse;

/// `store` is the export's PINNED store ([`ProgramStore::pinned`]), taken when
/// the export was accepted, so a definition registered or removed while the
/// export runs never reaches its pixels.
pub struct ExportPrograms<'a> {
    store: RefCell<&'a mut ProgramStore>,
    /// The one frame every program of this export draws at.
    frame: ProgramFrame,
    /// Nodes drawn without their program effects (their content could not be
    /// baked), in paint order.
    omitted: RefCell<Vec<(u32, u64)>>,
}

impl<'a> ExportPrograms<'a> {
    /// `frame` is [`ExportPrograms::frame_at`] the export's time.
    pub fn new(store: &'a mut ProgramStore, frame: ProgramFrame) -> Self {
        Self {
            store: RefCell::new(store),
            frame,
            omitted: RefCell::new(Vec::new()),
        }
    }

    /// Each omitted node and its path through the instances of this picture.
    pub fn take_omitted_effects(&self) -> Vec<(u32, u64)> {
        std::mem::take(&mut self.omitted.borrow_mut())
    }
}

impl ExportPrograms<'_> {
    /// The frame an export at `time_s` seconds draws: that time, no pointer,
    /// not pressed. `frame` is the 60 Hz frame index of the time
    /// (`round(time_s · 60)`); it only names the moment, since an export never
    /// steps a stateful fill (that draws its first frame at every time).
    pub fn frame_at(time_s: f32) -> ProgramFrame {
        ProgramFrame {
            time_s,
            pointer_world: None,
            prev_pointer_world: None,
            pressed: false,
            frame: (f64::from(time_s) * 60.0).round() as u64,
            frozen: true,
        }
    }
}

/// Device pixels per local unit of what `canvas` draws now.
fn canvas_density(canvas: &Canvas) -> f32 {
    crate::render::paint::program_effect_linear_scale(&canvas.local_to_device_as_3x3())
}

impl ProgramProvider for ExportPrograms<'_> {
    fn fill_shader(&self, fill: &ProgramFillUse, canvas: &Canvas) -> Option<Shader> {
        let mut inputs = self.frame.builtins(fill.world, fill.size, 1.0);
        inputs.pixel_scale = canvas_density(canvas);
        let mut store = self.store.borrow_mut();
        if !store.check_usage(fill.wire_id, Role::Fill, fill.knobs.len()) {
            return None;
        }
        let state = if store.has_state_pass(fill.wire_id) {
            let mut alloc = |w: i32, h: i32| allocate_on_device(canvas, w, h);
            Some(store.first_state(fill.wire_id, fill.knobs, &inputs, &mut alloc)?)
        } else {
            None
        };
        store.fill_shader(fill.wire_id, fill.knobs, &inputs, state.as_ref())
    }

    fn refuse(&self, wire_id: u32, message: &str) {
        self.store.borrow_mut().report(wire_id, message.to_owned());
    }

    fn effect_bleed(&self, uses: &[&ProgramUse]) -> Option<f32> {
        self.store.borrow_mut().usable_effects_bleed(uses)
    }

    fn all_effects_usable(&self, uses: &[&ProgramUse]) -> bool {
        let store = self.store.borrow();
        uses.iter()
            .all(|p| store.is_usable(p.wire_id, Role::Effect, p.knobs.len()))
    }

    fn effect_shader(&self, effect: &ProgramEffectUse, content: Shader) -> Option<Shader> {
        let mut inputs = self.frame.builtins(effect.world, effect.size, 1.0);
        inputs.pixel_scale = effect.pixel_scale;
        self.store
            .borrow()
            .compose_effects(effect.uses, &inputs, content)
    }

    fn effect_omitted(&self, node_id: u32, ancestors: &[u32]) {
        let mut path = DefaultHasher::new();
        ancestors.hash(&mut path);
        self.omitted.borrow_mut().push((node_id, path.finish()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::Matrix;

    #[test]
    fn the_frozen_frame_has_no_time_and_no_pointer() {
        let frame = ExportPrograms::frame_at(0.0);
        let inputs = frame.builtins(&Matrix::new_identity(), [10.0, 10.0], 1.0);
        assert_eq!(inputs.time_s, 0.0);
        assert_eq!(inputs.pointer, None);
        assert_eq!(inputs.prev_pointer, None);
        assert!(!inputs.pressed);
        assert_eq!(frame.frame, 0);
    }

    #[test]
    fn a_frame_at_a_time_carries_that_time_and_its_60_hz_index() {
        let frame = ExportPrograms::frame_at(0.5);
        assert_eq!(frame.time_s, 0.5);
        assert_eq!(frame.frame, 30);
        assert_eq!(frame.pointer_world, None);
        assert!(!frame.pressed);
    }
}
