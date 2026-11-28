//! Code-signature checks for downloaded executables.
use super::disk::bounded_output;
use std::{path::PathBuf, process::Command};

/// Every path must carry a valid Developer ID signature issued to `team`.
pub fn verify_team(paths: &[PathBuf], team: &str) -> Result<(), String> {
    if paths.is_empty() {
        return Err("PROVIDER_SIGNATURE_FAILED".into());
    }
    let requirement =
        format!("=anchor apple generic and certificate leaf[subject.OU] = \"{team}\"");
    let mut signer = Command::new("/usr/bin/codesign");
    signer.args(["--verify", "--strict", "-R", &requirement]);
    signer.args(paths);
    if !bounded_output(&mut signer)?.status.success() {
        return Err("PROVIDER_SIGNATURE_FAILED".into());
    }
    Ok(())
}
