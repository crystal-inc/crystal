#[cfg(any(
    test,
    all(debug_assertions, target_os = "macos", not(feature = "e2e-runtime"))
))]
pub(crate) fn validate_identifier(actual_identifier: &str) -> Result<(), String> {
    let expected_identifier = format!(
        "{}.dev.w{}",
        crate::build_identity::CANONICAL_APP_BUNDLE_ID,
        crate::build_identity::WORKSPACE_DIGEST
    );
    if actual_identifier == expected_identifier {
        return Ok(());
    }
    Err(format!(
        "Native macOS dev requires the isolated identifier {expected_identifier:?}, got \
         {actual_identifier:?}. Run `pnpm native:dev` instead of Cargo/Tauri directly."
    ))
}

#[cfg(test)]
mod tests {
    use super::validate_identifier;

    #[test]
    fn accepts_the_exact_worktree_dev_identifier() {
        let expected = format!(
            "{}.dev.w{}",
            crate::build_identity::CANONICAL_APP_BUNDLE_ID,
            crate::build_identity::WORKSPACE_DIGEST
        );

        assert_eq!(validate_identifier(&expected), Ok(()));
    }

    #[test]
    fn rejects_the_canonical_identifier_before_opening_shared_dev_data() {
        let error =
            validate_identifier(crate::build_identity::CANONICAL_APP_BUNDLE_ID).unwrap_err();

        assert!(error.contains("pnpm native:dev"));
    }

    #[test]
    fn rejects_an_identifier_from_another_worktree() {
        let identifier = format!(
            "{}.dev.w000000000000",
            crate::build_identity::CANONICAL_APP_BUNDLE_ID
        );

        assert!(validate_identifier(&identifier).is_err());
    }

    #[test]
    fn rejects_a_malformed_dev_identifier() {
        assert!(validate_identifier("com.crystal.design.dev.worktree").is_err());
    }
}
