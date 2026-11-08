//! Native-owned identity verification, admission and crash delivery.
use crate::native_crash::{NativeConsent, ReportMetadata, Spool};
use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::Duration,
};
use tokio::sync::watch;
use url::Url;

pub struct Configuration {
    api: Url,
    ingest: Url,
    key: String,
    dsn: String,
}
impl Configuration {
    fn trusted_url(value: &str, allow_loopback: bool) -> Result<Url, String> {
        let url = Url::parse(value).map_err(|_| "invalid endpoint")?;
        let loopback = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "::1"));
        if url.scheme() != "https" && !(allow_loopback && url.scheme() == "http" && loopback) {
            return Err("endpoint must use HTTPS".into());
        }
        Ok(url)
    }
    pub fn new(mode: &str, api: &str, dsn: &str, allow_loopback: bool) -> Result<Self, String> {
        if mode != "remote" {
            return Err("native crash delivery disabled".into());
        }
        let mut api = Self::trusted_url(api, allow_loopback)?;
        if !api.username().is_empty()
            || api.password().is_some()
            || api.query().is_some()
            || api.fragment().is_some()
        {
            return Err("invalid API origin".into());
        }
        api.set_path("/");
        let mut ingest = Self::trusted_url(dsn, allow_loopback)?;
        let dsn = ingest.to_string();
        let key = ingest.username().to_owned();
        let project = ingest
            .path_segments()
            .and_then(|mut p| p.next_back())
            .filter(|p| !p.is_empty())
            .ok_or("invalid DSN")?
            .to_owned();
        if key.is_empty()
            || ingest.password().is_some()
            || ingest.query().is_some()
            || ingest.fragment().is_some()
            || !project.chars().all(|c| c.is_ascii_digit())
        {
            return Err("invalid DSN".into());
        }
        let base = ingest
            .path()
            .trim_end_matches('/')
            .rsplit_once('/')
            .map(|(p, _)| p.to_owned())
            .unwrap_or_default();
        ingest.set_username("").map_err(|_| "invalid DSN")?;
        ingest.set_path(&format!("{base}/api/{project}/envelope/"));
        Ok(Self {
            api,
            ingest,
            key,
            dsn,
        })
    }
    pub fn from_build() -> Option<Self> {
        Self::new(
            option_env!("VITE_ANALYTICS_MODE").unwrap_or("local"),
            option_env!("VITE_API_URL")?,
            option_env!("VITE_SENTRY_DSN")?,
            cfg!(any(debug_assertions, feature = "e2e-runtime")),
        )
        .ok()
    }
}

// The attachment following the JSON header may contain arbitrary binary data.
fn envelope_for_delivery(bytes: &[u8], dsn: &str, event_id: &str) -> Result<Vec<u8>, String> {
    let newline = bytes
        .iter()
        .position(|byte| *byte == b'\n')
        .ok_or("invalid envelope")?;
    let mut header: serde_json::Value =
        serde_json::from_slice(&bytes[..newline]).map_err(|_| "invalid envelope")?;
    let object = header.as_object_mut().ok_or("invalid envelope")?;
    if object
        .get("event_id")
        .and_then(|value| value.as_str())
        .and_then(|value| uuid::Uuid::parse_str(value).ok())
        != uuid::Uuid::parse_str(event_id).ok()
    {
        return Err("invalid envelope event id".into());
    }
    object.insert("dsn".into(), serde_json::Value::String(dsn.to_owned()));
    let mut result = serde_json::to_vec(&header).map_err(|_| "invalid envelope")?;
    result.extend_from_slice(&bytes[newline..]);
    if result.len() as u64 > crate::native_crash::MAX_REPORT {
        return Err("envelope too large".into());
    }
    Ok(result)
}

#[derive(Clone, Debug, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NativePrivacyPolicy {
    pub allowed: bool,
    pub account_id: Option<String>,
    pub consent: Option<NativeConsent>,
}
impl NativePrivacyPolicy {
    fn valid(&self) -> bool {
        !self.allowed
            || self
                .account_id
                .as_ref()
                .is_some_and(|id| !id.is_empty() && id.len() <= 256)
                && self.consent.as_ref().is_some_and(NativeConsent::valid)
    }
}

pub struct CrashService {
    spool: Spool,
    launch: uuid::Uuid,
    config: Option<Configuration>,
    client: reqwest::Client,
    owner: Mutex<Option<String>>,
    policy: Mutex<NativePrivacyPolicy>,
    epoch: AtomicU64,
    changes: watch::Sender<u64>,
}
impl CrashService {
    pub fn new(
        spool: Spool,
        launch: uuid::Uuid,
        config: Option<Configuration>,
    ) -> Result<Self, String> {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|_| "HTTP client unavailable")?;
        let (changes, _) = watch::channel(0);
        Ok(Self {
            spool,
            launch,
            config,
            client,
            owner: Mutex::new(None),
            policy: Mutex::new(NativePrivacyPolicy::default()),
            epoch: AtomicU64::new(0),
            changes,
        })
    }
    fn invalidate(&self) -> u64 {
        let epoch = self.epoch.fetch_add(1, Ordering::SeqCst) + 1;
        self.changes.send_replace(epoch);
        self.spool.disable_capture();
        epoch
    }
    fn current(&self, epoch: u64, owner: &str) -> bool {
        self.epoch.load(Ordering::SeqCst) == epoch
            && self.owner.lock().ok().and_then(|v| v.clone()).as_deref() == Some(owner)
            && self
                .policy
                .lock()
                .is_ok_and(|p| p.allowed && p.account_id.as_deref() == Some(owner))
    }
    pub fn set_privacy_policy(&self, policy: NativePrivacyPolicy) -> Result<(), String> {
        let valid = policy.valid();
        let next = if valid {
            policy
        } else {
            NativePrivacyPolicy::default()
        };
        if next.allowed && *self.policy.lock().map_err(|_| "privacy unavailable")? == next {
            return if valid {
                Ok(())
            } else {
                Err("invalid privacy authority".into())
            };
        }
        let epoch = self.invalidate(); // Cancel before acquiring the shared identity/policy locks.
        let owner = self.owner.lock().map_err(|_| "identity unavailable")?;
        let mut current = self.policy.lock().map_err(|_| "privacy unavailable")?;
        if self.epoch.load(Ordering::SeqCst) != epoch {
            return Err("privacy changed".into());
        }
        *current = next;
        let consent = if current.allowed && current.account_id == *owner {
            current.consent.as_ref()
        } else {
            None
        };
        self.spool
            .set_capture_authority(self.launch, owner.as_deref(), consent)
            .map_err(|_| "privacy persistence failed")?;
        if valid {
            Ok(())
        } else {
            Err("invalid privacy authority".into())
        }
    }
    fn auth(value: &str) -> Result<reqwest::header::HeaderValue, String> {
        if !value.starts_with("Bearer ") || value.len() > 8192 {
            return Err("invalid authorization".into());
        }
        value.parse().map_err(|_| "invalid authorization".into())
    }
    async fn principal(
        &self,
        config: &Configuration,
        auth: reqwest::header::HeaderValue,
    ) -> Result<String, String> {
        let response = self
            .client
            .get(
                config
                    .api
                    .join("auth/session?refresh=false")
                    .map_err(|_| "invalid API")?,
            )
            .header(reqwest::header::ORIGIN, "tauri://localhost")
            .header(reqwest::header::AUTHORIZATION, auth)
            .send()
            .await
            .map_err(|_| "identity verification failed")?;
        if !response.status().is_success() {
            return Err("identity verification failed".into());
        }
        let text = response
            .text()
            .await
            .map_err(|_| "identity verification failed")?;
        let json: serde_json::Value =
            serde_json::from_str(&text).map_err(|_| "identity verification failed")?;
        json.pointer("/principal/userId")
            .and_then(|x| x.as_str())
            .filter(|s| !s.is_empty() && s.len() <= 256)
            .map(str::to_owned)
            .ok_or_else(|| "identity verification failed".into())
    }
    pub async fn set_identity(&self, authorization: Option<String>) -> Result<(), String> {
        let epoch = self.invalidate();
        {
            let mut current = self.owner.lock().map_err(|_| "identity unavailable")?;
            if self.epoch.load(Ordering::SeqCst) != epoch {
                return Err("identity changed".into());
            }
            *current = None;
            self.spool
                .set_verified_owner(self.launch, None)
                .map_err(|_| "identity persistence failed")?;
        }
        let Some(authorization) = authorization else {
            return Ok(());
        };
        let config = self
            .config
            .as_ref()
            .ok_or("native crash delivery disabled")?;
        let owner = self.principal(config, Self::auth(&authorization)?).await?;
        if self.epoch.load(Ordering::SeqCst) != epoch {
            return Err("identity changed".into());
        }
        // Serialize this check/write with logout. Invalidation increments first,
        // so an older verification cannot restore an account after a switch.
        let mut current = self.owner.lock().map_err(|_| "identity unavailable")?;
        if self.epoch.load(Ordering::SeqCst) != epoch {
            return Err("identity changed".into());
        }
        let policy = self.policy.lock().map_err(|_| "privacy unavailable")?;
        let consent = if policy.allowed && policy.account_id.as_deref() == Some(owner.as_str()) {
            policy.consent.as_ref()
        } else {
            None
        };
        self.spool
            .set_verified_owner(self.launch, Some(&owner))
            .map_err(|_| "identity persistence failed")?;
        if consent.is_some() {
            self.spool
                .set_capture_authority(self.launch, Some(&owner), consent)
                .map_err(|_| "privacy persistence failed")?;
        }
        *current = Some(owner);
        Ok(())
    }
    pub fn health(&self) -> Result<crate::native_crash::Health, String> {
        self.spool
            .health_snapshot()
            .map_err(|_| "crash health unavailable".into())
    }
    pub fn pending(&self) -> Result<Vec<ReportMetadata>, String> {
        let owner = self
            .owner
            .lock()
            .map_err(|_| "identity unavailable")?
            .clone();
        let policy = self
            .policy
            .lock()
            .map_err(|_| "privacy unavailable")?
            .clone();
        match owner {
            Some(owner)
                if policy.allowed && policy.account_id.as_deref() == Some(owner.as_str()) =>
            {
                Ok(self
                    .spool
                    .pending(Some(&owner))
                    .map_err(|_| "crash catalog unavailable")?
                    .into_iter()
                    .filter(|report| report.consent.is_some() && report.consent == policy.consent)
                    .collect())
            }
            _ => Ok(Vec::new()),
        }
    }

    pub async fn upload(&self, event_id: &str, authorization: &str) -> Result<(), String> {
        let config = self
            .config
            .as_ref()
            .ok_or("native crash delivery disabled")?;
        let owner = self
            .owner
            .lock()
            .map_err(|_| "identity unavailable")?
            .clone()
            .ok_or("identity unavailable")?;
        let epoch = self.epoch.load(Ordering::SeqCst);
        let consent = {
            let policy = self.policy.lock().map_err(|_| "privacy unavailable")?;
            if !policy.allowed || policy.account_id.as_deref() != Some(owner.as_str()) {
                return Err("raw report sharing denied".into());
            }
            policy.consent.clone().ok_or("raw report sharing denied")?
        };
        let mut changes = self.changes.subscribe();
        let auth = Self::auth(authorization)?;
        if self.principal(config, auth.clone()).await? != owner || !self.current(epoch, &owner) {
            return Err("identity changed".into());
        }
        let (_lease, meta, bytes) = self
            .spool
            .begin_upload(event_id, &owner)
            .map_err(|_| "report unavailable")?;
        if meta.owner.as_deref() != Some(owner.as_str())
            || meta.consent.as_ref() != Some(&consent)
            || !self.current(epoch, &owner)
        {
            return Err("report lacks current capture authority".into());
        }
        let bytes = envelope_for_delivery(&bytes, &config.dsn, &meta.event_id)?;
        let transmitted_size = bytes.len() as u64;
        let attempt = format!("native:{}:{}", meta.event_id, uuid::Uuid::new_v4());
        let reservation = self.client.post(config.api.join("rpc/productAnalytics/reserve").map_err(|_| "invalid API")?)
            .header(reqwest::header::ORIGIN, "tauri://localhost")
            .header(reqwest::header::AUTHORIZATION, auth)
            .json(&serde_json::json!({"json":{"kind":"native-error","identity":attempt,"bytes":transmitted_size,"consent":consent}}))
            .send().await.map_err(|_| "reservation failed")?;
        if !reservation.status().is_success() {
            return Err("reservation failed".into());
        }
        let body: serde_json::Value =
            serde_json::from_str(&reservation.text().await.map_err(|_| "reservation failed")?)
                .map_err(|_| "reservation failed")?;
        let result = body.get("json").ok_or("reservation failed")?;
        let expires = result
            .get("expiresAt")
            .and_then(|v| v.as_str())
            .ok_or("reservation failed")?;
        let expiry =
            time::OffsetDateTime::parse(expires, &time::format_description::well_known::Rfc3339)
                .map_err(|_| "reservation failed")?;
        if result.get("allowed").and_then(|v| v.as_bool()) != Some(true)
            || expiry <= time::OffsetDateTime::now_utc()
            || !self.current(epoch, &owner)
        {
            return Err("reservation denied or identity changed".into());
        }
        let request = self
            .client
            .post(config.ingest.clone())
            .header(
                "X-Sentry-Auth",
                format!("Sentry sentry_version=7, sentry_key={}", config.key),
            )
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-sentry-envelope",
            )
            .body(bytes)
            .send();
        tokio::select! {
            biased;
            _ = changes.changed() => Err("identity changed".into()),
            response = request => {
                let response = response.map_err(|_| "delivery uncertain")?;
                if !response.status().is_success() || !self.current(epoch, &owner) { return Err("delivery not acknowledged".into()); }
                self.spool.acknowledge(&meta.event_id, &owner, meta.size).map_err(|_| "acknowledgment failed".into())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expanded_header_over_limit_is_rejected() {
        let id = "00000000-0000-4000-8000-000000000001";
        let mut envelope = format!("{{\"event_id\":\"{id}\"}}\n").into_bytes();
        envelope.resize(crate::native_crash::MAX_REPORT as usize, b'x');
        assert!(envelope_for_delivery(&envelope, "https://key@example.test/123", id).is_err());
    }
}
