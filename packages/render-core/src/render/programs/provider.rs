//! What the paint walk asks about programs: [`ProgramProvider`], handed to every
//! paint like the image and text providers. [`LivePrograms`] answers from the
//! frame's [`ProgramStore`]; [`NoPrograms`] draws no program anywhere.

use std::cell::RefCell;
use std::collections::HashMap;

use skia_safe::{Canvas, Image, ImageInfo, Matrix, Shader, Surface};

use super::{BuiltinInputs, ProgramStore, Role};
use crate::scene::paint_data::ProgramUse;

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

/// A node's subtree baked for its program effects: the image covers what the
/// node paints, from node-local `origin`, at `density` image pixels per
/// node-local unit.
#[derive(Clone)]
pub struct EffectContent {
    pub image: Image,
    pub density: f32,
    pub origin: [f32; 2],
}

/// The program effects of one node about to be drawn, in stack order.
pub struct ProgramEffectUse<'a> {
    pub node_id: u32,
    pub uses: &'a [&'a ProgramUse],
    /// The node's local box.
    pub size: [f32; 2],
    /// Local → world for the node.
    pub world: &'a Matrix,
    /// Device pixels per node-local unit of the surface the output lands on.
    pub pixel_scale: f32,
}

/// Identity of one on-demand effect bake within a paint: the node, the
/// occurrence drawing it (an instance's override lens, 0 for none), its world
/// placement and the density it was baked at.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct EffectBakeKey {
    pub node_id: u32,
    pub occurrence: u64,
    pub world: [u32; 9],
    pub density: u32,
}

impl EffectBakeKey {
    pub fn new(node_id: u32, occurrence: u64, world: &Matrix, density: f32) -> Self {
        let mut bits = [0u32; 9];
        for (i, slot) in bits.iter_mut().enumerate() {
            *slot = world[i].to_bits();
        }
        Self {
            node_id,
            occurrence,
            world: bits,
            density: density.to_bits(),
        }
    }
}

/// Content bakes made on demand for occurrences the frame pre-pass does not
/// bake (component-instance occurrences, mostly), kept across renders while
/// nothing in the scene was re-projected and the logical frame is the same
/// — `token` names that — so a retry, a pan or the next tile reuses them.
/// Bounded by [`MAX_OCCURRENCE_BAKE_BYTES`]: past it the store starts over.
#[derive(Default)]
pub struct OccurrenceBakes {
    token: (u64, u64),
    entries: HashMap<EffectBakeKey, EffectContent>,
    bytes: usize,
}

/// Most bytes [`OccurrenceBakes`] holds.
pub const MAX_OCCURRENCE_BAKE_BYTES: usize = 256 << 20;

impl OccurrenceBakes {
    /// Forget everything unless `token` (projection epoch, logical frame) is
    /// the one the bakes were made under.
    pub fn validate(&mut self, token: (u64, u64)) {
        if self.token != token {
            self.clear();
            self.token = token;
        }
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.bytes = 0;
    }

    /// Bytes held (for the VRAM budget).
    pub fn byte_usage(&self) -> usize {
        self.bytes
    }

    fn get(&self, key: &EffectBakeKey) -> Option<EffectContent> {
        self.entries.get(key).cloned()
    }

    fn insert(&mut self, key: EffectBakeKey, content: EffectContent) {
        let bytes = (content.image.width() as usize) * (content.image.height() as usize) * 4;
        if self.bytes.saturating_add(bytes) > MAX_OCCURRENCE_BAKE_BYTES {
            self.clear();
        }
        self.bytes = self.bytes.saturating_add(bytes);
        if let Some(old) = self.entries.insert(key, content) {
            let old_bytes = (old.image.width() as usize) * (old.image.height() as usize) * 4;
            self.bytes = self.bytes.saturating_sub(old_bytes);
        }
    }
}

pub trait ProgramProvider {
    /// The node-local shader of a program fill, or `None` to draw nothing (an
    /// unregistered or failed program, a knob count that does not match the
    /// definition). `canvas` is where the fill is drawn; a stateful fill
    /// allocates its buffers compatible with it.
    fn fill_shader(&self, fill: &ProgramFillUse, canvas: &Canvas) -> Option<Shader>;

    /// Record that a program use was refused by the walk (e.g. on text).
    fn refuse(&self, wire_id: u32, message: &str);

    /// How far the usable effects among `uses` may reach outside the box (the
    /// widest declared bleed), or `None` when none of them can draw — the node
    /// is then painted as if it carried none. Unusable uses are diagnosed.
    fn effect_bleed(&self, _uses: &[&ProgramUse]) -> Option<f32> {
        None
    }

    /// The usable effects of `effect`, composed in stack order over `content`
    /// (each one's output is the next one's `content`); `None` when none can
    /// draw.
    fn effect_shader(&self, _effect: &ProgramEffectUse, _content: Shader) -> Option<Shader> {
        None
    }

    /// The subtree of node `node_id` as the frame's pre-pass baked it, when it
    /// did (the canvas occurrence only — never an instance's).
    fn baked_effect_content(&self, _node_id: u32) -> Option<EffectContent> {
        None
    }

    /// A bake this paint already made under `key`.
    fn cached_effect_content(&self, _key: &EffectBakeKey) -> Option<EffectContent> {
        None
    }

    /// Keep a bake for the rest of this paint.
    fn remember_effect_content(&self, _key: EffectBakeKey, _content: EffectContent) {}

    /// Whether one more on-demand bake of `bytes` fits this paint's budget
    /// (counted when it does).
    fn admit_on_demand_bake(&self, _bytes: usize) -> bool {
        true
    }

    /// An occurrence drawn without its effect for want of budget: its world
    /// region is painted again on a later frame.
    fn defer_effect(&self, _world_region: skia_safe::Rect) {}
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
    /// What the frame's pre-pass baked, by node id.
    baked: Option<&'a HashMap<u32, EffectContent>>,
    /// Bakes made on demand (instance occurrences, nodes the pre-pass did not
    /// reach), so every tile of one occurrence reuses one: the engine's
    /// cross-render store, or one local to this paint.
    occurrences: Option<&'a RefCell<OccurrenceBakes>>,
    local_occurrences: RefCell<OccurrenceBakes>,
    /// On-demand bakes admitted this paint, and their bytes.
    on_demand_spent: std::cell::Cell<(u32, usize)>,
    /// World regions drawn without their effect for want of budget.
    deferred: RefCell<Vec<skia_safe::Rect>>,
}

impl<'a> LivePrograms<'a> {
    pub fn new(store: &'a mut ProgramStore, frame: ProgramFrame) -> Self {
        Self {
            store: RefCell::new(store),
            frame,
            baked: None,
            occurrences: None,
            local_occurrences: RefCell::new(OccurrenceBakes::default()),
            on_demand_spent: std::cell::Cell::new((0, 0)),
            deferred: RefCell::new(Vec::new()),
        }
    }

    /// Keep on-demand bakes in `store` (the caller validates its token).
    pub fn with_occurrence_bakes(mut self, store: &'a RefCell<OccurrenceBakes>) -> Self {
        self.occurrences = Some(store);
        self
    }

    fn occurrence_store(&self) -> &RefCell<OccurrenceBakes> {
        self.occurrences.unwrap_or(&self.local_occurrences)
    }

    /// The world regions this paint drew without their effect for want of
    /// on-demand budget; the caller repaints them on a later frame.
    pub fn take_deferred_effect_regions(&self) -> Vec<skia_safe::Rect> {
        std::mem::take(&mut self.deferred.borrow_mut())
    }

    /// Answer `baked_effect_content` from the frame's pre-pass.
    pub fn with_effect_content(mut self, baked: &'a HashMap<u32, EffectContent>) -> Self {
        self.baked = Some(baked);
        self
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

    fn effect_bleed(&self, uses: &[&ProgramUse]) -> Option<f32> {
        let mut store = self.store.borrow_mut();
        let mut bleed: Option<f32> = None;
        for program in uses {
            if store.check_usage(program.wire_id, Role::Effect, program.knobs.len()) {
                let b = store.effect_bleed(program.wire_id).unwrap_or(0.0);
                bleed = Some(bleed.map_or(b, |prev| prev.max(b)));
            }
        }
        bleed
    }

    fn effect_shader(&self, effect: &ProgramEffectUse, content: Shader) -> Option<Shader> {
        let mut inputs = self.frame.builtins(effect.world, effect.size, 1.0);
        inputs.pixel_scale = effect.pixel_scale;
        let store = self.store.borrow();
        let mut out: Option<Shader> = None;
        for program in effect.uses {
            let input = out.clone().unwrap_or_else(|| content.clone());
            if let Some(shader) =
                store.effect_shader(program.wire_id, &program.knobs, &inputs, input)
            {
                out = Some(shader);
            }
        }
        out
    }

    fn baked_effect_content(&self, node_id: u32) -> Option<EffectContent> {
        self.baked?.get(&node_id).cloned()
    }

    fn cached_effect_content(&self, key: &EffectBakeKey) -> Option<EffectContent> {
        self.occurrence_store().borrow().get(key)
    }

    fn remember_effect_content(&self, key: EffectBakeKey, content: EffectContent) {
        self.occurrence_store().borrow_mut().insert(key, content);
    }

    fn admit_on_demand_bake(&self, bytes: usize) -> bool {
        let (count, spent) = self.on_demand_spent.get();
        let admitted = count < super::MAX_ON_DEMAND_EFFECT_BAKES
            && spent.saturating_add(bytes) <= super::MAX_ON_DEMAND_EFFECT_BAKE_BYTES;
        if admitted {
            self.on_demand_spent
                .set((count + 1, spent.saturating_add(bytes)));
        }
        admitted
    }

    fn defer_effect(&self, world_region: skia_safe::Rect) {
        self.deferred.borrow_mut().push(world_region);
    }
}

/// A surface on `canvas`'s own device (the GPU the live tiles draw with).
fn allocate_on_device(canvas: &Canvas, w: i32, h: i32) -> Option<Surface> {
    canvas.new_surface(&ImageInfo::new_n32_premul((w, h), None), None)
}
