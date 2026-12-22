//! Windows and Linux accept a reviewed subset of the ACP registry. For an
//! update compare the registry SHA-256 with the publisher's GitHub release,
//! verify the archive, and pin the digest of its one executable as well.
//! Installation is on demand. A mutable local receipt never grants trust.
use super::{
    archive, executable, parse, private_directory, AcpAgents, AgentId, Binding, Plan, Progress,
    Runtime, Source, Staging, Stop, INTEGRITY_FAILED, INTERRUPTED, PLAN_INVALID, STORAGE_FAILED,
    UNAVAILABLE,
};
use crate::{
    local_ai::target,
    managed_downloads::{
        self,
        disk::{file_digest, io_error},
        locks, transfer,
    },
};
use serde_json::{json, Value};
use std::{env::consts::OS, fs, path::Path, sync::Arc};

const LIMITS: archive::Limits = archive::Limits {
    max_bytes: 512 * 1024 * 1024,
    max_entries: 1,
};

fn pin() -> Option<(Value, String)> {
    let mut entry: Value = serde_json::from_str(include_str!("pinned.json")).ok()?;
    let platform = format!("{OS}-{}", target::architecture());
    let targets = entry["distribution"]["binary"].as_object_mut()?;
    targets.retain(|name, _| name == &platform);
    (!targets.is_empty()).then_some((entry, platform))
}

pub(in crate::local_ai) fn pinned_registry() -> Option<String> {
    let (entry, _) = pin()?;
    Some(json!({ "agents": [entry] }).to_string())
}

fn verified(path: &Path, digest: &str) -> bool {
    path.symlink_metadata()
        .is_ok_and(|info| info.is_file() && info.len() <= LIMITS.max_bytes)
        && file_digest(path).is_ok_and(|actual| actual == digest)
        && executable::runnable(path)
}

impl AcpAgents {
    pub(super) async fn prepare_pinned(
        &self,
        plan: Option<Plan>,
        agent: &AgentId,
        notify: &(dyn Fn(Progress) + Sync),
    ) -> Result<Binding, String> {
        let (entry, platform) = pin().ok_or(UNAVAILABLE)?;
        let target = &entry["distribution"]["binary"][&platform];
        let expected = parse(&json!({
            "source": "binary",
            "agentId": format!("acp:{}", entry["id"].as_str().ok_or(PLAN_INVALID)?),
            "version": entry["version"],
            "archive": target["archive"],
            "sha256": target["sha256"],
            "cmd": target["cmd"],
            "registryLaunch": { "args": target["args"], "env": {} },
        }))?;
        if plan.as_ref() != Some(&expected) {
            return Err(PLAN_INVALID.into());
        }
        let Plan::Binary {
            agent: planned,
            version,
            archive,
            sha256: Some(sha256),
            cmd,
            registry_launch,
        } = expected
        else {
            return Err(PLAN_INVALID.into());
        };
        if &planned != agent {
            return Err(PLAN_INVALID.into());
        }
        let executable_digest = target["executableSha256"].as_str().ok_or(PLAN_INVALID)?;
        let gate = self.gate(agent);
        let _gate = gate.lock().await;
        let stop = Arc::new(Stop::new());
        let _active = self.register(&stop)?;
        let data = self.data.clone();
        let name = agent.registry_id().to_owned();
        let _lock = tauri::async_runtime::spawn_blocking(move || locks::exclusive(&data, &name))
            .await
            .map_err(|_| STORAGE_FAILED)??;
        let agent_dir = self.agent_dir(agent);
        private_directory(&agent_dir)?;
        let directory = agent_dir.join(version.as_str());
        private_directory(&directory)?;
        let path = directory.join(cmd.as_path());
        let candidate = path.clone();
        let digest = executable_digest.to_owned();
        let installed = tauri::async_runtime::spawn_blocking(move || verified(&candidate, &digest))
            .await
            .map_err(|_| STORAGE_FAILED)?;
        if !installed {
            private_directory(&self.cache)?;
            let partial = self.cache.join(&sha256);
            let source = managed_downloads::Source {
                url: archive.as_str(),
                version: version.as_str(),
                architecture: target::architecture(),
                sha256: &sha256,
                bytes: target["bytes"].as_u64().ok_or(PLAN_INVALID)?,
                installation_budget: LIMITS.max_bytes,
            };
            let reservation = self
                .admission
                .reserve(
                    format!("acp-agent:{}", agent.registry_id()),
                    transfer::remaining_bytes(&source, &partial) + source.installation_budget,
                    &self.data,
                    &self.cache,
                    None,
                    stop.clone(),
                    false,
                )
                .await?;
            transfer::download(&source, &partial, None, &reservation, &stop, notify).await?;
            let published = path.clone();
            let digest = executable_digest.to_owned();
            let shutdown = stop.clone();
            tauri::async_runtime::spawn_blocking(move || {
                // All supported archives have a single file, so even an interrupted
                // repair leaves the prior executable in place until the rename.
                let staging = Staging(directory.join(format!(".staging-{}", uuid::Uuid::new_v4())));
                fs::create_dir(&staging.0).map_err(io_error)?;
                let kind = archive::sniff(&partial)?;
                let extracted = archive::extract(&partial, kind, &staging.0, &cmd, LIMITS)?;
                if !verified(&extracted, &digest) {
                    return Err::<(), String>(INTEGRITY_FAILED.into());
                }
                if shutdown.stopped() {
                    return Err(INTERRUPTED.into());
                }
                fs::OpenOptions::new()
                    .write(true)
                    .open(&extracted)
                    .and_then(|file| file.sync_all())
                    .map_err(io_error)?;
                fs::rename(&extracted, &published).map_err(io_error)?;
                let _ = fs::remove_file(&partial);
                let _ = fs::remove_file(partial.with_extension("json"));
                Ok(())
            })
            .await
            .map_err(|_| STORAGE_FAILED)??;
        }
        if stop.stopped() {
            return Err(INTERRUPTED.into());
        }
        #[cfg(windows)]
        let path = dunce::simplified(&path).to_owned();
        Ok(Binding {
            path,
            runtime: Runtime::Native,
            version: version.as_str().to_owned(),
            source: Source::Crystal,
            verified: true,
            registry_launch,
        })
    }
}
