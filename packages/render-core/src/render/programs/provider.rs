//! What the paint walk asks about programs: [`ProgramProvider`], handed to every
//! paint like the image and text providers. [`LivePrograms`] answers from the
//! frame's [`ProgramStore`]; [`NoPrograms`] draws no program anywhere.

use std::cell::RefCell;

use skia_safe::{Canvas, ImageInfo, Matrix, Shader, Surface};

use super::{BuiltinInputs, ProgramStore};

/// The per-frame inputs every program reads, in WORLD space. The paint walk
/// maps the pointer into each node's local space.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ProgramFrame {
    pub time_s: f32,
    pub pointer_world: Option<[f32; 2]>,
    pub prev_pointer_world: Option<[f32; 2]>,
    pub pressed: bool,
    /// Advances once per rendered frame; a stateful fill steps once per value.
    pub frame: u64,
}

impl ProgramFrame {
    /// The built-ins for a node drawn through `world` (local → world) of size
    /// `size`, rasterized at `factor` device pixels per world unit of the
    /// surface being drawn; `pixelScale` is that raster density in the node.
    pub fn builtins(&self, world: &Matrix, size: [f32; 2], factor: f32) -> BuiltinInputs {
        let inverse = world.invert();
        let local = |p: Option<[f32; 2]>| {
            let p = p?;
            let m = inverse.as_ref()?;
            let q = m.map_point((p[0], p[1]));
            Some([q.x, q.y])
        };
        BuiltinInputs {
            time_s: self.time_s,
            size,
            pointer: local(self.pointer_world),
            prev_pointer: local(self.prev_pointer_world),
            pressed: self.pressed,
            pixel_scale: factor * linear_scale(world),
        }
    }
}

/// The area scale of `m`'s linear part as a length factor: a node turned or
/// sheared keeps its pixel density, a scaled one changes it.
fn linear_scale(m: &Matrix) -> f32 {
    let det = m.scale_x() * m.scale_y() - m.skew_x() * m.skew_y();
    let s = det.abs().sqrt();
    if s.is_finite() {
        s
    } else {
        1.0
    }
}

/// One program fill the walk is about to draw.
pub struct ProgramFillUse<'a> {
    pub node_id: u32,
    pub wire_id: u32,
    pub knobs: &'a [f32],
    /// The node's local box.
    pub size: [f32; 2],
    /// Local → world for the node (the walk's world matrix).
    pub world: &'a Matrix,
    /// World → device factor of the surface being drawn (the tile's bake
    /// factor, a snapshot's bake factor). `pixelScale` is this times the
    /// node's world scale: the raster density the shader actually lands at.
    pub factor: f32,
}

pub trait ProgramProvider {
    /// The node-local shader of a program fill, or `None` to draw nothing (an
    /// unregistered or failed program, a knob count that does not match the
    /// definition). `canvas` is where the fill is drawn; a stateful fill
    /// allocates its buffers compatible with it.
    fn fill_shader(&self, fill: &ProgramFillUse, canvas: &Canvas) -> Option<Shader>;

    /// Record that a program use was refused by the walk (e.g. on text).
    fn refuse(&self, wire_id: u32, message: &str);
}

/// Draws no program (tests, and paths that do not render programs yet).
pub struct NoPrograms;

impl ProgramProvider for NoPrograms {
    fn fill_shader(&self, _: &ProgramFillUse, _: &Canvas) -> Option<Shader> {
        None
    }

    fn refuse(&self, _: u32, _: &str) {}
}

/// The frame's programs: the store (mutably borrowed for state steps and
/// diagnostics) and the frame's inputs.
pub struct LivePrograms<'a> {
    store: RefCell<&'a mut ProgramStore>,
    frame: ProgramFrame,
}

impl<'a> LivePrograms<'a> {
    pub fn new(store: &'a mut ProgramStore, frame: ProgramFrame) -> Self {
        Self {
            store: RefCell::new(store),
            frame,
        }
    }
}

impl ProgramProvider for LivePrograms<'_> {
    fn fill_shader(&self, fill: &ProgramFillUse, canvas: &Canvas) -> Option<Shader> {
        let inputs = self.frame.builtins(fill.world, fill.size, fill.factor);
        let mut store = self.store.borrow_mut();
        if !store.check_usage(fill.wire_id, super::Role::Fill, fill.knobs.len()) {
            return None;
        }
        let state = if !store.has_state_pass(fill.wire_id) {
            None
        } else if canvas.recording_context().is_some() {
            // The live tiles draw on the GPU: only a GPU canvas allocates and
            // advances state, on its own device.
            let mut alloc = |w: i32, h: i32| allocate_on_device(canvas, w, h);
            Some(store.step_state(
                fill.node_id,
                fill.wire_id,
                fill.knobs,
                &inputs,
                self.frame.frame,
                &mut alloc,
            )?)
        } else {
            // A raster scratch, the phantom probe or a picture recording never
            // allocates or steps state: it samples what the GPU tiles produced,
            // or draws nothing.
            Some(store.current_state(fill.node_id, fill.wire_id, fill.size)?)
        };
        store.fill_shader(fill.wire_id, fill.knobs, &inputs, state.as_ref())
    }

    fn refuse(&self, wire_id: u32, message: &str) {
        self.store.borrow_mut().report(wire_id, message.to_owned());
    }
}

/// A surface on `canvas`'s own device (the GPU the live tiles draw with).
fn allocate_on_device(canvas: &Canvas, w: i32, h: i32) -> Option<Surface> {
    canvas.new_surface(&ImageInfo::new_n32_premul((w, h), None), None)
}
