//! Selectable experiment controls, compiled only with `test-seams`.
//! Quota plans are inputs to real RenderHosts, never allocation measurements.
//! No aggregate, Main floor, GPU sharing or borrowing default is installed.

use crate::budget::VramBudget;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MemoryExperimentError {
    InvalidBudget,
    HostDead,
}

#[derive(Clone, Debug)]
pub struct MemoryExperimentEvidence {
    pub configured_cap_bytes: usize,
    pub configured_cache_limit_bytes: usize,
    pub configured_tile_pool_bytes: usize,
    /// Budgeted-cache bytes and raw purgeable bytes have different scopes in
    /// pinned Skia m148. Do not subtract them to claim exact pinned residency.
    pub context: crate::metrics::VramReport,
    /// External executor allocations, excluded from Skia's budgeted cache.
    pub external_effect_bytes: usize,
    /// Size-derived CPU estimates, separate from all GPU figures.
    pub cpu_encoded_raster_est: usize,
    pub cpu_rgba_source_est: usize,
    /// These endpoints are not measured by a context-cache read.
    pub device_resident_bytes: Option<usize>,
    pub pinned_bytes: Option<usize>,
    pub in_flight_bytes: Option<usize>,
    pub reclaimed_bytes: Option<usize>,
}

#[derive(Clone, Debug)]
pub enum MemoryExperimentControl {
    /// Current independent renderer settings supplied by the caller.
    Independent { caps: Vec<usize> },
    /// Initial quotas retained unchanged throughout the resize script.
    Fixed { caps: Vec<usize> },
    /// Device-pixel areas compete for an explicitly supplied aggregate.
    Area {
        aggregate: usize,
        minima: Vec<usize>,
    },
    /// Qualified working-set demands borrow spare capacity beyond minima.
    /// Observations must come from a matched warm run; not total-purgeable.
    DemandBorrowing {
        aggregate: usize,
        minima: Vec<usize>,
        demands: Vec<usize>,
    },
}

impl MemoryExperimentControl {
    pub fn caps(&self, device_areas: &[u64]) -> Result<Vec<usize>, &'static str> {
        let caps = match self {
            Self::Independent { caps } | Self::Fixed { caps } => caps.clone(),
            Self::Area { aggregate, minima } => distribute(*aggregate, minima, device_areas)?,
            Self::DemandBorrowing {
                aggregate,
                minima,
                demands,
            } => {
                if demands.len() != minima.len() || demands.iter().zip(minima).any(|(d, m)| d < m) {
                    return Err("qualified demands must cover each minimum");
                }
                let weights = demands
                    .iter()
                    .zip(minima)
                    .map(|(d, m)| (d - m) as u64)
                    .collect::<Vec<_>>();
                let requested = demands
                    .iter()
                    .try_fold(0usize, |total, value| total.checked_add(*value))
                    .ok_or("demand overflow")?;
                // Unneeded quota remains unassigned. These are configured targets,
                // not bytes observed released by a donor or a global residency cap.
                distribute((*aggregate).min(requested), minima, &weights)?
            }
        };
        if caps.len() != device_areas.len()
            || caps.is_empty()
            || caps.iter().any(|cap| !valid_cap(*cap))
        {
            return Err("one representable positive renderer cap is required per output");
        }
        Ok(caps)
    }
}

pub(super) fn valid_cap(cap: usize) -> bool {
    let budget = VramBudget::with_cap_bytes(cap);
    cap > 0 && budget.tile_pool_bytes() <= cap && budget.skia_cache_limit_bytes() <= cap
}

fn distribute(
    aggregate: usize,
    minima: &[usize],
    weights: &[u64],
) -> Result<Vec<usize>, &'static str> {
    if minima.len() != weights.len()
        || minima.is_empty()
        || minima.iter().any(|cap| !valid_cap(*cap))
    {
        return Err("explicit qualified minima required for all outputs");
    }
    let minimum = minima
        .iter()
        .try_fold(0usize, |total, value| total.checked_add(*value))
        .ok_or("minimum overflow")?;
    let remaining = aggregate
        .checked_sub(minimum)
        .ok_or("aggregate below required minima")?;
    let total: u128 = weights.iter().map(|value| *value as u128).sum();
    if total == 0 {
        return Ok(minima.to_vec());
    }
    let mut caps = minima.to_vec();
    let mut assigned = 0usize;
    for (cap, weight) in caps.iter_mut().zip(weights) {
        let extra = ((remaining as u128) * (*weight as u128) / total) as usize;
        *cap += extra;
        assigned += extra;
    }
    // Largest-remainder ordering makes byte conservation deterministic without
    // inventing a priority for Main. Ties retain caller output order.
    let mut order: Vec<_> = weights.iter().enumerate().collect();
    order.sort_by_key(|(index, weight)| {
        (
            std::cmp::Reverse((remaining as u128 * **weight as u128) % total),
            *index,
        )
    });
    for (index, _) in order.into_iter().take(remaining - assigned) {
        caps[index] += 1;
    }
    Ok(caps)
}

#[cfg(test)]
mod tests {
    use super::*;
    const MIB: usize = 1024 * 1024;

    #[test]
    fn area_control_conserves_supplied_aggregate_without_a_main_fraction() {
        let control = MemoryExperimentControl::Area {
            aggregate: 24 * MIB,
            minima: vec![4 * MIB, 4 * MIB],
        };
        assert_eq!(control.caps(&[1, 3]).unwrap(), vec![8 * MIB, 16 * MIB]);
        assert_eq!(control.caps(&[3, 1]).unwrap(), vec![16 * MIB, 8 * MIB]);
    }

    #[test]
    fn borrowing_leaves_unneeded_capacity_unassigned_and_rejects_unqualified_minima() {
        let control = MemoryExperimentControl::DemandBorrowing {
            aggregate: 32 * MIB,
            minima: vec![4 * MIB, 4 * MIB],
            demands: vec![12 * MIB, 6 * MIB],
        };
        assert_eq!(control.caps(&[1, 1]).unwrap(), vec![12 * MIB, 6 * MIB]);
        assert!(MemoryExperimentControl::Area {
            aggregate: 6 * MIB,
            minima: vec![4 * MIB, 4 * MIB]
        }
        .caps(&[1, 1])
        .is_err());
    }
}
