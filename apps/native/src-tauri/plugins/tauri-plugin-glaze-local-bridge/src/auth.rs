//! Who is allowed to talk to the bridge.
//!
//! A WebSocket is not subject to same-origin policy, so an unauthenticated local
//! port is reachable by any website the user happens to be visiting. `Origin` is
//! no help: a plugin iframe presents `null`, and `null` is what ANY sandboxed
//! iframe on ANY page presents — it cannot distinguish us from an attacker, so
//! it is a logging signal here and never a gate.
//!
//! What actually gates: a short-lived, one-time pairing code shown in Crystal and
//! typed into the client, exchanged for a per-pairing session token. Nothing is
//! upgraded to a WebSocket until one of the two checks out.

use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

use rand::Rng;

/// How long a pairing code the user has to read and retype stays valid.
pub const PAIRING_CODE_TTL: Duration = Duration::from_secs(120);

/// Unambiguous when read off a screen: no `0`/`O`, no `1`/`I`.
const CODE_ALPHABET: &[u8] = b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_LENGTH: usize = 6;
const TOKEN_BYTES: usize = 16;

/// The outcome of a successful handshake.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Authenticated {
    /// A one-time code was redeemed. The client is told this token so it can
    /// store it and reconnect later without a new code.
    Paired { session_token: String },
    /// A session token from an earlier pairing was presented.
    Resumed { session_token: String },
}

impl Authenticated {
    pub fn session_token(&self) -> &str {
        match self {
            Self::Paired { session_token } | Self::Resumed { session_token } => session_token,
        }
    }

    pub fn resumed(&self) -> bool {
        matches!(self, Self::Resumed { .. })
    }
}

#[derive(Default)]
pub struct PairingAuthority {
    /// Live pairing codes and the moment each stops being accepted.
    codes: HashMap<String, Instant>,
    tokens: HashSet<String>,
}

impl PairingAuthority {
    /// Mint a code for the user to read out, and return it.
    pub fn issue_code(&mut self, now: Instant) -> String {
        self.expire(now);
        let mut rng = rand::rng();
        let code: String = (0..CODE_LENGTH)
            .map(|_| CODE_ALPHABET[rng.random_range(0..CODE_ALPHABET.len())] as char)
            .collect();
        self.codes.insert(code.clone(), now + PAIRING_CODE_TTL);
        code
    }

    /// Check one presented key. `None` is a refusal, and the caller must not
    /// upgrade the connection.
    pub fn authenticate(&mut self, key: &str, now: Instant) -> Option<Authenticated> {
        self.expire(now);

        if self.tokens.contains(key) {
            return Some(Authenticated::Resumed {
                session_token: key.to_owned(),
            });
        }

        // One-time: redeeming a code removes it, so a code observed over the
        // user's shoulder is worthless the moment it has been used.
        self.codes.remove(key)?;
        let session_token = random_token();
        self.tokens.insert(session_token.clone());
        Some(Authenticated::Paired { session_token })
    }

    /// Forget every pairing. Called when the bridge stops, so a token cannot
    /// outlive the listener that issued it.
    pub fn clear(&mut self) {
        self.codes.clear();
        self.tokens.clear();
    }

    fn expire(&mut self, now: Instant) {
        self.codes.retain(|_, expires_at| *expires_at > now);
    }
}

fn random_token() -> String {
    let mut rng = rand::rng();
    let bytes: [u8; TOKEN_BYTES] = rng.random();
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_a_connection_carrying_no_known_key() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();

        assert_eq!(authority.authenticate("", now), None);
        assert_eq!(authority.authenticate("not-a-token", now), None);
        assert_eq!(authority.authenticate("ABCDEF", now), None);
    }

    #[test]
    fn redeems_a_pairing_code_exactly_once() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();
        let code = authority.issue_code(now);

        let first = authority.authenticate(&code, now).expect("code is accepted");
        assert!(matches!(first, Authenticated::Paired { .. }));
        assert!(!first.resumed());

        assert_eq!(authority.authenticate(&code, now), None, "a redeemed code is spent");
    }

    #[test]
    fn accepts_the_minted_token_again_and_reports_it_as_a_resume() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();
        let code = authority.issue_code(now);
        let token = authority
            .authenticate(&code, now)
            .expect("code is accepted")
            .session_token()
            .to_owned();

        let resumed = authority
            .authenticate(&token, now + Duration::from_secs(3600))
            .expect("a session token does not expire with its code");
        assert_eq!(
            resumed,
            Authenticated::Resumed {
                session_token: token
            }
        );
    }

    #[test]
    fn refuses_a_pairing_code_past_its_lifetime() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();
        let code = authority.issue_code(now);

        assert_eq!(authority.authenticate(&code, now + PAIRING_CODE_TTL + Duration::from_secs(1)), None);
    }

    #[test]
    fn issues_codes_from_an_unambiguous_alphabet() {
        let mut authority = PairingAuthority::default();
        let code = authority.issue_code(Instant::now());

        assert_eq!(code.len(), CODE_LENGTH);
        assert!(code.bytes().all(|byte| CODE_ALPHABET.contains(&byte)), "code was {code}");
    }

    #[test]
    fn stopping_the_bridge_invalidates_every_pairing() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();
        let code = authority.issue_code(now);
        let token = authority
            .authenticate(&code, now)
            .expect("code is accepted")
            .session_token()
            .to_owned();

        authority.clear();

        assert_eq!(authority.authenticate(&token, now), None);
    }
}
