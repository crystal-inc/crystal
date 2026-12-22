use super::{
    disk::{admission_bytes, RESERVE_BYTES},
    transfer::Stop,
};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

struct ReservedDownload {
    remaining_bytes: u64,
    stop: Arc<Stop>,
    background: bool,
}
#[derive(Default)]
struct State {
    reservations: HashMap<String, ReservedDownload>,
}
/// Reserve future writes across every managed download. Actual on-disk partials and
/// retained installations are already reflected in the filesystem's free space.
#[derive(Default)]
pub struct Admission {
    state: Mutex<State>,
    changed: tokio::sync::Notify,
}
pub struct Reservation {
    owner: Arc<Admission>,
    identity: String,
    data: PathBuf,
    cache: PathBuf,
    capacity: Option<u64>,
}
impl Reservation {
    /// Serialize filesystem consumption with admission: bytes become physical
    /// usage and leave the future budget in one accounting operation.
    pub fn consume(
        &self,
        bytes: u64,
        write: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let mut state = self.owner.state.lock().unwrap();
        write()?;
        let entry = state
            .reservations
            .get_mut(&self.identity)
            .ok_or("PROVIDER_STORAGE_FAILED")?;
        entry.remaining_bytes = entry.remaining_bytes.saturating_sub(bytes);
        Ok(())
    }
    /// Range refusal may require a fresh artifact. Hold admission while replacing
    /// its old file so reclaimed prefix bytes cannot be reserved twice.
    pub fn reset<T>(
        &self,
        needed: u64,
        replace: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let mut state = self.owner.state.lock().unwrap();
        let output = replace()?;
        let background = state.reservations[&self.identity].background;
        let available = self.capacity.map_or_else(
            || {
                Ok::<u64, String>(
                    admission_bytes(&self.data, background)?
                        .min(admission_bytes(&self.cache, background)?),
                )
            },
            Ok,
        )?;
        let others = state
            .reservations
            .iter()
            .filter(|(provider, _)| *provider != &self.identity)
            .fold(0u64, |sum, (_, entry)| {
                sum.saturating_add(entry.remaining_bytes)
            });
        if available < others.saturating_add(needed).saturating_add(RESERVE_BYTES) {
            return Err("PROVIDER_INSUFFICIENT_SPACE".into());
        }
        state
            .reservations
            .get_mut(&self.identity)
            .unwrap()
            .remaining_bytes = needed;
        Ok(output)
    }
}
impl Drop for Reservation {
    fn drop(&mut self) {
        self.owner
            .state
            .lock()
            .unwrap()
            .reservations
            .remove(&self.identity);
        self.owner.changed.notify_waiters();
    }
}
impl Admission {
    #[cfg(target_os = "macos")]
    pub fn select(
        &self,
        identity: String,
        data: &Path,
        cache: &Path,
        capacity: Option<u64>,
    ) -> Result<(), String> {
        let mut state = self.state.lock().unwrap();
        if let Some(entry) = state.reservations.get_mut(&identity) {
            entry.background = false;
        } else {
            return Ok(());
        }
        let available = capacity.map_or_else(
            || Ok::<u64, String>(admission_bytes(data, false)?.min(admission_bytes(cache, false)?)),
            Ok,
        )?;
        let remaining: u64 = state
            .reservations
            .values()
            .map(|entry| entry.remaining_bytes)
            .sum();
        if available < remaining.saturating_add(RESERVE_BYTES) {
            for (other, reservation) in &state.reservations {
                if *other != identity && reservation.background {
                    reservation.stop.stop();
                }
            }
        }
        Ok(())
    }
    #[allow(clippy::too_many_arguments)]
    pub async fn reserve(
        self: &Arc<Self>,
        identity: String,
        needed: u64,
        data: &Path,
        cache: &Path,
        capacity: Option<u64>,
        stop: Arc<Stop>,
        background: bool,
    ) -> Result<Arc<Reservation>, String> {
        loop {
            let notified = self.changed.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            let should_wait = {
                let mut state = self.state.lock().unwrap();
                if state.reservations.contains_key(&identity) {
                    return Err("PROVIDER_RESERVATION_CONFLICT".into());
                }
                let available = capacity.map_or_else(
                    || {
                        Ok::<u64, String>(
                            admission_bytes(data, background)?
                                .min(admission_bytes(cache, background)?),
                        )
                    },
                    Ok,
                )?;

                let reserved: u64 = state
                    .reservations
                    .values()
                    .map(|entry| entry.remaining_bytes)
                    .sum();
                if available
                    >= reserved
                        .saturating_add(needed)
                        .saturating_add(RESERVE_BYTES)
                {
                    state.reservations.insert(
                        identity.clone(),
                        ReservedDownload {
                            remaining_bytes: needed,
                            stop: stop.clone(),
                            background,
                        },
                    );
                    return Ok(Arc::new(Reservation {
                        owner: self.clone(),
                        identity,
                        data: data.to_owned(),
                        cache: cache.to_owned(),
                        capacity,
                    }));
                }
                if background {
                    return Err("PROVIDER_INSUFFICIENT_SPACE".into());
                }
                let mut waiting = false;
                for (other, reservation) in &state.reservations {
                    if reservation.background && *other != identity {
                        reservation.stop.stop();
                        waiting = true;
                    }
                }
                waiting
            };
            if !should_wait {
                return Err("PROVIDER_INSUFFICIENT_SPACE".into());
            }
            stop.run(notified).await?;
        }
    }
}
