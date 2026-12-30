//! Agent-written SkSL programs painted as node fills and effects.
//!
//! A program DEFINITION arrives once per document id (the wire id) and is
//! compiled once per distinct source; a node USES it with a flat list of knob
//! floats that become uniforms, so moving a knob never recompiles. A fill may
//! carry one state pass: a ping-pong buffer per node that the pass advances
//! once per frame and the fill samples as `state`.
//!
//! The engine declares the built-in uniforms and children (the shared
//! contract); authors never declare them. Everything a program does wrong (a compile error, a shader
//! that cannot be built, a knob of the wrong size) is a [`ProgramDiagnostic`]
//! and draws nothing; the canvas never stops.

mod codec;
mod frozen;
mod pointer;
mod provider;
mod store;
pub(crate) mod users;

pub use codec::{decode_program_definition, program_definition_wire_id};
pub use frozen::ExportPrograms;
pub use pointer::{
    ProgramPointer, ProgramPointerFrame, PROGRAM_POINTER_PRESENT, PROGRAM_POINTER_PRESSED,
};
pub use provider::{
    EffectBakeKey, EffectContent, EffectOccurrence, LivePrograms, NoPrograms, OccurrenceBakes,
    ProgramEffectUse, ProgramFillUse, ProgramFrame, ProgramProvider, MAX_OCCURRENCE_BAKE_BYTES,
};
pub use store::ProgramStore;
pub use users::ProgramUsers;

/// `register_program` statuses, shared by the wasm export and the native reply.
/// The payload was decoded and the definition registered.
pub const REGISTER_PROGRAM_OK: i32 = 0;
/// The payload is not a definition (truncated, trailing bytes, unknown role
/// or flags, invalid UTF-8). Nothing changed.
pub const REGISTER_PROGRAM_MALFORMED: i32 = 1;
/// The definition decoded but the store refused it (see its diagnostics).
pub const REGISTER_PROGRAM_REFUSED: i32 = 2;

/// Longest UTF-8 source (main or pass) a definition may carry.
pub const MAX_SOURCE_BYTES: usize = 16_384;
/// Most knobs a definition may declare.
pub const MAX_INPUTS: usize = 16;
/// Furthest an effect may paint outside its box, in layer units.
pub const MAX_BLEED: f32 = 512.0;
/// Longest side of a state buffer, in pixels.
pub const MAX_STATE_SIDE: i32 = 2048;
/// Most bytes every node's state buffers may hold together (four
/// full-size states). A state that would push past it is not allocated, and
/// reported.
pub const MAX_STATE_BYTES: usize = 128 << 20;
/// Most pixels one program-effect content bake may hold (64 MiB RGBA). A bake
/// that would need more is made at a lower density, and reported.
pub const MAX_EFFECT_BAKE_PIXELS: u64 = 16_777_216;
/// The longest texture side assumed when the surface's device cannot say (a
/// raster or recording canvas).
pub const FALLBACK_MAX_TEXTURE_SIDE: i32 = 4096;
/// Most on-demand effect bakes (component-instance occurrences and other
/// occurrences the frame pre-pass does not bake) one `render()` may make.
pub const MAX_ON_DEMAND_EFFECT_BAKES: u32 = 16;
/// Most bytes those on-demand bakes may allocate in one `render()`.
pub const MAX_ON_DEMAND_EFFECT_BAKE_BYTES: usize = 64 << 20;
/// How many diagnostics the store keeps (the newest win).
pub const MAX_DIAGNOSTICS: usize = 64;
/// The most bytes one [`ProgramStore::take_diagnostics_json`] read returns.
pub const MAX_DIAGNOSTICS_JSON_BYTES: usize = 64 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Fill,
    Effect,
}

/// A fill's state pass: it reads its own previous output (`prev`) each frame.
#[derive(Clone, Debug, PartialEq)]
pub struct PassDef {
    pub source: String,
    /// Buffer pixels per layer unit, in (0, 1].
    pub resolution_scale: f32,
}

/// One registered program, as decoded from the registration channel.
#[derive(Clone, Debug, PartialEq)]
pub struct ProgramDef {
    pub role: Role,
    pub source: String,
    /// The knobs in wire order: uniform name and how many floats it takes.
    pub inputs: Vec<(String, u8)>,
    /// Fill only.
    pub pass: Option<PassDef>,
    /// Effect only: layer units the output may reach outside the box.
    pub bleed: f32,
}

/// What the engine hands every program, in the node's local space.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BuiltinInputs {
    pub time_s: f32,
    pub size: [f32; 2],
    pub pointer: Option<[f32; 2]>,
    pub prev_pointer: Option<[f32; 2]>,
    pub pressed: bool,
    pub pixel_scale: f32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProgramDiagnostic {
    pub wire_id: u32,
    pub message: String,
}

/// Uniform names the engine declares in every program.
pub(crate) const BUILTIN_NAMES: [&str; 7] = [
    "time",
    "size",
    "pointer",
    "prevPointer",
    "pointerInside",
    "pointerPressed",
    "pixelScale",
];

/// The built-in that changes on every frame by itself.
const TIME_NAMES: [&str; 1] = ["time"];

/// Built-ins that change when the pointer does.
const POINTER_NAMES: [&str; 4] = ["pointer", "prevPointer", "pointerInside", "pointerPressed"];

// Each skeleton is ONE line with no trailing newline, so the author's first
// line shares its line and compile errors report the author's own line numbers.
const BUILTINS: &str = "uniform float time; uniform float2 size; uniform float2 pointer; uniform float2 prevPointer; uniform float pointerInside; uniform float pointerPressed; uniform float pixelScale; ";
const EFFECT_CHILD: &str = "uniform shader content; ";
const STATE_CHILD: &str = "uniform shader state; uniform float2 bufSize; ";
const PASS_CHILD: &str = "uniform shader prev; uniform float2 bufSize; uniform float firstFrame; ";

/// What a compiled source is: which declarations the engine prepends.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Skeleton {
    Fill,
    StatefulFill,
    Effect,
    Pass,
}

impl Skeleton {
    /// Engine-owned names besides [`BUILTIN_NAMES`] this skeleton declares.
    pub(crate) fn extra_names(self) -> &'static [&'static str] {
        match self {
            Skeleton::Fill => &[],
            Skeleton::StatefulFill => &["state", "bufSize"],
            Skeleton::Effect => &["content"],
            Skeleton::Pass => &["prev", "bufSize", "firstFrame"],
        }
    }

    /// The source the engine compiles: built-ins, its children, then the author's.
    pub(crate) fn wrap(self, source: &str) -> String {
        let extra = match self {
            Skeleton::Fill => "",
            Skeleton::StatefulFill => STATE_CHILD,
            Skeleton::Effect => EFFECT_CHILD,
            Skeleton::Pass => PASS_CHILD,
        };
        format!("{BUILTINS}{extra}{source}")
    }
}

/// Whether `source` reads the clock, which changes on every frame.
pub(crate) fn reads_time_builtin(source: &str) -> bool {
    TIME_NAMES.iter().any(|name| reads_identifier(source, name))
}

/// Whether `source` reads the pointer, which changes when the pointer does.
pub(crate) fn reads_pointer_builtin(source: &str) -> bool {
    POINTER_NAMES
        .iter()
        .any(|name| reads_identifier(source, name))
}

/// The inputs that hold `source` still at zero, whatever the program and the
/// input are called: for each read of the clock, the places in a usage's knobs
/// of the inputs it is multiplied by (`time * speed`, `speed * 0.1 * time`).
/// `None` when a read has none, or a name might not mean the input.
pub(crate) fn clock_rates(source: &str, inputs: &[(String, u8)]) -> Option<Vec<Vec<usize>>> {
    // Where such a comment ends depends on who reads it.
    if source.contains("**/") {
        return None;
    }
    let tokens = tokens(source);
    let token = |i: usize| tokens.get(i).copied().unwrap_or("");
    let before = |i: usize| i.checked_sub(1).map_or("", token);
    let is_name = |t: &str| t.starts_with(|c: char| c.is_alphabetic() || c == '_');
    let is_number = |t: &str| t.starts_with(|c: char| c.is_ascii_digit());
    let is_declared = |i: usize| is_name(before(i)) && before(i) != "return";
    // The input's place, if its uniform is the only thing its name means.
    let knob = |name: &str| {
        let mut uses = (0..tokens.len()).filter(|&i| tokens[i] == name);
        let declared = uses.clone().filter(|&i| is_declared(i)).count();
        // `float a, speed;` declares it too, and looks like an argument.
        let hidden = |i| before(i) == "," && matches!(token(i + 1), "," | ";");
        if declared != 1 || uses.any(|i| token(i + 1) == "=" || hidden(i)) {
            return None;
        }
        let at = inputs.iter().position(|(input, _)| input == name)?;
        (inputs[at].1 == 1).then(|| inputs[..at].iter().map(|(_, c)| *c as usize).sum::<usize>())
    };
    // One past the factor at `i`: a name or a number, not a call or an element.
    let factor_end = |i: usize| {
        let mut end = i + 1;
        if is_number(token(i)) && token(end) == "." {
            end += 1 + usize::from(is_number(token(end + 1)));
        } else if token(i) == "." && is_number(token(end)) {
            end += 1;
        } else if !is_number(token(i)) && !is_name(token(i)) {
            return None;
        }
        (!matches!(token(end), "(" | "[" | ".")).then_some(end)
    };
    let mut reads = Vec::new();
    for time in (0..tokens.len()).filter(|&i| TIME_NAMES.contains(&tokens[i])) {
        // `a / time * b` divides by the clock first.
        if matches!(before(time), "/" | "%" | ".") || is_declared(time) {
            return None;
        }
        let mut rates = Vec::new();
        let mut at = time + 1;
        while let ("*", Some(end)) | ("/", Some(end)) = (token(at), factor_end(at + 1)) {
            if token(at) == "*" {
                rates.extend(knob(token(at + 1)));
            } else if is_name(token(at + 1)) {
                break;
            }
            at = end;
        }
        // Back over `speed *` and `speed * 0.1 *`.
        let mut at = time;
        while at >= 2 && token(at - 1) == "*" {
            let factor = at - 2;
            if is_name(token(factor)) && !matches!(before(factor), "/" | "%" | ".") {
                rates.extend(knob(token(factor)));
            }
            at = factor;
            while at > 0 && (token(at - 1) == "." || token(at) == "." && is_number(token(at - 1))) {
                at -= 1;
            }
        }
        if rates.is_empty() {
            return None;
        }
        reads.push(rates);
    }
    (!reads.is_empty()).then_some(reads)
}

/// Names and numbers whole, every other character on its own; no comments.
fn tokens(source: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut rest = source.trim_start();
    while let Some(first) = rest.chars().next() {
        let comment = if rest.starts_with("//") {
            Some(rest.find('\n').unwrap_or(rest.len()))
        } else {
            rest.strip_prefix("/*")
                .map(|body| body.find("*/").map_or(rest.len(), |end| end + 4))
        };
        let is_word = |c: char| c.is_alphanumeric() || c == '_';
        let end = comment.unwrap_or_else(|| {
            if is_word(first) {
                rest.find(|c| !is_word(c)).unwrap_or(rest.len())
            } else {
                first.len_utf8()
            }
        });
        if comment.is_none() {
            out.push(&rest[..end]);
        }
        rest = rest[end..].trim_start();
    }
    out
}

fn reads_identifier(source: &str, ident: &str) -> bool {
    let boundary = |c: Option<char>| c.is_none_or(|c| !(c.is_alphanumeric() || c == '_'));
    source.match_indices(ident).any(|(i, _)| {
        boundary(source[..i].chars().next_back())
            && boundary(source[i + ident.len()..].chars().next())
    })
}

#[cfg(test)]
mod tests;
