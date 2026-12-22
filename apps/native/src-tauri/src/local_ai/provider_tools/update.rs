//! Called only with bytes returned by the updater's detached-signature verifier.
use super::catalog::{architecture, Artifact};
use super::registry;
use flate2::read::GzDecoder;
use std::{
    io::Read,
    path::{Component, Path},
};

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateCatalog {
    schema: u32,
    app_version: String,
    architecture: String,
    pub artifacts: Vec<Artifact>,
}
const LIMIT: u64 = 64 * 1024;
fn invalid() -> String {
    "PROVIDER_INVALID_UPDATE_CATALOG".into()
}

pub fn catalog_from_verified_archive(
    bytes: &[u8],
    expected_version: &str,
) -> Result<UpdateCatalog, String> {
    let mut archive = tar::Archive::new(GzDecoder::new(bytes));
    let mut catalog = None;
    let mut plist = None;
    let mut executable = None;
    let mut bundle = None;
    // Bound decompression work as well as the individual metadata entries.
    let mut total = 0u64;
    for entry in archive.entries().map_err(|_| invalid())? {
        let mut entry = entry.map_err(|_| invalid())?;
        total = total.checked_add(entry.size()).ok_or_else(invalid)?;
        if total > 2 * 1024 * 1024 * 1024 {
            return Err(invalid());
        }
        let path = entry.path().map_err(|_| invalid())?.into_owned();
        if path
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
        {
            return Err(invalid());
        }
        let parts: Vec<_> = path.iter().collect();
        if parts.len() < 3
            || parts[1] != "Contents"
            || Path::new(parts[0]).extension().is_none_or(|e| e != "app")
        {
            continue;
        }
        let target = if parts[2..] == ["Resources", "provider-catalog.json"] {
            Some(&mut catalog)
        } else if parts[2..] == ["Info.plist"] {
            Some(&mut plist)
        } else if parts[2..] == ["MacOS", "Crystal"] {
            Some(&mut executable)
        } else {
            None
        };
        let Some(target) = target else {
            continue;
        };
        if bundle.as_ref().is_some_and(|b| b != parts[0])
            || target.is_some()
            || !entry.header().entry_type().is_file()
        {
            return Err(invalid());
        }
        bundle = Some(parts[0].to_owned());
        let is_executable = parts[2..] == ["MacOS", "Crystal"];
        if !is_executable && entry.size() > LIMIT {
            return Err(invalid());
        }
        let mut data = Vec::new();
        entry
            .by_ref()
            .take(if is_executable { 8 } else { LIMIT + 1 })
            .read_to_end(&mut data)
            .map_err(|_| invalid())?;
        *target = Some(data);
    }
    let catalog: UpdateCatalog =
        serde_json::from_slice(&catalog.ok_or_else(invalid)?).map_err(|_| invalid())?;
    let plist = plist::Value::from_reader(std::io::Cursor::new(plist.ok_or_else(invalid)?))
        .map_err(|_| invalid())?;
    let info = plist.as_dictionary().ok_or_else(invalid)?;
    let executable = executable.ok_or_else(invalid)?;
    let cpu = if architecture() == "aarch64" {
        0x0100000cu32
    } else {
        0x01000007u32
    };
    if catalog.schema != 1
        || catalog.app_version != expected_version
        || !crate::local_ai::target::matches_mac_catalog(&catalog.architecture)
        || info
            .get("CFBundleShortVersionString")
            .and_then(plist::Value::as_string)
            != Some(expected_version)
        || info
            .get("CFBundleExecutable")
            .and_then(plist::Value::as_string)
            != Some("Crystal")
        || executable.len() != 8
        || executable[..4] != [0xcf, 0xfa, 0xed, 0xfe]
        || executable[4..8] != cpu.to_le_bytes()
        || catalog.artifacts.len() != registry::PROVIDERS.len()
    {
        return Err(invalid());
    }
    for policy in registry::PROVIDERS {
        let matching: Vec<_> = catalog
            .artifacts
            .iter()
            .filter(|a| a.provider == policy.provider)
            .collect();
        if matching.len() != 1 || matching[0].architecture != architecture() {
            return Err(invalid());
        }
        matching[0].validate_descriptor()?;
    }
    Ok(catalog)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::GzEncoder, Compression};
    fn archive(version: &str, app_version: &str, arch: &str, linked: bool) -> Vec<u8> {
        let mut tar = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::default()));
        let source: serde_json::Value = serde_json::from_str(include_str!("catalog.json")).unwrap();
        let catalog = serde_json::to_vec(&serde_json::json!({"schema":1,"appVersion":version,"architecture":arch,"artifacts":source["artifacts"].as_array().unwrap().iter().filter(|a|a["architecture"]==arch).collect::<Vec<_>>()})).unwrap();
        let plist = format!("<plist version=\"1.0\"><dict><key>CFBundleShortVersionString</key><string>{app_version}</string><key>CFBundleExecutable</key><string>Crystal</string></dict></plist>").into_bytes();
        let mut macho = vec![0xcf, 0xfa, 0xed, 0xfe];
        macho.extend_from_slice(
            &(if arch == "aarch64" {
                0x0100000cu32
            } else {
                0x01000007u32
            })
            .to_le_bytes(),
        );
        for (name, bytes) in [
            ("Resources/provider-catalog.json", catalog),
            ("Info.plist", plist),
            ("MacOS/Crystal", macho),
        ] {
            let mut h = tar::Header::new_gnu();
            h.set_mode(0o644);
            h.set_size(bytes.len() as u64);
            if linked && name.starts_with("Resources") {
                h.set_entry_type(tar::EntryType::Symlink);
                h.set_link_name("outside").unwrap();
                h.set_size(0);
            }
            h.set_cksum();
            tar.append_data(
                &mut h,
                format!("Crystal.app/Contents/{name}"),
                if linked && name.starts_with("Resources") {
                    &[][..]
                } else {
                    &bytes[..]
                },
            )
            .unwrap();
        }
        tar.into_inner().unwrap().finish().unwrap()
    }
    #[test]
    fn verified_archive_catalog_must_match_actual_app_and_native_architecture() {
        let arch = super::super::catalog::architecture();
        assert!(
            catalog_from_verified_archive(&archive("1.2.3", "1.2.3", arch, false), "1.2.3").is_ok()
        );
        for bytes in [
            archive("1.2.3", "1.2.4", arch, false),
            archive("1.2.3", "1.2.3", arch, true),
            archive(
                "1.2.3",
                "1.2.3",
                if arch == "aarch64" {
                    "x86_64"
                } else {
                    "aarch64"
                },
                false,
            ),
        ] {
            assert!(catalog_from_verified_archive(&bytes, "1.2.3").is_err());
        }
        assert!(
            catalog_from_verified_archive(&archive("1.2.3", "1.2.3", arch, false), "1.2.4")
                .is_err()
        );
    }
}
