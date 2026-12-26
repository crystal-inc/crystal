//! `pnpm native:dev` without a server: the library accepts the fixed dev account
//! (`apps/native/src/dev/devAccount.ts`) without asking the backend who it is.
//!
//! Compiled only with the `dev-account` feature, which only the native dev lifecycle
//! enables, and refused outside debug builds, so no release can carry it.

#[cfg(not(debug_assertions))]
compile_error!("the `dev-account` feature is for debug builds only");

/// The bearer the dev account's session sends: this prefix, then the account id.
const BEARER_PREFIX: &str = "Bearer crystal-dev-account:";

/// Whether `bearer` is the dev account's own credential for `account`.
pub(super) fn vouches_for(account: &str, bearer: &str) -> bool {
    // The Windows/Linux preview admits exactly the fixed Vite developer
    // principal. A matching pair of arbitrary strings is not an account proof.
    #[cfg(not(target_os = "macos"))]
    if account != "dev-account" {
        return false;
    }
    bearer.strip_prefix(BEARER_PREFIX) == Some(account)
}

#[cfg(test)]
mod tests {
    use super::vouches_for;

    #[test]
    fn accepts_only_the_dev_bearer_of_the_same_account() {
        assert!(vouches_for(
            "dev-account",
            "Bearer crystal-dev-account:dev-account"
        ));
        assert!(!vouches_for(
            "other",
            "Bearer crystal-dev-account:dev-account"
        ));
        assert!(!vouches_for("dev-account", "Bearer real-access-token"));
        assert!(!vouches_for(
            "dev-account",
            "crystal-dev-account:dev-account"
        ));
    }
}
