//! [`ProgramStore`]: the registered program definitions, their compiled
//! effects (cached by source), the per-node state buffers and the diagnostics.
//! A plain struct owned by `RenderState`; nothing here is thread-local.

use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::rc::Rc;

use skia_safe::runtime_effect::ChildPtr;
use skia_safe::{
    shaders, BlendMode, Color, Data, FilterMode, Image, MipmapMode, Paint, RuntimeEffect,
    SamplingOptions, Shader, Surface, TileMode,
};

use crate::scene::paint_data::ProgramUse;

#[cfg(not(feature = "blood"))]
use super::{reads_pointer_builtin, reads_time_builtin};
use super::{
    BuiltinInputs, ProgramDef, ProgramDiagnostic, Role, Skeleton, BUILTIN_NAMES, MAX_BLEED,
    MAX_DIAGNOSTICS, MAX_DIAGNOSTICS_JSON_BYTES, MAX_INPUTS, MAX_SOURCE_BYTES, MAX_STATE_BYTES,
    MAX_STATE_SIDE,
};

/// Where `pointer` / `prevPointer` read when there is no pointer: far outside
/// any layer, so a distance test never fires.
#[cfg(not(feature = "blood"))]
const NO_POINTER: [f32; 2] = [-1.0e6, -1.0e6];

/// One compiled source and the skeleton it was compiled under.
struct Compiled {
    effect: RuntimeEffect,
    /// The wrapped source; the compile cache key, kept so unreferenced
    /// entries can be pruned.
    full: String,
}

struct Registered {
    role: Role,
    main: Compiled,
    pass: Option<(Compiled, f32)>,
    inputs: Vec<(String, u8)>,
    /// Total knob floats a usage must supply (the sum of `inputs` counts).
    knob_len: usize,
    /// The main source or the pass reads `time`.
    reads_time: bool,
    /// The main source or the pass reads a pointer built-in.
    reads_pointer: bool,
    /// Effect only: how far its output may reach outside the box.
    bleed: f32,
    /// Identity of what the state buffers hold: a change of either source
    /// restarts every node's state.
    state_key: u64,
}

struct NodeState {
    state_key: u64,
    buffers: [Surface; 2],
    front: usize,
    dims: (i32, i32),
    /// The layer size the buffers were allocated for (a resize restarts the
    /// state even when the capped buffer dims do not change).
    layer_size: [f32; 2],
    last_frame: u64,
    current: Image,
    /// `current` read back to the CPU for a raster presentation: at most one
    /// readback per step (`None` until asked, `Some(None)` when it failed).
    raster_copy: Option<Option<Image>>,
}

impl NodeState {
    /// The two buffers' RGBA bytes.
    fn bytes(&self) -> usize {
        state_bytes(self.dims)
    }
}

#[derive(Default)]
pub struct ProgramStore {
    /// Compiled effects by wrapped source; only sources some registered
    /// definition uses are kept.
    cache: HashMap<String, RuntimeEffect>,
    /// Shared so an export can pin the definitions it started with
    /// ([`ProgramStore::pinned`]) without copying sources or effects.
    programs: HashMap<u32, Rc<Registered>>,
    /// Keyed by (node id, program wire id): a node with two stateful program
    /// fills keeps two independent states.
    states: HashMap<(u32, u32), NodeState>,
    diagnostics: Vec<ProgramDiagnostic>,
    compiles: u64,
    definition_revision: u64,
    state_steps: u64,
    state_readbacks: u64,
    /// Replaces [`MAX_STATE_BYTES`] (tests).
    state_byte_cap: Option<usize>,
}

impl ProgramStore {
    pub(crate) fn definition_revision(&self) -> u64 {
        self.definition_revision
    }

    /// Register (or replace) the definition behind `wire_id`. A definition that
    /// breaks a limit, fails to compile or cannot build a shader is refused:
    /// the reason is returned and recorded as a diagnostic, and nothing stays
    /// attached to `wire_id`. The one exception is a knob named like an
    /// engine built-in: that definition can never be valid, whatever its
    /// source, so it is refused BEFORE the previous definition is touched and
    /// the id keeps drawing what it drew. A successful registration clears the
    /// id's earlier diagnostics.
    pub fn register(&mut self, wire_id: u32, def: ProgramDef) -> Result<(), String> {
        if let Some(message) = reserved_knob(&def) {
            self.record(wire_id, message.clone());
            return Err(message);
        }
        self.definition_revision = self.definition_revision.wrapping_add(1);
        self.programs.remove(&wire_id);
        let result = self.prepare(&def);
        let outcome = match result {
            Ok(registered) => {
                self.programs.insert(wire_id, Rc::new(registered));
                self.clear_diagnostics_of(wire_id);
                Ok(())
            }
            Err(message) => {
                self.drop_states_of(wire_id);
                self.record(wire_id, message.clone());
                Err(message)
            }
        };
        self.prune_cache();
        outcome
    }

    /// The registered definitions as they stand now, in a store of their own:
    /// what an export draws for its whole life, whatever is registered or
    /// unregistered meanwhile. It shares the compiled effects, and holds no
    /// state buffers and no diagnostics ([`ProgramStore::take_diagnostics`]
    /// hands what it records back to the live store).
    pub fn pinned(&self) -> ProgramStore {
        ProgramStore {
            programs: self.programs.clone(),
            ..ProgramStore::default()
        }
    }

    /// Drain the diagnostics recorded so far, oldest first.
    pub fn take_diagnostics(&mut self) -> Vec<ProgramDiagnostic> {
        std::mem::take(&mut self.diagnostics)
    }

    /// Drain the diagnostics as UTF-8 JSON, `[{"wireId":n,"message":"…"}]`,
    /// oldest first, at most [`MAX_DIAGNOSTICS_JSON_BYTES`]. Entries that do
    /// not fit are dropped (they are drained either way); an oversized message
    /// is cut on a character boundary.
    pub fn take_diagnostics_json(&mut self) -> Vec<u8> {
        let mut out = Vec::from(&b"["[..]);
        for (index, diagnostic) in self.take_diagnostics().into_iter().enumerate() {
            let mut message = diagnostic.message.as_str();
            let entry = loop {
                let entry = format!(
                    "{{\"wireId\":{},\"message\":{}}}",
                    diagnostic.wire_id,
                    json_string(message)
                );
                let separator = usize::from(index > 0);
                if out.len() + separator + entry.len() < MAX_DIAGNOSTICS_JSON_BYTES {
                    break Some((separator, entry));
                }
                if message.is_empty() {
                    break None;
                }
                let mut cut = message.len() / 2;
                while !message.is_char_boundary(cut) {
                    cut -= 1;
                }
                message = &message[..cut];
            };
            let Some((separator, entry)) = entry else {
                break;
            };
            if separator == 1 {
                out.push(b',');
            }
            out.extend_from_slice(entry.as_bytes());
        }
        out.push(b']');
        out
    }

    /// Detach `wire_id` and forget its diagnostics: nothing is registered under
    /// it any more, so nothing about it can still be wrong.
    pub fn unregister(&mut self, wire_id: u32) {
        if self.programs.remove(&wire_id).is_some() {
            self.definition_revision = self.definition_revision.wrapping_add(1);
        }
        self.drop_states_of(wire_id);
        self.clear_diagnostics_of(wire_id);
        self.prune_cache();
    }

    /// Record a diagnostic for `wire_id` from outside the store (a payload that
    /// never decoded into a definition).
    pub(crate) fn report(&mut self, wire_id: u32, message: String) {
        self.record(wire_id, message);
    }

    /// Whether a usage of `wire_id` in `role` with `knob_len` floats can draw.
    /// An unregistered id cannot (silently: its definition may still arrive);
    /// a definition of the other role or a knob count that does not match it
    /// cannot either, and that is recorded as a diagnostic. Once while it
    /// stands, never as a wrong-sized uniform block.
    pub fn check_usage(&mut self, wire_id: u32, role: Role, knob_len: usize) -> bool {
        let Some(program) = self.programs.get(&wire_id) else {
            return false;
        };
        let message = if program.role != role {
            let (is, used) = match role {
                Role::Fill => ("an effect", "a fill"),
                Role::Effect => ("a fill", "an effect"),
            };
            format!("program is {is} but is used as {used}")
        } else if knob_len != program.knob_len {
            format!("expected {} knob floats, got {knob_len}", program.knob_len)
        } else {
            return true;
        };
        self.record(wire_id, message);
        false
    }

    /// Whether a usage of `wire_id` in `role` with `knob_len` floats can draw,
    /// without recording anything ([`ProgramStore::check_usage`] diagnoses).
    pub fn is_usable(&self, wire_id: u32, role: Role, knob_len: usize) -> bool {
        self.programs
            .get(&wire_id)
            .is_some_and(|p| p.role == role && p.knob_len == knob_len)
    }

    /// Whether `wire_id` is a fill with a state pass (it must be stepped
    /// before its shader can be built).
    pub fn has_state_pass(&self, wire_id: u32) -> bool {
        self.programs
            .get(&wire_id)
            .is_some_and(|p| p.pass.is_some())
    }

    /// The fill program's shader in node-local units, or `None` when there is
    /// nothing to draw (unknown id, not a fill, wrong knob count, or a stateful
    /// fill without its `state`).
    pub fn fill_shader(
        &self,
        wire_id: u32,
        knobs: &[f32],
        inputs: &BuiltinInputs,
        state: Option<&Image>,
    ) -> Option<Shader> {
        let program = self.usable(wire_id, Role::Fill, knobs)?;
        let mut buffer = None;
        let mut children = Vec::new();
        if program.pass.is_some() {
            let state = state?;
            buffer = Some((state.width(), state.height()));
            let sampling = SamplingOptions::new(FilterMode::Linear, MipmapMode::None);
            children.push(ChildPtr::Shader(state.to_shader(
                (TileMode::Clamp, TileMode::Clamp),
                sampling,
                None,
            )?));
        }
        let uniforms = shader_uniforms(
            &program.main.effect,
            inputs,
            buffer,
            None,
            &program.inputs,
            knobs,
        );
        program.main.effect.make_shader(uniforms, &children, None)
    }

    /// The effect program's shader in node-local units, sampling `content`
    /// (the node's rendered subtree) through its `content` child.
    pub fn effect_shader(
        &self,
        wire_id: u32,
        knobs: &[f32],
        inputs: &BuiltinInputs,
        content: Shader,
    ) -> Option<Shader> {
        let program = self.usable(wire_id, Role::Effect, knobs)?;
        let uniforms = shader_uniforms(
            &program.main.effect,
            inputs,
            None,
            None,
            &program.inputs,
            knobs,
        );
        program
            .main
            .effect
            .make_shader(uniforms, &[ChildPtr::Shader(content)], None)
    }

    /// Advance `node_id`'s state for `frame` and return it. Once per frame,
    /// however many tiles ask. The buffers are (re)allocated through `alloc`,
    /// and the state restarts, when the source, the layer size or the buffer
    /// dims change.
    pub fn step_state(
        &mut self,
        node_id: u32,
        wire_id: u32,
        knobs: &[f32],
        inputs: &BuiltinInputs,
        frame: u64,
        alloc: &mut dyn FnMut(i32, i32) -> Option<Surface>,
    ) -> Option<Image> {
        let program = self.programs.get(&wire_id)?;
        let (pass, scale) = program.pass.as_ref()?;
        if knobs.len() != program.knob_len {
            let message = format!(
                "expected {} knob floats, got {}",
                program.knob_len,
                knobs.len()
            );
            self.record(wire_id, message);
            return None;
        }
        let state_key = program.state_key;
        let dims = state_dims(inputs.size, *scale);

        let key = (node_id, wire_id);
        #[cfg(not(feature = "blood"))]
        let first = {
            let reuse = self.states.get(&key).filter(|s| {
                s.state_key == state_key && s.dims == dims && s.layer_size == inputs.size
            });
            if let Some(state) = reuse {
                if state.last_frame == frame {
                    return Some(state.current.clone());
                }
            }
            reuse.is_none()
        };
        #[cfg(feature = "blood")]
        let first = {
            use super::blood_runtime::{state_action, StateAction, StateStamp};
            let want = StateStamp {
                key: state_key,
                frame,
                layer: inputs.size,
                dims: [dims.0, dims.1],
            };
            if let Some(state) = self.states.get(&key) {
                let held = StateStamp {
                    key: state.state_key,
                    frame: state.last_frame,
                    layer: state.layer_size,
                    dims: [state.dims.0, state.dims.1],
                };
                match state_action(&held, &want) {
                    StateAction::Reuse => return Some(state.current.clone()),
                    StateAction::Step => false,
                    StateAction::Restart => true,
                }
            } else {
                true
            }
        };
        if first {
            self.states.remove(&key);
            let cap = self.state_byte_cap.unwrap_or(MAX_STATE_BYTES);
            #[cfg(not(feature = "blood"))]
            let admitted = self.state_bytes() + state_bytes(dims) <= cap;
            #[cfg(feature = "blood")]
            let admitted =
                super::blood_runtime::state_admitted(self.state_bytes(), state_bytes(dims), cap);
            if !admitted {
                let message = format!(
                    "state buffers would exceed {} MiB together; the state is not allocated",
                    cap >> 20
                );
                self.record(wire_id, message);
                return None;
            }
            let mut a = alloc(dims.0, dims.1)?;
            let mut b = alloc(dims.0, dims.1)?;
            a.canvas().clear(Color::TRANSPARENT);
            b.canvas().clear(Color::TRANSPARENT);
            let current = a.image_snapshot();
            self.states.insert(
                key,
                NodeState {
                    state_key,
                    buffers: [a, b],
                    front: 0,
                    dims,
                    layer_size: inputs.size,
                    last_frame: frame,
                    current,
                    raster_copy: None,
                },
            );
        }

        let uniforms = shader_uniforms(
            &pass.effect,
            inputs,
            Some(dims),
            Some(first),
            &program.inputs,
            knobs,
        );

        let state = self.states.get_mut(&key).expect("allocated above");
        let prev = state.buffers[state.front].image_snapshot().to_shader(
            (TileMode::Clamp, TileMode::Clamp),
            SamplingOptions::default(),
            None,
        )?;
        let Some(shader) = pass
            .effect
            .make_shader(uniforms, &[ChildPtr::Shader(prev)], None)
        else {
            self.record(wire_id, "state pass: shader build failed".into());
            return None;
        };
        let back = 1 - state.front;
        let mut paint = Paint::default();
        paint.set_shader(shader);
        paint.set_blend_mode(BlendMode::Src);
        state.buffers[back].canvas().draw_paint(&paint);
        self.state_steps += 1;
        state.front = back;
        state.current = state.buffers[back].image_snapshot();
        state.raster_copy = None;
        state.last_frame = frame;
        Some(state.current.clone())
    }

    /// A stateful fill's FIRST frame, computed on its own: the pass runs once,
    /// with `firstFrame` set, over cleared buffers allocated through `alloc`.
    /// Nothing is kept and no node's state is read or advanced, so the answer
    /// depends on the definition, the knobs and `inputs` alone (an export).
    pub fn first_state(
        &mut self,
        wire_id: u32,
        knobs: &[f32],
        inputs: &BuiltinInputs,
        alloc: &mut dyn FnMut(i32, i32) -> Option<Surface>,
    ) -> Option<Image> {
        let program = self.usable(wire_id, Role::Fill, knobs)?;
        let (pass, scale) = program.pass.as_ref()?;
        let dims = state_dims(inputs.size, *scale);
        let mut prev = alloc(dims.0, dims.1)?;
        let mut out = alloc(dims.0, dims.1)?;
        prev.canvas().clear(Color::TRANSPARENT);
        out.canvas().clear(Color::TRANSPARENT);

        let uniforms = shader_uniforms(
            &pass.effect,
            inputs,
            Some(dims),
            Some(true),
            &program.inputs,
            knobs,
        );
        let prev = prev.image_snapshot().to_shader(
            (TileMode::Clamp, TileMode::Clamp),
            SamplingOptions::default(),
            None,
        )?;
        let Some(shader) = pass
            .effect
            .make_shader(uniforms, &[ChildPtr::Shader(prev)], None)
        else {
            self.record(wire_id, "state pass: shader build failed".into());
            return None;
        };
        let mut paint = Paint::default();
        paint.set_shader(shader);
        paint.set_blend_mode(BlendMode::Src);
        out.canvas().draw_paint(&paint);
        Some(out.image_snapshot())
    }

    /// How far the usable effects among `uses` may reach outside the box (the
    /// widest declared bleed), or `None` when none of them can draw. Unusable
    /// uses are diagnosed.
    pub fn usable_effects_bleed(&mut self, uses: &[&ProgramUse]) -> Option<f32> {
        let mut bleed: Option<f32> = None;
        for program in uses {
            if self.check_usage(program.wire_id, Role::Effect, program.knobs.len()) {
                let b = self.effect_bleed(program.wire_id).unwrap_or(0.0);
                bleed = Some(bleed.map_or(b, |prev| prev.max(b)));
            }
        }
        bleed
    }

    /// The usable effects among `uses` composed in stack order over `content`
    /// (each one's output is the next one's `content`); `None` when none can
    /// draw.
    pub fn compose_effects(
        &self,
        uses: &[&ProgramUse],
        inputs: &BuiltinInputs,
        content: Shader,
    ) -> Option<Shader> {
        let mut out: Option<Shader> = None;
        for program in uses {
            let input = out.clone().unwrap_or_else(|| content.clone());
            if let Some(shader) = self.effect_shader(program.wire_id, &program.knobs, inputs, input)
            {
                out = Some(shader);
            }
        }
        out
    }

    /// The state a stateful fill last produced, without stepping it: for a
    /// canvas that may not allocate or advance state (a raster scratch, a
    /// picture recording). `None` when there is none, or it no longer matches
    /// the program or the layer size.
    pub fn current_state(&self, node_id: u32, wire_id: u32, size: [f32; 2]) -> Option<Image> {
        let program = self.programs.get(&wire_id)?;
        self.states
            .get(&(node_id, wire_id))
            .filter(|s| s.state_key == program.state_key && s.layer_size == size)
            .map(|s| s.current.clone())
    }

    /// A CPU copy of the state `step_state` last returned for this node, for a
    /// presentation drawn on a raster canvas. Read back from the GPU at most
    /// once per step, however many tiles or presentations sample it.
    pub(crate) fn raster_state(
        &mut self,
        node_id: u32,
        wire_id: u32,
        context: Option<&mut skia_safe::gpu::DirectContext>,
    ) -> Option<Image> {
        let state = self.states.get_mut(&(node_id, wire_id))?;
        if state.raster_copy.is_none() {
            self.state_readbacks += 1;
            state.raster_copy = Some(state.current.make_raster_image(context, None));
        }
        state.raster_copy.clone().flatten()
    }

    /// Release every state of `node_id` (the node left the scene).
    pub fn drop_node_state(&mut self, node_id: u32) {
        self.states.retain(|&(node, _), _| node != node_id);
    }

    /// Keep only `node_id`'s states for programs it still paints with.
    pub fn retain_node_states(&mut self, node_id: u32, programs: &[u32]) {
        self.states
            .retain(|&(node, wire), _| node != node_id || programs.contains(&wire));
    }

    /// Release every state (a new id space).
    pub fn clear_states(&mut self) {
        self.states.clear();
    }

    /// Release the states last stepped before logical frame `before`, oldest
    /// first, until at least `need` bytes are freed. A released state starts
    /// again (`firstFrame`) when its node is next drawn. Returns the bytes
    /// freed and how many states were released.
    #[cfg(not(feature = "blood"))]
    pub fn evict_states(&mut self, before: u64, need: usize) -> (usize, u32) {
        let mut cold: Vec<((u32, u32), u64, usize)> = self
            .states
            .iter()
            .filter(|(_, s)| s.last_frame < before)
            .map(|(&key, s)| (key, s.last_frame, s.bytes()))
            .collect();
        cold.sort_by_key(|&(key, last_frame, _)| (last_frame, key));
        let (mut freed, mut dropped) = (0, 0);
        for (key, _, bytes) in cold {
            if freed >= need {
                break;
            }
            self.states.remove(&key);
            freed += bytes;
            dropped += 1;
        }
        (freed, dropped)
    }

    #[cfg(feature = "blood")]
    pub fn evict_states(&mut self, before: u64, need: usize) -> (usize, u32) {
        use super::blood_runtime::{state_victims, StateVictim};
        let mut cold: Vec<_> = self
            .states
            .iter()
            .filter(|(_, s)| s.last_frame < before)
            .map(|(&key, s)| StateVictim::new(key, s.last_frame, s.bytes()))
            .collect();
        let mut freed = 0;
        let victims = state_victims(&mut cold, need);
        for victim in victims {
            self.states.remove(&victim.key());
            freed += victim.bytes;
        }
        (freed, victims.len() as u32)
    }

    /// The bytes every held state's buffers take together.
    pub fn state_bytes(&self) -> usize {
        self.states.values().map(NodeState::bytes).sum()
    }

    #[cfg(test)]
    pub(super) fn set_state_byte_cap(&mut self, cap: usize) {
        self.state_byte_cap = Some(cap);
    }

    /// Whether a node painting with `wire_id` changes on every frame by
    /// itself: the program reads the clock or steps a state pass. Decided once,
    /// at registration.
    pub fn animates(&self, wire_id: u32) -> bool {
        self.programs
            .get(&wire_id)
            .is_some_and(|p| p.reads_time || p.pass.is_some())
    }

    /// Whether the program (main source or pass) reads a pointer built-in, so
    /// a node painting with it changes when the pointer does.
    pub fn reads_pointer(&self, wire_id: u32) -> bool {
        self.programs.get(&wire_id).is_some_and(|p| p.reads_pointer)
    }

    /// Whether a node painting with `wire_id` changes without an edit: it
    /// [animates](Self::animates) or [reads the pointer](Self::reads_pointer).
    pub fn is_live(&self, wire_id: u32) -> bool {
        self.animates(wire_id) || self.reads_pointer(wire_id)
    }

    /// The declared bleed of the EFFECT registered under `wire_id`, or `None`
    /// when no effect is registered there (unregistered, refused, or a fill).
    pub fn effect_bleed(&self, wire_id: u32) -> Option<f32> {
        self.programs
            .get(&wire_id)
            .filter(|p| p.role == Role::Effect)
            .map(|p| p.bleed)
    }

    /// What went wrong, oldest first; at most [`MAX_DIAGNOSTICS`], the newest win.
    pub fn diagnostics(&self) -> &[ProgramDiagnostic] {
        &self.diagnostics
    }

    /// How many sources have been compiled (cache misses) over the store's life.
    pub fn compile_count(&self) -> u64 {
        self.compiles
    }

    /// How many state passes have run over the store's life (one per stateful
    /// node per frame, however many tiles draw it).
    pub fn state_step_count(&self) -> u64 {
        self.state_steps
    }

    /// How many state images have been read back for raster presentations.
    pub fn state_readback_count(&self) -> u64 {
        self.state_readbacks
    }

    /// How many (node, program) states are held.
    pub fn state_count(&self) -> usize {
        self.states.len()
    }

    fn usable(&self, wire_id: u32, role: Role, knobs: &[f32]) -> Option<&Registered> {
        self.programs
            .get(&wire_id)
            .filter(|p| p.role == role && knobs.len() == p.knob_len)
            .map(|p| &**p)
    }

    fn prepare(&mut self, def: &ProgramDef) -> Result<Registered, String> {
        validate_limits(def)?;
        let main_skeleton = match (def.role, &def.pass) {
            (Role::Effect, _) => Skeleton::Effect,
            (Role::Fill, Some(_)) => Skeleton::StatefulFill,
            (Role::Fill, None) => Skeleton::Fill,
        };
        let main = self
            .compile(main_skeleton, &def.source)
            .map_err(|e| format!("compile error: {e}"))?;
        let pass = match &def.pass {
            Some(pass) => Some((
                self.compile(Skeleton::Pass, &pass.source)
                    .map_err(|e| format!("state pass compile error: {e}"))?,
                pass.resolution_scale,
            )),
            None => None,
        };

        let mut effects: Vec<(&str, Skeleton, &RuntimeEffect)> =
            vec![("", main_skeleton, &main.effect)];
        if let Some((pass, _)) = &pass {
            effects.push(("state pass: ", Skeleton::Pass, &pass.effect));
        }
        for (name, count) in &def.inputs {
            let mut found = false;
            for (_, _, effect) in &effects {
                if let Some(uniform) = effect.uniforms().iter().find(|u| u.name() == name) {
                    found = true;
                    let floats = uniform.size_in_bytes() / 4;
                    if floats != *count as usize {
                        return Err(format!(
                            "knob \"{name}\" has {count} floats but its uniform takes {floats}"
                        ));
                    }
                }
            }
            if !found {
                return Err(format!("knob \"{name}\" has no matching uniform"));
            }
        }
        for (label, skeleton, effect) in &effects {
            let children: Vec<ChildPtr> = (0..skeleton
                .extra_names()
                .iter()
                .filter(|n| is_child(n))
                .count())
                .map(|_| ChildPtr::Shader(shaders::empty()))
                .collect();
            let zeros = Data::new_copy(&vec![0u8; effect.uniform_size()]);
            if effect.make_shader(zeros, &children, None).is_none() {
                return Err(format!(
                    "{label}shader build failed (a program may not declare its own children)"
                ));
            }
        }

        #[cfg(not(feature = "blood"))]
        let (reads_time, reads_pointer) = {
            let reads = |test: fn(&str) -> bool| {
                test(&def.source) || def.pass.as_ref().is_some_and(|p| test(&p.source))
            };
            (reads(reads_time_builtin), reads(reads_pointer_builtin))
        };
        #[cfg(feature = "blood")]
        let (reads_time, reads_pointer) = {
            use super::blood_runtime::read_builtins;
            let flags = read_builtins(&def.source)
                | def
                    .pass
                    .as_ref()
                    .map_or(0, |pass| read_builtins(&pass.source));
            (flags & 1 != 0, flags & 2 != 0)
        };
        let mut hasher = DefaultHasher::new();
        main.full.hash(&mut hasher);
        if let Some((pass, _)) = &pass {
            pass.full.hash(&mut hasher);
        }
        Ok(Registered {
            role: def.role,
            main,
            pass,
            knob_len: def.inputs.iter().map(|(_, c)| *c as usize).sum(),
            inputs: def.inputs.clone(),
            reads_time,
            reads_pointer,
            bleed: if def.role == Role::Effect {
                def.bleed
            } else {
                0.0
            },
            state_key: hasher.finish(),
        })
    }

    fn compile(&mut self, skeleton: Skeleton, source: &str) -> Result<Compiled, String> {
        let full = skeleton.wrap(source);
        if let Some(effect) = self.cache.get(&full) {
            return Ok(Compiled {
                effect: effect.clone(),
                full,
            });
        }
        let effect = RuntimeEffect::make_for_shader(&full, None)?;
        self.compiles += 1;
        self.cache.insert(full.clone(), effect.clone());
        Ok(Compiled { effect, full })
    }

    /// Drop compiled effects no registered definition uses.
    fn prune_cache(&mut self) {
        let used: HashSet<&str> = self
            .programs
            .values()
            .flat_map(|p| std::iter::once(&p.main).chain(p.pass.as_ref().map(|(c, _)| c)))
            .map(|c| c.full.as_str())
            .collect();
        self.cache.retain(|full, _| used.contains(full.as_str()));
    }

    fn drop_states_of(&mut self, wire_id: u32) {
        self.states.retain(|&(_, wire), _| wire != wire_id);
    }

    fn clear_diagnostics_of(&mut self, wire_id: u32) {
        self.diagnostics.retain(|d| d.wire_id != wire_id);
    }

    fn record(&mut self, wire_id: u32, message: String) {
        let diagnostic = ProgramDiagnostic { wire_id, message };
        // A failure that repeats every frame is reported once while it stands.
        if self.diagnostics.contains(&diagnostic) {
            return;
        }
        if self.diagnostics.len() >= MAX_DIAGNOSTICS {
            self.diagnostics.remove(0);
        }
        self.diagnostics.push(diagnostic);
    }
}

/// `text` as a JSON string literal (the crate carries no JSON writer outside tests).
fn json_string(text: &str) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// What a state of buffer `dims` holds: two RGBA buffers.
fn state_bytes(dims: (i32, i32)) -> usize {
    2 * 4 * dims.0.max(0) as usize * dims.1.max(0) as usize
}

/// A state buffer's pixel dims for a layer of `size` at `scale` buffer pixels
/// per layer unit.
#[cfg(not(feature = "blood"))]
fn state_dims(size: [f32; 2], scale: f32) -> (i32, i32) {
    let side = |v: f32| {
        let px = (v * scale).round();
        if px.is_finite() {
            (px as i32).clamp(1, MAX_STATE_SIDE)
        } else {
            1
        }
    };
    (side(size[0]), side(size[1]))
}

#[cfg(feature = "blood")]
fn state_dims(size: [f32; 2], scale: f32) -> (i32, i32) {
    super::blood_runtime::state_size(size[0], size[1], scale, MAX_STATE_SIDE)
}

fn is_child(name: &str) -> bool {
    matches!(name, "content" | "state" | "prev")
}

/// A knob named like anything the engine declares in some skeleton (the
/// built-in uniforms and children of the shared contract).
fn reserved_knob(def: &ProgramDef) -> Option<String> {
    def.inputs.iter().find_map(|(name, _)| {
        let reserved = BUILTIN_NAMES.contains(&name.as_str())
            || [Skeleton::StatefulFill, Skeleton::Effect, Skeleton::Pass]
                .iter()
                .any(|s| s.extra_names().contains(&name.as_str()));
        reserved.then(|| format!("knob \"{name}\" shadows an engine built-in"))
    })
}

fn validate_limits(def: &ProgramDef) -> Result<(), String> {
    if def.source.len() > MAX_SOURCE_BYTES {
        return Err(format!(
            "source is {} bytes (max {MAX_SOURCE_BYTES})",
            def.source.len()
        ));
    }
    if def.inputs.len() > MAX_INPUTS {
        return Err(format!("{} knobs (max {MAX_INPUTS})", def.inputs.len()));
    }
    if !(def.bleed.is_finite() && (0.0..=MAX_BLEED).contains(&def.bleed)) {
        return Err(format!("bleed {} is outside 0..={MAX_BLEED}", def.bleed));
    }
    if let Some(pass) = &def.pass {
        if def.role != Role::Fill {
            return Err("only a fill may carry a state pass".into());
        }
        if pass.source.len() > MAX_SOURCE_BYTES {
            return Err(format!(
                "state pass source is {} bytes (max {MAX_SOURCE_BYTES})",
                pass.source.len()
            ));
        }
        let scale = pass.resolution_scale;
        if !(scale.is_finite() && scale > 0.0 && scale <= 1.0) {
            return Err(format!(
                "state pass resolution scale {scale} is outside (0, 1]"
            ));
        }
    }
    let mut seen = HashSet::new();
    for (name, count) in &def.inputs {
        if !(1..=4).contains(count) {
            return Err(format!("knob \"{name}\" has {count} floats (1..=4)"));
        }
        if !seen.insert(name.as_str()) {
            return Err(format!("knob \"{name}\" is declared twice"));
        }
    }
    Ok(())
}

#[cfg(feature = "blood")]
use super::blood_runtime::shader_uniforms;

#[cfg(not(feature = "blood"))]
fn shader_uniforms(
    effect: &RuntimeEffect,
    builtins: &BuiltinInputs,
    buffer: Option<(i32, i32)>,
    first_frame: Option<bool>,
    inputs: &[(String, u8)],
    knobs: &[f32],
) -> Data {
    let mut values = builtin_values(builtins);
    if let Some((w, h)) = buffer {
        values.push(("bufSize", vec![w as f32, h as f32]));
    }
    if let Some(first) = first_frame {
        values.push(("firstFrame", vec![if first { 1.0 } else { 0.0 }]));
    }
    pack_uniforms(effect, &values, inputs, knobs)
}

#[cfg(not(feature = "blood"))]
fn builtin_values(inputs: &BuiltinInputs) -> Vec<(&'static str, Vec<f32>)> {
    let inside = inputs
        .pointer
        .is_some_and(|[x, y]| x >= 0.0 && y >= 0.0 && x <= inputs.size[0] && y <= inputs.size[1]);
    vec![
        ("time", vec![inputs.time_s]),
        ("size", inputs.size.to_vec()),
        ("pointer", inputs.pointer.unwrap_or(NO_POINTER).to_vec()),
        (
            "prevPointer",
            inputs.prev_pointer.unwrap_or(NO_POINTER).to_vec(),
        ),
        ("pointerInside", vec![if inside { 1.0 } else { 0.0 }]),
        (
            "pointerPressed",
            vec![if inputs.pressed { 1.0 } else { 0.0 }],
        ),
        ("pixelScale", vec![inputs.pixel_scale]),
    ]
}

/// Pack the effect's uniform block: engine values by name, then the knob
/// floats mapped onto `inputs` in order. A name the effect does not declare is
/// skipped; anything left unwritten is zero. Sizes were checked at
/// registration, so a value never spills past its uniform.
#[cfg(not(feature = "blood"))]
fn pack_uniforms(
    effect: &RuntimeEffect,
    engine: &[(&str, Vec<f32>)],
    inputs: &[(String, u8)],
    knobs: &[f32],
) -> Data {
    let mut bytes = vec![0u8; effect.uniform_size()];
    let mut write = |name: &str, values: &[f32]| {
        if let Some(uniform) = effect.uniforms().iter().find(|u| u.name() == name) {
            let floats = uniform.size_in_bytes() / 4;
            for (i, f) in values.iter().take(floats).enumerate() {
                let at = uniform.offset() + i * 4;
                bytes[at..at + 4].copy_from_slice(&f.to_le_bytes());
            }
        }
    };
    for (name, values) in engine {
        write(name, values);
    }
    let mut at = 0;
    for (name, count) in inputs {
        let end = (at + *count as usize).min(knobs.len());
        write(name, &knobs[at.min(end)..end]);
        at = end;
    }
    Data::new_copy(&bytes)
}
