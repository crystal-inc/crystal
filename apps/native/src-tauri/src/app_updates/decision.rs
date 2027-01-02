//! A channel revision orders publication decisions. The build sequence orders
//! packages, including several nightlies with the same numeric app version.
use std::collections::{BTreeMap, BTreeSet};

use base64::{engine::general_purpose::STANDARD, Engine};
use ring::signature::{UnparsedPublicKey, ED25519};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::Result;

const RELEASES: &str = "https://github.com/crystal-inc/crystal-releases";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Channel {
    #[default]
    Stable,
    Nightly,
}

impl Channel {
    pub fn name(self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::Nightly => "nightly",
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Build {
    pub build_id: String,
    pub build_number: u64,
    pub nightly_number: u64,
    pub build_date: String,
    pub version: Version,
}

impl Build {
    pub fn display(&self, channel: Channel) -> String {
        match channel {
            Channel::Stable => self.version.to_string(),
            Channel::Nightly => format!(
                "{}-nightly.{}.{}",
                self.version, self.build_date, self.nightly_number
            ),
        }
    }

    fn validate(&self) -> Result<()> {
        if self.build_id.is_empty()
            || !self.build_id.bytes().all(|c| c.is_ascii_digit())
            || self.build_number == 0
            || self.nightly_number == 0
            || self.nightly_number > self.build_number
            || !self.version.pre.is_empty()
            || !self.version.build.is_empty()
            || self.build_date.len() != 8
            || !self.build_date.bytes().all(|c| c.is_ascii_digit())
        {
            return Err("Invalid release identity".into());
        }
        Ok(())
    }
}

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
pub(super) struct Asset {
    pub url: String,
    pub signature: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Debug, Deserialize, Serialize)]
pub(super) struct Target {
    #[serde(flatten)]
    pub build: Build,
    pub platforms: BTreeMap<String, Asset>,
}

impl Target {
    pub fn platform() -> String {
        format!("darwin-{}", std::env::consts::ARCH)
    }

    pub fn asset(&self) -> Result<&Asset> {
        self.platforms
            .get(&Self::platform())
            .ok_or_else(|| "Missing platform".into())
    }

    pub fn manifest(&self) -> serde_json::Value {
        serde_json::json!({"version": self.build.version, "platforms": self.platforms})
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Decision {
    pub schema_version: u32,
    pub channel: Channel,
    pub revision: u64,
    pub issued_at: u64,
    pub expires_at: u64,
    pub target: Option<Target>,
    pub rollback_from: Vec<String>,
    pub switch_from: Vec<String>,
    pub blocked_builds: Vec<String>,
    pub minimum_version: Version,
}

#[derive(Debug, Default, Clone, Deserialize, Serialize)]
pub(super) struct Accepted {
    pub revision: u64,
    digest: String,
}

#[derive(Default, Clone, Serialize, Deserialize)]
pub(super) struct Record {
    pub selected: Channel,
    pub active: Channel,
    // Persist the intended build before the swap. Only acknowledge it after
    // launching that actual executable, even after an interrupted installation.
    pub activating: Option<(String, Channel)>,
    stable: Accepted,
    nightly: Accepted,
    // Both channels publish the same immutable build IDs, but notifications
    // can arrive separately. A stale sibling must never re-offer a known bad ID.
    #[serde(default)]
    revoked: BTreeSet<String>,
}

impl Record {
    pub fn accepted(&self, channel: Channel) -> &Accepted {
        match channel {
            Channel::Stable => &self.stable,
            Channel::Nightly => &self.nightly,
        }
    }

    pub fn acknowledge(&mut self, current: &Build) {
        if let Some((id, channel)) = self.activating.take() {
            if id == current.build_id {
                self.active = channel;
            }
        }
    }

    pub fn observe(
        &mut self,
        bytes: &[u8],
        key: &[u8],
        channel: Channel,
        now: u64,
    ) -> Result<Decision> {
        let (decision, accepted) =
            Decision::verified(bytes, key, channel, now, self.accepted(channel))?;
        self.revoked.extend(decision.blocked_builds.iter().cloned());
        match channel {
            Channel::Stable => self.stable = accepted,
            Channel::Nightly => self.nightly = accepted,
        }
        Ok(decision)
    }

    // While a voluntary downgrade is blocked the user has left the Nightly
    // stream. Only a signed emergency return can still come from that channel.
    pub fn action(&self, decision: &Decision, current: &Build) -> Action {
        if decision
            .target
            .as_ref()
            .is_some_and(|target| self.revoked.contains(&target.build.build_id))
        {
            return Action::Blocked;
        }
        if self.selected == decision.channel {
            return decision.action(current, self.active != self.selected);
        }
        if self.selected == Channel::Stable
            && self.active == Channel::Nightly
            && decision.channel == self.active
            && decision.revokes(current)
            && decision.action(current, false) == Action::Download
        {
            return Action::Download;
        }
        Action::Blocked
    }
}

#[derive(Debug, PartialEq)]
pub(super) enum Action {
    Current,
    Download,
    Blocked,
    Paused,
}

impl Decision {
    pub fn verified(
        json: &[u8],
        key: &[u8],
        channel: Channel,
        now: u64,
        previous: &Accepted,
    ) -> Result<(Self, Accepted)> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Envelope {
            decision: String,
            decision_signature: String,
        }
        let env: Envelope = serde_json::from_slice(json)?;
        let bytes = STANDARD.decode(env.decision)?;
        let signature = STANDARD.decode(env.decision_signature)?;
        UnparsedPublicKey::new(&ED25519, key)
            .verify(&bytes, &signature)
            .map_err(|_| "Invalid decision signature")?;
        let decision: Self = serde_json::from_slice(&bytes)?;
        let digest = hex::encode(Sha256::digest(&bytes));
        if decision.schema_version != 2
            || decision.channel != channel
            || decision.revision == 0
            || decision.revision < previous.revision
            || (decision.revision == previous.revision && digest != previous.digest)
            || decision.issued_at > now
            || decision.expires_at <= now
        {
            return Err("Stale or invalid channel decision".into());
        }
        // Only reconstruct Tauri metadata from the verified bytes. The envelope's
        // duplicate URL/version fields are never trusted for downloads or installs.
        if let Some(target) = &decision.target {
            target.build.validate()?;
            if target.build.version < decision.minimum_version
                || decision.blocked_builds.contains(&target.build.build_id)
            {
                return Err("Prohibited update target".into());
            }
            let asset = target.asset()?;
            let expected_url = format!(
                "{RELEASES}/releases/download/{}-{}/Crystal_{}_{}.app.tar.gz",
                channel.name(),
                target.build.build_id,
                target.build.version,
                Target::platform()
            );
            if asset.url != expected_url
                || asset.sha256.len() != 64
                || !asset.sha256.bytes().all(|c| c.is_ascii_hexdigit())
                || asset.size == 0
                || asset.signature.is_empty()
            {
                return Err("Invalid release artifact".into());
            }
        }
        let accepted = Accepted {
            revision: decision.revision,
            digest,
        };
        Ok((decision, accepted))
    }

    fn revokes(&self, current: &Build) -> bool {
        self.blocked_builds.contains(&current.build_id)
            && self.rollback_from.contains(&current.build_id)
    }

    pub fn action(&self, current: &Build, switching: bool) -> Action {
        let Some(target) = &self.target else {
            return Action::Paused;
        };
        let build = &target.build;
        if build == current {
            return Action::Current;
        }
        if build.build_id == current.build_id || build.build_number == current.build_number {
            return Action::Blocked;
        }
        let forward = build.version >= current.version && build.build_number > current.build_number;
        if forward
            || self.revokes(current)
            || (switching && self.switch_from.contains(&current.build_id))
        {
            Action::Download
        } else {
            Action::Blocked
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    fn build(number: u64, series: u64, patch: u64) -> Build {
        Build {
            build_id: (53000000000 + number).to_string(),
            build_date: "20270102".to_owned(),
            build_number: number,
            nightly_number: series,
            version: Version::new(1, 0, patch),
        }
    }

    fn offer(build: Build) -> Decision {
        let asset = Asset {
            url: format!(
                "{RELEASES}/releases/download/stable-{}/Crystal_{}_darwin-{}.app.tar.gz",
                build.build_id,
                build.version,
                std::env::consts::ARCH
            ),
            sha256: "ab".repeat(32),
            size: 5,
            signature: "fixture".to_owned(),
        };
        Decision {
            schema_version: 2,
            channel: Channel::Stable,
            revision: 7,
            issued_at: 10,
            expires_at: 20,
            target: Some(Target {
                build,
                platforms: BTreeMap::from([(format!("darwin-{}", std::env::consts::ARCH), asset)]),
            }),
            rollback_from: vec![],
            switch_from: vec![],
            blocked_builds: vec![],
            minimum_version: Version::new(1, 0, 0),
        }
    }

    #[test]
    fn waiting_for_stable_accepts_only_an_emergency_from_nightly() {
        let current = build(3, 2, 21);
        let mut record = Record::default();
        record.activating = Some((current.build_id.clone(), Channel::Nightly));
        record.acknowledge(&build(2, 1, 21));
        assert_eq!(record.active, Channel::Stable);
        assert!(record.activating.is_none());
        record.activating = Some((current.build_id.clone(), Channel::Nightly));
        record.acknowledge(&current);
        assert_eq!(record.active, Channel::Nightly);
        assert_eq!(record.selected, Channel::Stable);
        let mut ordinary = offer(build(4, 3, 21));
        ordinary.channel = Channel::Nightly;
        assert_eq!(record.action(&ordinary, &current), Action::Blocked);
        let mut back = offer(build(2, 1, 21));
        back.channel = Channel::Nightly;
        back.switch_from.push(current.build_id.clone());
        assert_eq!(record.action(&back, &current), Action::Blocked);
        back.blocked_builds.push(current.build_id.clone());
        back.rollback_from.push(current.build_id.clone());
        assert_eq!(record.action(&back, &current), Action::Download);
        assert_eq!(
            record.action(&offer(current.clone()), &current),
            Action::Current
        );
    }

    fn sign(decision: &Decision, key: &Ed25519KeyPair) -> Vec<u8> {
        let bytes = serde_json::to_vec(decision).unwrap();
        serde_json::to_vec(&serde_json::json!({
            "decision":STANDARD.encode(&bytes),
            "decisionSignature":STANDARD.encode(key.sign(&bytes).as_ref()),
        }))
        .unwrap()
    }

    #[test]
    fn label_resets_for_a_new_base_while_build_order_keeps_increasing() {
        let mut a = build(41, 3, 20);
        let mut b = build(42, 1, 21);
        b.build_date = "20270103".into();
        assert_eq!(a.display(Channel::Nightly), "1.0.20-nightly.20270102.3");
        assert_eq!(a.display(Channel::Stable), "1.0.20");
        assert_eq!(b.display(Channel::Nightly), "1.0.21-nightly.20270103.1");
        assert_eq!(offer(b).action(&a, false), Action::Download);
        assert_eq!(offer(a.clone()).action(&a, true), Action::Current);
        let next = offer(build(42, 4, 20));
        assert_eq!(next.action(&a, false), Action::Download);
        a.build_id = "53000000042".into();
        assert_eq!(next.action(&a, false), Action::Blocked);
    }

    #[test]
    fn moving_back_needs_a_tested_pair_and_a_switch_or_revocation() {
        let a = build(1, 1, 20);
        let b = build(2, 1, 21);
        let mut rollback = offer(a.clone());
        assert_eq!(rollback.action(&b, false), Action::Blocked);
        assert_eq!(rollback.action(&b, true), Action::Blocked);
        rollback.switch_from.push(b.build_id.clone());
        assert_eq!(rollback.action(&b, true), Action::Download);
        assert_eq!(rollback.action(&b, false), Action::Blocked);
        rollback.rollback_from.push(b.build_id.clone());
        assert_eq!(rollback.action(&b, false), Action::Blocked);
        rollback.blocked_builds.push(b.build_id.clone());
        assert_eq!(rollback.action(&b, false), Action::Download);
        assert_eq!(rollback.action(&a, false), Action::Current);
        assert_eq!(rollback.action(&build(3, 2, 21), false), Action::Blocked);
        rollback.target = None;
        assert_eq!(rollback.action(&b, false), Action::Paused);
    }

    #[test]
    fn rejects_a_validly_signed_offer_for_the_wrong_source_architecture_or_tag() {
        let key = Ed25519KeyPair::from_seed_unchecked(&[3; 32]).unwrap();
        let mut decision = offer(build(1, 1, 20));
        let asset = decision.target.as_ref().unwrap().asset().unwrap();
        let url = asset.url.clone();
        let forbidden = "https://example.invalid";
        let other = if std::env::consts::ARCH == "aarch64" {
            "x86_64"
        } else {
            "aarch64"
        };
        for wrong in [
            url.replace(RELEASES, forbidden),
            url.replace(RELEASES, "http://127.0.0.1:47833"),
            format!("{url}?redirect=true"),
            url.replace(std::env::consts::ARCH, other),
            url.replace("stable-", "nightly-"),
        ] {
            decision
                .target
                .as_mut()
                .unwrap()
                .platforms
                .values_mut()
                .next()
                .unwrap()
                .url = wrong;
            assert!(Decision::verified(
                &sign(&decision, &key),
                key.public_key().as_ref(),
                Channel::Stable,
                15,
                &Accepted::default()
            )
            .is_err());
        }
    }

    #[test]
    fn a_stop_seen_after_download_survives_restart_and_a_stale_sibling_channel() {
        let key = Ed25519KeyPair::from_seed_unchecked(&[4; 32]).unwrap();
        let public = key.public_key().as_ref();
        let current = build(1, 1, 20);
        let b = build(2, 1, 21);
        let offered = offer(b.clone());
        let mut record = Record::default();
        let first = sign(&offered, &key);
        record.observe(&first, public, Channel::Stable, 13).unwrap();
        assert_eq!(record.action(&offered, &current), Action::Download);
        let mut stop = offer(b.clone());
        stop.target = None;
        stop.blocked_builds.push(b.build_id.clone());
        stop.revision += 1;
        let latest = record
            .observe(&sign(&stop, &key), public, Channel::Stable, 14)
            .unwrap();
        assert_ne!(latest.revision, offered.revision);
        let mut restored: Record =
            serde_json::from_slice(&serde_json::to_vec(&record).unwrap()).unwrap();
        assert!(
            restored
                .observe(&first, public, Channel::Stable, 15)
                .is_err(),
            "stale offer replayed after relaunch"
        );
        restored.selected = Channel::Nightly;
        let mut sibling = offer(b);
        sibling.channel = Channel::Nightly;
        assert_eq!(restored.action(&sibling, &current), Action::Blocked);
        assert_eq!(
            restored.action(
                &Decision {
                    channel: Channel::Nightly,
                    ..offer(build(3, 1, 22))
                },
                &current
            ),
            Action::Download
        );
    }

    #[test]
    fn decisions_are_bound_to_authority_channel_time_revision_and_safe_target() {
        let key = Ed25519KeyPair::from_seed_unchecked(&[7; 32]).unwrap();
        let public = key.public_key().as_ref();
        let mut decision = offer(build(1, 1, 20));
        let current = sign(&decision, &key);
        let (_, accepted) =
            Decision::verified(&current, public, Channel::Stable, 15, &Accepted::default())
                .unwrap();
        assert!(Decision::verified(&current, public, Channel::Stable, 16, &accepted).is_ok());
        assert!(Decision::verified(&current, &[0; 32], Channel::Stable, 15, &accepted).is_err());
        assert!(Decision::verified(&current, public, Channel::Nightly, 15, &accepted).is_err());
        for time in [9, 20] {
            assert!(
                Decision::verified(&current, public, Channel::Stable, time, &accepted).is_err()
            );
        }
        for revision in [6, 7] {
            decision.revision = revision;
            decision.expires_at = 21;
            assert!(Decision::verified(
                &sign(&decision, &key),
                public,
                Channel::Stable,
                15,
                &accepted
            )
            .is_err());
        }
        decision.revision = 8;
        decision.minimum_version = Version::new(1, 0, 21);
        assert!(Decision::verified(
            &sign(&decision, &key),
            public,
            Channel::Stable,
            15,
            &accepted
        )
        .is_err());
        decision.minimum_version = Version::new(1, 0, 0);
        decision.blocked_builds.push(build(1, 1, 20).build_id);
        assert!(Decision::verified(
            &sign(&decision, &key),
            public,
            Channel::Stable,
            15,
            &accepted
        )
        .is_err());
        decision.target = None;
        let (stop, revision) = Decision::verified(
            &sign(&decision, &key),
            public,
            Channel::Stable,
            15,
            &accepted,
        )
        .unwrap();
        assert_eq!(stop.action(&build(1, 1, 20), false), Action::Paused);
        assert!(Decision::verified(&current, public, Channel::Stable, 15, &revision).is_err());
    }
}
