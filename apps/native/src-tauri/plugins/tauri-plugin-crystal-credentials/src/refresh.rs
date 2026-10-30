//! A refresh belongs to the native process, not to the document awaiting its IPC reply.
//! The lock covers reading, spending and replacing the token, including ordinary saves/clears.

use std::{
    future::Future,
    pin::Pin,
    sync::{Arc, Mutex as StdMutex},
};

use serde::{Deserialize, Serialize};
use tauri::async_runtime::{channel, Mutex, Sender};

use crate::{run_blocking, CredentialError, RefreshToken, RefreshTokenStore};

const MAX_BODY_BYTES: usize = 65_536;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RefreshConfig {
    pub api_origin: String,
}

impl Default for RefreshConfig {
    fn default() -> Self {
        Self {
            api_origin: "https://api.crystal.design".into(),
        }
    }
}

/// Fixed errors only: request errors and response bodies can contain secrets.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum RefreshError {
    Store,
    Network,
    Http,
    InvalidResponse,
    InvalidOrigin,
}

impl From<CredentialError> for RefreshError {
    fn from(_: CredentialError) -> Self {
        Self::Store
    }
}

/// It crosses IPC as a string, but cannot appear in a derived Debug error/log.
#[derive(Clone, Serialize)]
#[serde(transparent)]
pub(crate) struct AccessToken(String);

type RefreshResult = Result<Option<AccessToken>, RefreshError>;
type RefreshWaiters = Vec<Sender<RefreshResult>>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct IssuedPair {
    access_token: String,
    access_token_expires_at: u64,
    refresh_token: RefreshToken,
    refresh_token_expires_at: u64,
    principal: Principal,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Principal {
    user_id: String,
    session_id: String,
    email: String,
    roles: Vec<String>,
}

impl IssuedPair {
    fn parse(body: &[u8]) -> Result<Self, RefreshError> {
        let pair: Self = serde_json::from_slice(body).map_err(|_| RefreshError::InvalidResponse)?;
        let valid_string = |value: &str| !value.is_empty() && value.encode_utf16().count() <= 8_192;
        if !valid_string(&pair.access_token)
            || !valid_string(pair.refresh_token.expose())
            || pair.access_token_expires_at > MAX_SAFE_INTEGER
            || pair.refresh_token_expires_at > MAX_SAFE_INTEGER
            || !valid_string(&pair.principal.user_id)
            || !valid_string(&pair.principal.session_id)
            || !valid_string(&pair.principal.email)
            || pair.principal.roles.is_empty()
            || !pair
                .principal
                .roles
                .iter()
                .all(|role| matches!(role.as_str(), "user" | "admin" | "service"))
        {
            return Err(RefreshError::InvalidResponse);
        }
        Ok(pair)
    }
}

type ExchangeFuture<'a> =
    Pin<Box<dyn Future<Output = Result<Option<IssuedPair>, RefreshError>> + Send + 'a>>;

pub(crate) trait RefreshExchange: Send + Sync {
    fn exchange(&self, token: RefreshToken) -> ExchangeFuture<'_>;
}

pub(crate) struct HttpRefreshExchange {
    client: reqwest::Client,
    endpoint: reqwest::Url,
}

fn refresh_endpoint(origin: &str) -> Result<reqwest::Url, RefreshError> {
    let mut url = reqwest::Url::parse(origin).map_err(|_| RefreshError::InvalidOrigin)?;
    let loopback = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || (url.scheme() == "http" && loopback))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.host_str().is_none()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(RefreshError::InvalidOrigin);
    }
    url.set_path("/auth/native/refresh");
    Ok(url)
}

impl HttpRefreshExchange {
    pub fn new(config: &RefreshConfig) -> Result<Self, RefreshError> {
        Self::with_deadlines(
            config,
            std::time::Duration::from_secs(30),
            std::time::Duration::from_secs(10),
        )
    }

    fn with_deadlines(
        config: &RefreshConfig,
        total: std::time::Duration,
        connect: std::time::Duration,
    ) -> Result<Self, RefreshError> {
        let endpoint = refresh_endpoint(&config.api_origin)?;
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(total)
            .connect_timeout(connect.min(total))
            .build()
            .map_err(|_| RefreshError::Network)?;
        Ok(Self { client, endpoint })
    }
}

impl RefreshExchange for HttpRefreshExchange {
    fn exchange(&self, token: RefreshToken) -> ExchangeFuture<'_> {
        Box::pin(async move {
            let body = serde_json::to_vec(&serde_json::json!({ "refreshToken": token }))
                .map_err(|_| RefreshError::InvalidResponse)?;
            let mut response = self
                .client
                .post(self.endpoint.clone())
                .header("origin", "tauri://localhost")
                .header("content-type", "application/json")
                .body(body)
                .send()
                .await
                .map_err(|_| RefreshError::Network)?;
            if response.status() == reqwest::StatusCode::UNAUTHORIZED {
                return Ok(None);
            }
            if !response.status().is_success() {
                return Err(RefreshError::Http);
            }
            let mut body = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| RefreshError::Network)? {
                if body.len().saturating_add(chunk.len()) > MAX_BODY_BYTES {
                    return Err(RefreshError::InvalidResponse);
                }
                body.extend_from_slice(&chunk);
            }
            IssuedPair::parse(&body).map(Some)
        })
    }
}

enum PendingCredential {
    Save {
        token: RefreshToken,
        access: Option<AccessToken>,
    },
    Clear,
}

pub(crate) struct RefreshCoordinator {
    store: Arc<dyn RefreshTokenStore>,
    exchange: Arc<dyn RefreshExchange>,
    // Retain only the newest unpersisted intent. A failed write must not send
    // the spent token again, and a failed clear must never restore a session.
    operation: Mutex<Option<PendingCredential>>,
    flight: StdMutex<Option<RefreshWaiters>>,
}

impl RefreshCoordinator {
    pub fn new(store: Arc<dyn RefreshTokenStore>, exchange: Arc<dyn RefreshExchange>) -> Self {
        Self {
            store,
            exchange,
            operation: Mutex::new(None),
            flight: StdMutex::new(None),
        }
    }

    pub async fn load(&self) -> Result<Option<RefreshToken>, CredentialError> {
        let mut operation = self.operation.lock().await;
        self.persist_pending(&mut operation).await?;
        let store = Arc::clone(&self.store);
        run_blocking(move || store.load()).await
    }

    pub async fn save(&self, token: RefreshToken) -> Result<(), CredentialError> {
        let mut operation = self.operation.lock().await;
        *operation = Some(PendingCredential::Save {
            token,
            access: None,
        });
        self.persist_pending(&mut operation).await?;
        Ok(())
    }

    pub async fn clear(&self) -> Result<(), CredentialError> {
        let mut operation = self.operation.lock().await;
        *operation = Some(PendingCredential::Clear);
        self.persist_pending(&mut operation).await?;
        Ok(())
    }

    /// Spawn before awaiting so losing a webview/IPC receiver never cancels persistence.
    pub fn start(self: &Arc<Self>) -> tauri::async_runtime::JoinHandle<RefreshResult> {
        let (reply, mut receiver) = channel(1);
        let mut flight = self.flight.lock().expect("native refresh owner lock");
        if let Some(waiters) = flight.as_mut() {
            waiters.push(reply);
        } else {
            *flight = Some(vec![reply]);
            let owner = Arc::clone(self);
            tauri::async_runtime::spawn(async move {
                let result = owner.rotate().await;
                let waiters = owner
                    .flight
                    .lock()
                    .expect("native refresh owner lock")
                    .take()
                    .unwrap_or_default();
                for waiter in waiters {
                    let _sent = waiter.try_send(result.clone());
                }
            });
        }
        tauri::async_runtime::spawn(async move {
            receiver.recv().await.unwrap_or(Err(RefreshError::Network))
        })
    }

    async fn persist_pending(
        &self,
        operation: &mut Option<PendingCredential>,
    ) -> Result<Option<AccessToken>, CredentialError> {
        let Some(pending) = operation.as_ref() else {
            return Ok(None);
        };
        let store = Arc::clone(&self.store);
        match pending {
            PendingCredential::Save { token, .. } => {
                let token = token.clone();
                run_blocking(move || store.save(&token)).await?;
            }
            PendingCredential::Clear => {
                run_blocking(move || store.clear()).await?;
            }
        }
        Ok(match operation.take() {
            Some(PendingCredential::Save { access, .. }) => access,
            _ => None,
        })
    }

    async fn rotate(&self) -> RefreshResult {
        let mut operation = self.operation.lock().await;
        if let Some(access) = self.persist_pending(&mut operation).await? {
            return Ok(Some(access));
        }
        let store = Arc::clone(&self.store);
        let Some(token) = run_blocking(move || store.load()).await? else {
            return Ok(None);
        };
        let issued = self.exchange.exchange(token).await?;
        match issued {
            Some(pair) => {
                *operation = Some(PendingCredential::Save {
                    token: pair.refresh_token,
                    access: Some(AccessToken(pair.access_token)),
                });
                Ok(self.persist_pending(&mut operation).await?)
            }
            None => {
                *operation = Some(PendingCredential::Clear);
                self.persist_pending(&mut operation).await?;
                Ok(None)
            }
        }
    }
}

#[cfg(test)]
mod tests;
