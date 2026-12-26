use std::collections::HashMap;

use secret_service::{
    blocking::{Collection, Item, SecretService},
    EncryptionType, Error,
};

use super::{CredentialError, Entry};

impl Entry<'_> {
    fn attributes(&self) -> HashMap<&str, &str> {
        HashMap::from([("application", self.service), ("account", self.account)])
    }

    /// Only a successful search of an unlocked persistent collection can
    /// establish absence. Never switch to the ephemeral session collection.
    fn with_item<T>(
        &self,
        operation: impl for<'a> FnOnce(&'a Collection<'a>, Option<&Item<'a>>) -> Result<T, Error>,
    ) -> Result<T, CredentialError> {
        let service = SecretService::connect(EncryptionType::Dh)
            .map_err(|_| CredentialError::StoreUnavailable)?;
        let collection = service.get_default_collection().map_err(credential_error)?;
        collection.ensure_unlocked().map_err(credential_error)?;
        let items = collection
            .search_items(self.attributes())
            .map_err(credential_error)?;
        let item = match items.as_slice() {
            [] => None,
            [item] => {
                item.ensure_unlocked().map_err(credential_error)?;
                Some(item)
            }
            // Never guess which account to open or overwrite on an ambiguous match.
            _ => return Err(CredentialError::StoreFailure),
        };
        operation(&collection, item).map_err(credential_error)
    }

    pub(super) fn read(&self) -> Result<Option<Vec<u8>>, CredentialError> {
        self.with_item(|_, item| item.map(Item::get_secret).transpose())
    }

    pub(super) fn write(&self, bytes: &[u8]) -> Result<(), CredentialError> {
        self.with_item(|collection, item| {
            if let Some(item) = item {
                return item.set_secret(bytes, "text/plain");
            }
            let label = format!("Crystal ({}) — {}", self.service, self.account);
            collection.create_item(&label, self.attributes(), bytes, true, "text/plain")?;
            Ok(())
        })
    }

    pub(super) fn delete(&self) -> Result<(), CredentialError> {
        self.with_item(|_, item| item.map_or(Ok(()), Item::delete))
    }
}

fn credential_error(error: Error) -> CredentialError {
    match error {
        Error::Locked
        | Error::Unavailable
        | Error::Prompt
        | Error::PromptDisconnected
        | Error::NoResult
        | Error::Zbus(_)
        | Error::ZbusFdo(_) => CredentialError::StoreUnavailable,
        _ => CredentialError::StoreFailure,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unavailable_collections_and_rejected_prompts_never_mean_signed_out() {
        for error in [
            Error::Locked,
            Error::Unavailable,
            Error::NoResult,
            Error::Prompt,
            Error::PromptDisconnected,
        ] {
            assert_eq!(credential_error(error), CredentialError::StoreUnavailable);
        }
    }
}
