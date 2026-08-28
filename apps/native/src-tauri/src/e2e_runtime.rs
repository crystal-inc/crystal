use std::path::PathBuf;

use tauri::Runtime;

pub(crate) fn make_windows_incognito<R: Runtime>(context: &mut tauri::Context<R>) {
    for window in &mut context.config_mut().app.windows {
        // Each test process reads assets from its exact binary instead of a
        // previous WKWebView cache. Product builds retain their normal store.
        window.incognito = true;
    }
}

pub(crate) fn app_data_dir() -> Result<PathBuf, std::io::Error> {
    let mut arguments = std::env::args_os();
    let mut from_arguments = None;
    while let Some(argument) = arguments.next() {
        if argument == "--crystal-e2e-app-data-dir" {
            from_arguments = arguments.next().map(PathBuf::from);
            break;
        }
    }
    choose_app_data_dir(from_arguments, crate::build_identity::E2E_WORKSPACE_DIGEST)
}

fn choose_app_data_dir(
    from_arguments: Option<PathBuf>,
    expected_workspace_digest: &str,
) -> Result<PathBuf, std::io::Error> {
    let path = from_arguments.ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "E2E runtime requires an isolated Crystal application-data path",
        )
    })?;
    let private_root = std::env::temp_dir().join("crystal-e2e-app-data");
    let relative = path.strip_prefix(&private_root).ok();
    let valid = path.is_absolute()
        && relative.is_some_and(|relative| {
            let components = relative.components().collect::<Vec<_>>();
            let slug = components
                .first()
                .and_then(|component| component.as_os_str().to_str());
            let digest = components
                .get(1)
                .and_then(|component| component.as_os_str().to_str());
            components.len() == 2
                && slug.is_some_and(|slug| {
                    !slug.is_empty()
                        && slug.bytes().all(|byte| {
                            byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-'
                        })
                })
                && digest.is_some_and(|digest| {
                    digest == expected_workspace_digest
                        && digest.len() == 12
                        && digest
                            .bytes()
                            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
                })
        });
    if !valid {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "E2E runtime application-data path must use a private worktree directory",
        ));
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_an_explicit_private_worktree_data_path() {
        let expected = std::env::temp_dir()
            .join("crystal-e2e-app-data")
            .join("feature-a")
            .join("0123456789ab");

        assert_eq!(
            choose_app_data_dir(Some(expected.clone()), "0123456789ab").unwrap(),
            expected
        );
    }

    #[test]
    fn application_data_outside_the_private_e2e_root_is_rejected() {
        let stale = std::env::temp_dir()
            .join("crystal-user-data")
            .join("feature-a")
            .join("0123456789ab");

        assert!(choose_app_data_dir(Some(stale), "0123456789ab").is_err());
    }

    #[test]
    fn application_data_from_another_worktree_is_rejected() {
        let stale = std::env::temp_dir()
            .join("crystal-e2e-app-data")
            .join("feature-b")
            .join("111111111111");

        assert!(choose_app_data_dir(Some(stale), "0123456789ab").is_err());
    }
}
