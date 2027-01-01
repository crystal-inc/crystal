// Hand-rolled 2D affine transform + axis-aligned world bounds for the flat
// scene mirror. DELIBERATELY Skia-free (D10) so `scene/` carries no rendering
// deps; the tiles layer converts to its own `Bounds` at the call site.
// `Affine` / `local_affine` are pinned against `render/transform.rs::local_matrix`
// by `tests/transform_equivalence.rs`: move them byte-for-byte.

use super::super::modifiers::EffectiveLocal;

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_affine_concat(left: *const Affine, right: *const Affine, out: *mut Affine);
    fn crystal_scene_local_affine(effective: *const EffectiveLocal, out: *mut Affine);
    fn crystal_scene_instance_source_pose(effective: *const EffectiveLocal, out: *mut Affine);
    fn crystal_scene_affine_point(affine: *const Affine, x: f32, y: f32, out: *mut f32, len: usize);
    fn crystal_scene_affine_vector(
        affine: *const Affine,
        x: f32,
        y: f32,
        out: *mut f32,
        len: usize,
    );
    fn crystal_scene_affine_rect(
        affine: *const Affine,
        x0: f32,
        y0: f32,
        x1: f32,
        y1: f32,
        out: *mut Aabb,
    );
}

#[cfg(feature = "blood")]
#[no_mangle]
unsafe extern "C" fn crystal_scene_platform_sin_cos(radians: f32, sin: *mut f32, cos: *mut f32) {
    let (s, c) = radians.sin_cos();
    // SAFETY: the Blood service passes two disjoint scalar output slots.
    unsafe {
        sin.write(s);
        cos.write(c);
    }
}

/// Axis-aligned world bounds of a transformed shape (`world_aabb`). Plain
/// floats: `scene/` stays Skia-free (the tiles layer converts to its own
/// `Bounds` at the call site).
#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "blood", repr(C))]
pub struct Aabb {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Aabb {
    /// Inflate uniformly on every side by `d` (the painted-reach inflation
    /// (`render/effects.rs::painted_outset`) applied by the tile indexer in
    /// `wasm_api::update_subtree_tiles`; the paint cull applies the same
    /// outset via Skia's `Rect::with_outset`).
    pub fn outset(self, d: f32) -> Aabb {
        Aabb {
            x: self.x - d,
            y: self.y - d,
            w: self.w + 2.0 * d,
            h: self.h + 2.0 * d,
        }
    }
}

/// Hand-rolled 2D affine matrix: DELIBERATELY not skia_safe's `Matrix` so the
/// scene mirror stays free of rendering deps (D10 choice, documented in the
/// phase-4 plan). Layout matches the Canvas2D `setTransform(a, b, c, d, tx, ty)`
/// convention:
///   x' = a·x + c·y + tx
///   y' = b·x + d·y + ty
/// `concat(m, n)` is the matrix product m×n: `n` applies FIRST (same order as
/// Skia's `Matrix::concat`), so `paint.rs`'s Skia composition and this one
/// produce the SAME world matrices (pinned by tests below + the paint pixel
/// tests).
///
/// f32 throughout: deep ancestor chains accumulate f32 rounding drift, but the
/// Skia paint path composes the SAME f32 local matrices in the same order, so
/// both sides drift identically; parity holds without reaching for f64.
#[derive(Clone, Copy, Debug)]
#[cfg_attr(feature = "blood", repr(C))]
pub struct Affine {
    a: f32,
    b: f32,
    c: f32,
    d: f32,
    tx: f32,
    ty: f32,
}

impl Affine {
    pub const IDENTITY: Affine = Affine {
        a: 1.0,
        b: 0.0,
        c: 0.0,
        d: 1.0,
        tx: 0.0,
        ty: 0.0,
    };

    #[cfg(not(feature = "blood"))]
    pub(crate) fn translate(tx: f32, ty: f32) -> Affine {
        Affine {
            tx,
            ty,
            ..Affine::IDENTITY
        }
    }

    #[cfg(not(feature = "blood"))]
    fn rotate_deg(deg: f32) -> Affine {
        let (sin, cos) = deg.to_radians().sin_cos();
        // y-down screen space: positive degrees rotate clockwise visually,
        // matching Skia's `Matrix::rotate_deg`.
        Affine {
            a: cos,
            b: sin,
            c: -sin,
            d: cos,
            tx: 0.0,
            ty: 0.0,
        }
    }

    /// `K(skew°)`: the shear that tilts the Y axis off perpendicular (the twin
    /// of `render/transform.rs::skew_matrix`). X stays `(1, 0)`, Y becomes
    /// `(sin s, cos s)`, so composing it under `rotate_deg(θ)` puts the axes on
    /// the model's convention (`Shape::skew`): `(cos θ, sin θ)` and
    /// `(cos(θ + 90° − s), sin(θ + 90° − s))`, both UNIT vectors with
    /// `90° − s` between them.
    ///
    /// A separate factor rather than a fused rotate-skew so `skew == 0` is
    /// EXACTLY the identity (`sin 0`/`cos 0` are exactly `0`/`1`) and the
    /// unskewed composition below reproduces its pre-skew result bit-for-bit.
    #[cfg(not(feature = "blood"))]
    fn skew_deg(deg: f32) -> Affine {
        let (sin, cos) = deg.to_radians().sin_cos();
        Affine {
            a: 1.0,
            b: 0.0,
            c: sin,
            d: cos,
            tx: 0.0,
            ty: 0.0,
        }
    }

    #[cfg(not(feature = "blood"))]
    fn scale(sx: f32, sy: f32) -> Affine {
        Affine {
            a: sx,
            d: sy,
            ..Affine::IDENTITY
        }
    }

    /// `self × rhs`: `rhs` applies FIRST (Skia concat order).
    #[cfg(feature = "blood")]
    pub fn concat(&self, rhs: &Affine) -> Affine {
        let mut out = Self::IDENTITY;
        // SAFETY: the readonly input and initialized output are disjoint.
        crate::blood::checked(|| unsafe { crystal_scene_affine_concat(self, rhs, &mut out) });
        out
    }

    #[cfg(not(feature = "blood"))]
    pub fn concat(&self, rhs: &Affine) -> Affine {
        Affine {
            a: self.a * rhs.a + self.c * rhs.b,
            b: self.b * rhs.a + self.d * rhs.b,
            c: self.a * rhs.c + self.c * rhs.d,
            d: self.b * rhs.c + self.d * rhs.d,
            tx: self.a * rhs.tx + self.c * rhs.ty + self.tx,
            ty: self.b * rhs.tx + self.d * rhs.ty + self.ty,
        }
    }

    /// Canvas2D-order coefficients for rendering adapters without a scene→Skia dependency.
    pub(crate) fn coefficients(&self) -> [f32; 6] {
        [self.a, self.b, self.c, self.d, self.tx, self.ty]
    }

    /// Map one LOCAL point through this affine. `pub(crate)` so a twin test can
    /// compare another projection's corners against the body's own matrix
    /// rather than against a second copy of the formula.
    #[cfg(feature = "blood")]
    pub(crate) fn map_point(&self, x: f32, y: f32) -> (f32, f32) {
        let mut out = [0.0; 2];
        // SAFETY: the readonly input and initialized output are disjoint.
        crate::blood::checked(|| unsafe {
            crystal_scene_affine_point(self, x, y, out.as_mut_ptr(), out.len())
        });
        (out[0], out[1])
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn map_point(&self, x: f32, y: f32) -> (f32, f32) {
        (
            self.a * x + self.c * y + self.tx,
            self.b * x + self.d * y + self.ty,
        )
    }

    /// Map a displacement without translation (resource pixel density depends
    /// on these axes, never on distance from the world origin).
    #[cfg(feature = "blood")]
    pub(crate) fn map_vector(&self, x: f32, y: f32) -> (f32, f32) {
        let mut out = [0.0; 2];
        // SAFETY: the readonly input and initialized output are disjoint.
        crate::blood::checked(|| unsafe {
            crystal_scene_affine_vector(self, x, y, out.as_mut_ptr(), out.len())
        });
        (out[0], out[1])
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn map_vector(&self, x: f32, y: f32) -> (f32, f32) {
        (self.a * x + self.c * y, self.b * x + self.d * y)
    }

    /// AABB of the local rect `(0, 0, w, h)`'s 4 mapped corners.
    pub fn map_rect_aabb(&self, w: f32, h: f32) -> Aabb {
        self.map_rect_aabb_ltrb(0.0, 0.0, w, h)
    }

    /// AABB of an arbitrary LOCAL rect `(x0, y0)..(x1, y1)` mapped through this
    /// affine; the per-side-reach twin of [`Self::map_rect_aabb`] (P3): a drop
    /// shadow's offset is LOCAL (it rotates with the node), so the tile indexer
    /// inflates the LOCAL rect per side and maps the inflated corners, instead
    /// of outsetting the already-mapped AABB (wrong under rotation).
    #[cfg(feature = "blood")]
    pub fn map_rect_aabb_ltrb(&self, x0: f32, y0: f32, x1: f32, y1: f32) -> Aabb {
        let mut out = Aabb {
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
        };
        // SAFETY: the readonly input and initialized output are disjoint.
        crate::blood::checked(|| unsafe {
            crystal_scene_affine_rect(self, x0, y0, x1, y1, &mut out)
        });
        out
    }

    #[cfg(not(feature = "blood"))]
    pub fn map_rect_aabb_ltrb(&self, x0: f32, y0: f32, x1: f32, y1: f32) -> Aabb {
        let corners = [
            self.map_point(x0, y0),
            self.map_point(x1, y0),
            self.map_point(x0, y1),
            self.map_point(x1, y1),
        ];
        let (mut min_x, mut min_y) = corners[0];
        let (mut max_x, mut max_y) = corners[0];
        for &(x, y) in &corners[1..] {
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
        Aabb {
            x: min_x,
            y: min_y,
            w: max_x - min_x,
            h: max_y - min_y,
        }
    }
}

/// The node-local transform per D10 (parity matrix §1): the SAME formula as
/// `render/transform.rs::local_matrix` (the painting twin; the two MUST stay in
/// lockstep or the dirty-tile footprint desyncs from the pixels). That module's
/// header is where the factorisation is written out; it is deliberately not
/// repeated here, because a formula in two comments is a formula that can be
/// updated in one. What this side adds: it runs over the gesture-effective
/// values (`Modifiers::effective_local`: a box override replaces the WHOLE
/// local box, shear and mirror bit included, and a drag translation is already
/// folded into `eff.x`/`eff.y`, composing BEFORE the local matrix so descendants
/// ride along). Public so a subtree walker (the tile re-indexer in `wasm_api`)
/// can compose ONE local matrix per visited node onto a precomposed parent
/// `Affine` instead of re-walking the ancestor chain per descendant.
#[cfg(feature = "blood")]
pub fn local_affine(eff: &EffectiveLocal) -> Affine {
    let mut out = Affine::IDENTITY;
    // SAFETY: the readonly input and initialized output are disjoint.
    crate::blood::checked(|| unsafe { crystal_scene_local_affine(eff, &mut out) });
    out
}

#[cfg(not(feature = "blood"))]
pub fn local_affine(eff: &EffectiveLocal) -> Affine {
    let flip_x = if eff.flip_horizontal { -1.0 } else { 1.0 };
    Affine::translate(eff.x + eff.w * 0.5, eff.y + eff.h * 0.5)
        .concat(&Affine::rotate_deg(eff.rotation))
        .concat(&Affine::skew_deg(eff.skew))
        .concat(&Affine::scale(flip_x, 1.0))
        .concat(&Affine::translate(-eff.w * 0.5, -eff.h * 0.5))
}

/// Cancel a source variant root's canvas placement before walking its content.
/// Instances own X/Y/rotation; source dimensions, skew and reflection remain content.
/// Left-multiply the root local affine by this base to retain only its centered
/// skew/reflection. Read effective geometry so live root gestures cancel too.
#[cfg(feature = "blood")]
pub(crate) fn instance_source_pose_base(eff: &EffectiveLocal) -> Affine {
    let mut out = Affine::IDENTITY;
    // SAFETY: the readonly input and initialized output are disjoint.
    crate::blood::checked(|| unsafe { crystal_scene_instance_source_pose(eff, &mut out) });
    out
}

#[cfg(not(feature = "blood"))]
pub(crate) fn instance_source_pose_base(eff: &EffectiveLocal) -> Affine {
    if eff.rotation == 0.0 {
        return Affine::translate(-eff.x, -eff.y);
    }
    Affine::translate(eff.w * 0.5, eff.h * 0.5)
        .concat(&Affine::rotate_deg(-eff.rotation))
        .concat(&Affine::translate(
            -(eff.x + eff.w * 0.5),
            -(eff.y + eff.h * 0.5),
        ))
}
