include!(concat!(env!("OUT_DIR"), "/native_build_identity.rs"));

pub const PREVIEW_BUNDLE_ID: &str = "com.crystal.design.preview";

// Dev and E2E builds share the installed app's managed downloads. Preview
// needs its own store because a newer build may prune earlier runtimes.
#[cfg(desktop)]
pub const DOWNLOAD_NAMESPACE: &str = if cfg!(feature = "release-preview") {
    PREVIEW_BUNDLE_ID
} else {
    CANONICAL_APP_BUNDLE_ID
};

pub fn validate_preview(config: &tauri::Config, preview: bool) -> Result<(), &'static str> {
    const NAME: &str = "Crystal Preview";
    const SCHEME: &str = "crystal-auth-dev-preview";
    let schemes = config
        .plugins
        .0
        .get("deep-link")
        .and_then(|plugin| plugin.pointer("/desktop/schemes"))
        .and_then(serde_json::Value::as_array);
    let id = config.identifier == PREVIEW_BUNDLE_ID;
    let name = config.product_name.as_deref() == Some(NAME);
    if !preview {
        if id || name || schemes.is_some_and(|values| values.iter().any(|s| s == SCHEME)) {
            return Err("Reserved Preview identity requires release-preview");
        }
        return Ok(());
    }
    if !id || !name || !schemes.is_some_and(|values| values.len() == 1 && values[0] == SCHEME) {
        return Err("Invalid Preview identifier, product name or auth scheme");
    }
    if config.plugins.0.contains_key("updater") {
        return Err("Preview cannot register application updates");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[cfg(target_os = "macos")]
    #[test]
    fn managed_downloads_use_the_builds_own_data_and_cache() {
        use crate::local_ai::{node_runtime, provider_tools::shared_store};
        use std::path::Path;
        let namespace = if cfg!(feature = "release-preview") {
            "com.crystal.design.preview"
        } else {
            "com.crystal.design"
        };
        let data = Path::new("/data");
        let cache = Path::new("/cache");
        for (roots, folder) in [
            (
                node_runtime::roots(data.into(), cache.into()),
                "runtimes/node",
            ),
            (
                shared_store::roots(data.into(), cache.into()),
                "provider-tools",
            ),
        ] {
            assert_eq!(roots.0, data.join(namespace).join(folder));
            assert_eq!(roots.1, cache.join(namespace).join(folder));
        }
        assert_eq!(
            crate::preview_runtimes::root(data.into()),
            data.join(namespace).join("runtimes/document-preview")
        );
    }

    #[test]
    fn preview_requires_matching_feature_identity_and_no_updater() {
        let mut config: tauri::Config =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert!(validate_preview(&config, false).is_ok());
        assert!(validate_preview(&config, true).is_err());
        config.identifier = PREVIEW_BUNDLE_ID.into();
        assert!(validate_preview(&config, false).is_err());
        config.product_name = Some("Crystal Preview".into());
        config.plugins.0.insert(
            "deep-link".into(),
            json!({"desktop": {"schemes": ["crystal-auth-dev-preview"]}}),
        );
        assert!(validate_preview(&config, true).is_err());
        config.plugins.0.remove("updater");
        assert!(validate_preview(&config, true).is_ok());
        assert!(validate_preview(&config, false).is_err());
        config.identifier = CANONICAL_APP_BUNDLE_ID.into();
        assert!(validate_preview(&config, true).is_err());
        config.identifier = PREVIEW_BUNDLE_ID.into();
        config.plugins.0.insert(
            "deep-link".into(),
            json!({"desktop": {"schemes": ["crystal-auth-dev-preview","crystal-auth"]}}),
        );
        assert!(validate_preview(&config, true).is_err());
    }
}
