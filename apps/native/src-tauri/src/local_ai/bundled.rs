//! Windows and Linux bring their runtime and selected providers with the build.
//! The macOS download catalogs contain only Developer ID signed Mac executables.
pub(crate) mod node_runtime {
    use crate::node_helper;
    use std::path::{Path, PathBuf};

    pub struct NodeRuntime {
        relay: PathBuf,
        data: PathBuf,
    }
    impl NodeRuntime {
        pub fn new(relay: PathBuf, data: PathBuf) -> Self {
            Self { relay, data }
        }

        pub async fn ready(&self) -> Result<PathBuf, String> {
            let (relay, data) = (self.relay.clone(), self.data.clone());
            tauri::async_runtime::spawn_blocking(move || {
                node_helper::relay_root(&relay, &data).map(|root| root.join(node_helper::NODE))
            })
            .await
            .map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE".to_owned())?
        }

        pub fn bin_directory(node: &Path) -> PathBuf {
            node.parent()
                .expect("bundled runtime has a parent")
                .to_owned()
        }
    }
}

pub(crate) mod provider_tools {
    pub use super::super::provider::Provider;
    use crate::{
        managed_downloads::disk::file_digest,
        node_helper::{self, Bundle},
    };
    use std::{
        fs,
        path::{Path, PathBuf},
    };
    use tauri::State;

    /// The official native install is fixed under the user's home. Resolve its
    /// launcher once and hand the helper the verified file, never a PATH lookup.
    fn installed_claude(root: &Path) -> Option<PathBuf> {
        Bundle::Agent.listed_asset(root, &["providers/claude-installed.json".into()])?;
        let release: serde_json::Value = serde_json::from_str(include_str!(
            "../../../scripts/build/providers/claude-release.json"
        ))
        .ok()?;
        let platform = if cfg!(windows) { "win32" } else { "linux" };
        let architecture = node_helper::node_architecture(std::env::consts::ARCH)?;
        let target = &release["platforms"][format!("{platform}-{architecture}")];
        let home = fs::canonicalize(node_helper::home()?).ok()?;
        let launcher = home.join(".local/bin").join(target["binary"].as_str()?);
        let path = fs::canonicalize(&launcher).ok()?;
        let versions = home.join(".local/share/claude/versions");
        if path != launcher && path.parent() != Some(&versions) {
            return None;
        }
        #[cfg(windows)]
        let path = {
            let path = dunce::simplified(&path);
            if !matches!(path.components().next(), Some(std::path::Component::Prefix(prefix))
                if matches!(prefix.kind(), std::path::Prefix::Disk(_)))
            {
                return None;
            }
            path.to_owned()
        };
        (path.metadata().ok()?.len() == target["size"].as_u64()?
            && crate::local_ai::acp_agents::executable::runnable(&path)
            && file_digest(&path).ok()? == target["checksum"].as_str()?)
        .then_some(path)
    }

    #[derive(Clone)]
    pub struct ProviderTools {
        root: PathBuf,
    }

    impl ProviderTools {
        pub fn new(root: PathBuf) -> Self {
            Self { root }
        }

        fn executable(&self, provider: Provider) -> PathBuf {
            let name = format!("{}{}", provider.id(), std::env::consts::EXE_SUFFIX);
            // The upstream Codex distribution resolves sibling tools relative to bin/.
            // A standalone override instead lives directly under providers/.
            let paths = [
                format!("providers/{}/bin/{name}", provider.id()),
                format!("providers/{name}"),
            ];
            Bundle::Agent
                .listed_asset(&self.root, &paths)
                .or_else(|| match provider {
                    Provider::Claude => installed_claude(&self.root),
                    Provider::Codex => None,
                })
                .unwrap_or_else(|| self.root.clone())
        }

        // Always bind an explicit path, even if the build omits a provider. The helper
        // must never fall back to an unrelated executable from the user's PATH.
        pub fn helper_bindings(
            &self,
            selected: Option<Provider>,
        ) -> impl Iterator<Item = (&'static str, &'static str, PathBuf)> + '_ {
            [Provider::Codex, Provider::Claude]
                .into_iter()
                .filter(move |provider| selected.is_none_or(|s| s == *provider))
                .map(|provider| {
                    (
                        provider.id(),
                        provider.binary_environment(),
                        self.executable(provider),
                    )
                })
        }
    }

    #[tauri::command]
    pub async fn local_ai_prepare_provider(
        provider: Provider,
        state: State<'_, ProviderTools>,
    ) -> Result<(), String> {
        let tools = state.inner().clone();
        tauri::async_runtime::spawn_blocking(move || {
            Bundle::Agent.verify(&tools.root)?;
            let executable = tools.executable(provider);
            if !executable.is_file() {
                return Err("LOCAL_AI_PROVIDER_UNAVAILABLE".into());
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if !executable
                    .metadata()
                    .is_ok_and(|info| info.permissions().mode() & 0o111 != 0)
                {
                    return Err("LOCAL_AI_PROVIDER_UNAVAILABLE".into());
                }
            }
            Ok(())
        })
        .await
        .map_err(|_| "LOCAL_AI_EXECUTOR_UNAVAILABLE".to_owned())?
    }
}
