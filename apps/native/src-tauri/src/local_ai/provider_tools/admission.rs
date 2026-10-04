use super::{
    catalog::Provider,
    download::Stop,
    storage::{admission_bytes, RESERVE_BYTES},
};
use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, Mutex},
};

#[derive(Default)]
struct State {
    reservations: HashMap<Provider, (u64, Arc<Stop>, bool)>,
}
/// Reserve future writes across both providers. Actual on-disk partials and
/// retained installations are already reflected in the filesystem's free space.
#[derive(Default)]
pub struct Admission {
    state: Mutex<State>,
    changed: tokio::sync::Notify,
}
pub struct Reservation<'a> {
    owner: &'a Admission,
    provider: Provider,
}
impl Reservation<'_> {
    pub fn remaining(&self, bytes: u64) {
        if let Some(entry) = self
            .owner
            .state
            .lock()
            .unwrap()
            .reservations
            .get_mut(&self.provider)
        {
            entry.0 = bytes;
        }
    }
}
impl Drop for Reservation<'_> {
    fn drop(&mut self) {
        self.owner
            .state
            .lock()
            .unwrap()
            .reservations
            .remove(&self.provider);
        self.owner.changed.notify_waiters();
    }
}
impl Admission {
    pub fn select(
        &self,
        provider: Provider,
        data: &Path,
        cache: &Path,
        capacity: Option<u64>,
    ) -> Result<(), String> {
        let mut state = self.state.lock().unwrap();
        if let Some(entry) = state.reservations.get_mut(&provider) {
            entry.2 = false;
        } else {
            return Ok(());
        }
        let available = capacity.map_or_else(
            || Ok::<u64, String>(admission_bytes(data, false)?.min(admission_bytes(cache, false)?)),
            Ok,
        )?;
        let remaining: u64 = state.reservations.values().map(|entry| entry.0).sum();
        if available < remaining.saturating_add(RESERVE_BYTES) {
            for (other, (_, stop, background)) in &state.reservations {
                if *other != provider && *background {
                    stop.stop();
                }
            }
        }
        Ok(())
    }
    pub async fn reserve(
        &self,
        provider: Provider,
        needed: u64,
        data: &Path,
        cache: &Path,
        capacity: Option<u64>,
        stop: Arc<Stop>,
        background: bool,
    ) -> Result<Reservation<'_>, String> {
        loop {
            let notified = self.changed.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            let should_wait = {
                let mut state = self.state.lock().unwrap();
                let available = capacity.map_or_else(
                    || {
                        Ok::<u64, String>(
                            admission_bytes(data, background)?
                                .min(admission_bytes(cache, background)?),
                        )
                    },
                    Ok,
                )?;

                let reserved: u64 = state.reservations.values().map(|entry| entry.0).sum();
                if available
                    >= reserved
                        .saturating_add(needed)
                        .saturating_add(RESERVE_BYTES)
                {
                    state
                        .reservations
                        .insert(provider, (needed, stop.clone(), background));
                    return Ok(Reservation {
                        owner: self,
                        provider,
                    });
                }
                if background {
                    return Err("PROVIDER_INSUFFICIENT_SPACE".into());
                }
                let mut waiting = false;
                for (other, (_, transport, speculative)) in &state.reservations {
                    if *speculative && *other != provider {
                        transport.stop();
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
