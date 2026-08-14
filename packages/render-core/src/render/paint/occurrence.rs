use std::borrow::Cow;
use std::sync::Arc;

use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ShapeSource;

use super::OverrideContext;

#[derive(Clone, Default)]
pub(crate) struct InstanceOverridePath {
    tail: Option<Arc<InstanceOverrideStep>>,
    depth: usize,
}

struct InstanceOverrideStep {
    parent: Option<Arc<InstanceOverrideStep>>,
    instance_id: u32,
    variant_root: u32,
}

pub(crate) struct EffectiveOccurrence<'a> {
    pub shape: Cow<'a, Shape>,
    pub visible: bool,
    pub variant: Option<u32>,
    pub normalized_text_hash: Option<u64>,
    pub component_text: Option<String>,
}

impl InstanceOverridePath {
    pub fn nested(&self, instance_id: u32, variant_root: u32) -> Self {
        Self {
            tail: Some(Arc::new(InstanceOverrideStep {
                parent: self.tail.clone(),
                instance_id,
                variant_root,
            })),
            depth: self.depth.saturating_add(1),
        }
    }

    pub fn depth(&self) -> usize {
        self.depth
    }

    pub fn resolve<'a>(
        &self,
        pool: &'a dyn ShapeSource,
        id: u32,
        source: &'a Shape,
    ) -> EffectiveOccurrence<'a> {
        let Some(tail) = self.tail.as_ref() else {
            return EffectiveOccurrence {
                shape: Cow::Borrowed(source),
                visible: source.visible,
                variant: matches!(source.kind, Kind::Instance)
                    .then_some(source.instance_variant)
                    .flatten(),
                normalized_text_hash: None,
                component_text: None,
            };
        };
        let mut steps = Vec::with_capacity(self.depth);
        let mut current = Some(tail.as_ref());
        while let Some(step) = current {
            steps.push((step.instance_id, step.variant_root));
            current = step.parent.as_deref();
        }
        steps.reverse();
        with_occurrence_context(pool, &steps, 0, None, &mut |overrides| {
            let shape = overrides
                .and_then(|context| context.apply_shape(id, source))
                .map(Cow::Owned)
                .unwrap_or(Cow::Borrowed(source));
            let visible = overrides
                .map(|context| context.resolve_shape_visible(shape.as_ref()))
                .unwrap_or(shape.visible);
            let variant = matches!(shape.kind, Kind::Instance)
                .then(|| {
                    let swapped = overrides.and_then(|context| {
                        source
                            .component_prop_refs
                            .and_then(|refs| refs[2])
                            .and_then(|definition| context.resolve_swap(definition))
                    });
                    swapped.or(shape.instance_variant)
                })
                .flatten();
            let normalized_text_hash =
                overrides.and_then(|context| context.normalized_text_hash(id));
            let component_text = normalized_text_hash
                .is_none()
                .then(|| {
                    overrides.and_then(|context| {
                        shape
                            .component_prop_refs
                            .and_then(|refs| refs[1])
                            .and_then(|definition| context.resolve_text(definition))
                            .map(str::to_owned)
                    })
                })
                .flatten();
            EffectiveOccurrence {
                shape,
                visible,
                variant,
                normalized_text_hash,
                component_text,
            }
        })
    }
}

/// Rebuild the borrowed paint lens only for the duration of one resolution.
/// Recursion is bounded by the caller's `MAX_PAINT_DEPTH`-checked persistent
/// path; the scene walk itself remains iterative and resumable.
fn with_occurrence_context<R>(
    pool: &dyn ShapeSource,
    steps: &[(u32, u32)],
    index: usize,
    parent: Option<&OverrideContext<'_>>,
    callback: &mut impl FnMut(Option<&OverrideContext<'_>>) -> R,
) -> R {
    let Some(&(instance_id, variant_root)) = steps.get(index) else {
        return callback(parent);
    };
    let Some(source) = pool.get(instance_id) else {
        return with_occurrence_context(pool, steps, index + 1, parent, callback);
    };
    if index == 0 {
        let context = OverrideContext::for_instance(source, variant_root);
        return with_occurrence_context(pool, steps, index + 1, context.as_ref(), callback);
    }
    let effective = parent
        .and_then(|context| context.apply_shape(instance_id, source))
        .unwrap_or_else(|| source.clone());
    let context =
        OverrideContext::for_nested_instance(&effective, source, source.id, variant_root, parent);
    with_occurrence_context(pool, steps, index + 1, context.as_ref(), callback)
}
