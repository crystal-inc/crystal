//! Launch the installed Node directly. Never inherit provider credentials, shell startup
//! settings or Node options from the parent process.
use serde::Deserialize;
#[cfg(not(target_os = "macos"))]
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    env, fs,
    path::{Component, Path, PathBuf},
    process::{Child, Command},
    time::{Duration, Instant},
};

pub(crate) fn home() -> Option<PathBuf> {
    env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .filter(|home| home.is_absolute())
}

pub(crate) fn command(node: &Path, home: &Path) -> Command {
    let mut command = Command::new(node);
    command
        .env_clear()
        .env("HOME", home)
        .env("LANG", "en_US.UTF-8");
    #[cfg(windows)]
    {
        command.env("USERPROFILE", home);
        for key in ["SystemRoot", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA"] {
            if let Some(value) = env::var_os(key) {
                command.env(key, value);
            }
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
    }
    command
}

/// The helper may discover user commands. An npm install gets only the managed runtime
/// and system commands. join_paths refuses directory names that would inject another entry.
pub(crate) fn search_path(
    bins: &[&Path],
    user_home: Option<&Path>,
) -> Result<std::ffi::OsString, &'static str> {
    let mut paths: Vec<PathBuf> = bins.iter().map(|bin| bin.to_path_buf()).collect();
    if let Some(home) = user_home {
        paths.push(home.join(".local/bin"));
        #[cfg(target_os = "macos")]
        paths.push("/opt/homebrew/bin".into());
        #[cfg(unix)]
        paths.push("/usr/local/bin".into());
    }
    #[cfg(unix)]
    paths.extend([PathBuf::from("/usr/bin"), PathBuf::from("/bin")]);
    #[cfg(windows)]
    if let Some(system) = env::var_os("SystemRoot")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
    {
        paths.push(system.join("System32"));
        paths.push(system);
    }
    env::join_paths(paths).map_err(|_| "LOCAL_AI_PATH_UNAVAILABLE")
}

#[cfg(not(target_os = "macos"))]
pub(crate) const NODE: &str = if cfg!(windows) { "node.exe" } else { "node" };

pub(crate) fn node_architecture(architecture: &str) -> Option<&'static str> {
    match architecture {
        "aarch64" => Some("arm64"),
        "x86_64" => Some("x64"),
        _ => None,
    }
}

pub(crate) fn matches_helper(platform: &str, arch: &str) -> bool {
    use std::env::consts::{ARCH, OS};
    matches!(
        (OS, platform),
        ("macos", "darwin") | ("windows", "win32") | ("linux", "linux")
    ) && node_architecture(ARCH) == Some(arch)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    protocol_version: u8,
    target_arch: String,
    #[serde(default = "legacy_platform")]
    target_platform: String,
    assets: HashMap<String, String>,
}

// Only Mac builds shipped a manifest before targetPlatform was added.
fn legacy_platform() -> String {
    "darwin".into()
}

#[derive(Clone, Copy)]
pub(crate) enum Bundle {
    Agent,
    #[cfg(not(target_os = "macos"))]
    Relay,
}

fn bundle_metadata(path: &Path) -> Result<fs::Metadata, String> {
    let metadata = fs::symlink_metadata(path).map_err(|_| "LOCAL_AI_ARTIFACT_MISSING")?;
    #[cfg(windows)]
    let redirected = {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes()
            & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
            != 0
    };
    #[cfg(not(windows))]
    let redirected = metadata.is_symlink();
    if redirected {
        return Err("LOCAL_AI_ARTIFACT_INVALID".into());
    }
    Ok(metadata)
}

impl Bundle {
    pub(crate) fn compatible(self, root: &Path) -> bool {
        self.read_manifest(root).is_ok()
    }
    fn read_manifest(self, root: &Path) -> Result<Manifest, String> {
        let bytes =
            fs::read(root.join("manifest.json")).map_err(|_| "LOCAL_AI_ARTIFACT_MISSING")?;
        #[cfg(not(target_os = "macos"))]
        {
            let expected = match self {
                Self::Relay => option_env!("CRYSTAL_MCP_MANIFEST_SHA256"),
                Self::Agent => option_env!("CRYSTAL_LOCAL_AI_MANIFEST_SHA256"),
            };
            if expected != Some(hex::encode(Sha256::digest(&bytes)).as_str()) {
                return Err("LOCAL_AI_MANIFEST_MISMATCH".into());
            }
        }
        let manifest: Manifest =
            serde_json::from_slice(&bytes).map_err(|_| "LOCAL_AI_ARTIFACT_INVALID")?;
        let required: &[&str] = match self {
            Self::Agent => &["executor.mjs", "mcp-shim.mjs"],
            #[cfg(not(target_os = "macos"))]
            Self::Relay if manifest.assets.len() == 3 => &[NODE, "mcp.mjs", "mcp-worker.mjs"],
            #[cfg(not(target_os = "macos"))]
            Self::Relay => return Err("MCP_ARTIFACT_INVALID".into()),
        };
        if manifest.protocol_version != 1
            || !matches_helper(&manifest.target_platform, &manifest.target_arch)
            || !required
                .iter()
                .all(|name| manifest.assets.contains_key(*name))
        {
            return Err("LOCAL_AI_ARTIFACT_INCOMPATIBLE".into());
        }
        Ok(manifest)
    }

    #[cfg(not(target_os = "macos"))]
    pub(crate) fn listed_asset(self, root: &Path, candidates: &[String]) -> Option<PathBuf> {
        let manifest = self.read_manifest(root).ok()?;
        candidates
            .iter()
            .find(|name| manifest.assets.contains_key(*name))
            .map(|name| root.join(name))
    }

    pub(crate) fn verify(self, root: &Path) -> Result<(), String> {
        bundle_metadata(root)?;
        let manifest = self.read_manifest(root)?;
        for (name, expected) in &manifest.assets {
            let relative = Path::new(name);
            if relative
                .components()
                .any(|part| !matches!(part, Component::Normal(_)))
            {
                return Err("LOCAL_AI_ARTIFACT_INVALID".into());
            }
            let file = root.join(relative);
            let mut component_path = root.to_path_buf();
            for component in relative.components() {
                component_path.push(component);
                bundle_metadata(&component_path)?;
            }
            if !bundle_metadata(&file)?.is_file() {
                return Err("LOCAL_AI_ARTIFACT_INVALID".into());
            }
            let actual = format!(
                "sha256:{}",
                crate::managed_downloads::disk::file_digest(&file)
                    .map_err(|_| "LOCAL_AI_ARTIFACT_MISSING")?
            );
            if actual != *expected {
                return Err("LOCAL_AI_ARTIFACT_TAMPERED".into());
            }
        }
        let mut stack = vec![root.to_path_buf()];
        while let Some(directory) = stack.pop() {
            for entry in fs::read_dir(&directory).map_err(|_| "LOCAL_AI_ARTIFACT_INVALID")? {
                let entry = entry.map_err(|_| "LOCAL_AI_ARTIFACT_INVALID")?;
                let path = entry.path();
                let kind = bundle_metadata(&path)?.file_type();
                if kind.is_dir() {
                    stack.push(path);
                    continue;
                }
                if !kind.is_file() {
                    return Err("LOCAL_AI_ARTIFACT_INVALID".into());
                }
                // Finder writes its folder metadata wherever it looks, also into an installed
                // bundle. The helper never reads it, so it is not an unlisted artifact.
                if cfg!(target_os = "macos") && entry.file_name() == ".DS_Store" {
                    continue;
                }
                let name = path
                    .strip_prefix(root)
                    .map_err(|_| "LOCAL_AI_ARTIFACT_INVALID")?
                    .to_str()
                    .ok_or("LOCAL_AI_ARTIFACT_INVALID")?;
                #[cfg(windows)]
                let normalized = name.replace('\\', "/");
                #[cfg(windows)]
                let name = normalized.as_str();
                if name != "manifest.json" && !manifest.assets.contains_key(name) {
                    return Err("LOCAL_AI_ARTIFACT_INVALID".into());
                }
            }
        }
        Ok(())
    }
}

fn wait_for_child(child: &mut Child, grace: Duration) -> bool {
    let deadline = Instant::now() + grace;
    while Instant::now() < deadline {
        if child.try_wait().ok().flatten().is_some() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

#[derive(Clone, Copy)]
pub(crate) enum Retirement {
    Graceful,
    Failed,
}

pub(crate) fn retire_child(mut child: Child, retirement: Retirement) {
    // The caller has dropped stdin. On normal quit, let protocol finally close
    // its provider sessions and persist their proofs before signalling providers.
    if matches!(retirement, Retirement::Graceful)
        && wait_for_child(&mut child, Duration::from_secs(5))
    {
        #[cfg(unix)]
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGKILL);
        }
        return;
    }
    stop_child(child);
}

// Corrupt/failed helpers and the MCP owner retain immediate group termination.
#[cfg(unix)]
pub(crate) fn stop_child(mut child: Child) {
    let group = -(child.id() as i32);
    unsafe {
        libc::kill(group, libc::SIGTERM);
    }
    wait_for_child(&mut child, Duration::from_secs(2));
    unsafe {
        libc::kill(group, libc::SIGKILL);
    }
    let _ = child.wait();
}

#[cfg(windows)]
pub(crate) fn stop_child(mut child: Child) {
    // Let the relay close its sessions on EOF. Its owning job terminates
    // descendants when the final handle is dropped.
    child.stdin.take();
    if !wait_for_child(&mut child, Duration::from_secs(2)) {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(windows)]
pub(crate) mod windows_job;
#[cfg(windows)]
pub(crate) use windows_job::own_process_tree;

#[cfg(not(target_os = "macos"))]
pub(crate) fn relay_root(root: &Path, data: &Path) -> Result<PathBuf, String> {
    Bundle::Relay.verify(root)?;
    crate::managed_downloads::disk::private_directory(data)?;
    #[cfg(target_os = "linux")]
    return linux_runtime(root, data);
    #[cfg(windows)]
    Ok(root.to_owned())
}
/// AppImage mounts disappear on exit, while external stdio registrations
/// and their worker reloads must keep working. Publish the manifest last.
#[cfg(target_os = "linux")]
fn linux_runtime(root: &std::path::Path, data: &std::path::Path) -> Result<PathBuf, String> {
    use crate::managed_downloads::{disk, locks};
    use std::os::unix::fs::PermissionsExt;
    let executable = |directory: &std::path::Path, bits: u32| {
        std::fs::metadata(directory.join(NODE))
            .is_ok_and(|metadata| metadata.permissions().mode() & bits != 0)
    };
    if std::env::var_os("APPIMAGE").is_none() && executable(root, 0o111) {
        return Ok(root.to_owned());
    }
    let _lock = locks::exclusive(data, "runtime")?;
    let installed = data.join("runtime");
    disk::private_directory(&installed)?;
    // The content digest does not cover mode bits. Republish through the same
    // atomic path if an otherwise intact copy lost its owner's execute bit.
    if Bundle::Relay.verify(&installed).is_err() || !executable(&installed, 0o100) {
        for name in [NODE, "mcp.mjs", "mcp-worker.mjs", "manifest.json"] {
            let mut input = disk::read_file(&root.join(name)).map_err(disk::io_error)?;
            let mut output = atomic_write_file::AtomicWriteFile::open(installed.join(name))
                .map_err(disk::io_error)?;
            std::io::copy(&mut input, &mut output).map_err(disk::io_error)?;
            output
                .as_file()
                .set_permissions(std::fs::Permissions::from_mode(if name == NODE {
                    0o700
                } else {
                    0o600
                }))
                .map_err(disk::io_error)?;
            output.commit().map_err(disk::io_error)?;
        }
        Bundle::Relay.verify(&installed)?;
    }
    Ok(installed)
}
