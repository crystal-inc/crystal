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
//!
//! Neither gate is a guessing contest. A code has to be short enough to read off
//! one screen and type into another, which is a small keyspace by construction,
//! so the window that accepts one COUNTS the guesses it is asked to check and
//! burns the code when they run out — see `MAX_CODE_GUESSES_PER_WINDOW`. Without
//! that, the only thing standing between a page the user happens to have open
//! and the document is how fast it can dial a loopback port.

use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

use rand::Rng;

/// How long a pairing code the user has to read and retype stays valid.
pub const PAIRING_CODE_TTL: Duration = Duration::from_secs(120);

/// How many guesses that could have BEEN the live code one pairing window
/// tolerates before every code in it is burned.
///
/// The number is a usability number rather than a security one, and that is the
/// whole argument for choosing it. A window holds one code out of
/// 32⁶ ≈ 1.07 × 10⁹, so a cap of `n` bounds the chance of guessing it at
/// `n / 1.07 × 10⁹`: five leaves one chance in 214 million, and any cap between
/// three and fifty leaves fewer than one in twenty million. The exponent does
/// the work. The cap only has to stop an attacker spending the whole window, and
/// every small number does that equally well — so the number is chosen for the
/// person typing rather than for the person guessing.
///
/// Five is generous for that person, because what costs a guess is narrower than
/// "a wrong attempt". Only a key that could have been a code counts at all (see
/// `could_be_a_pairing_code`), and the panel carrying the code trims it,
/// upper-cases it and stops at six characters — so a lowercase entry, a short
/// one, or an `O` typed where the alphabet has no `O` is refused without costing
/// anything, and those are the mistakes people actually make reading off a
/// screen. To spend one unit a person has to type six characters that spell a
/// DIFFERENT valid code, and to burn the window they have to do it five times
/// inside two minutes. That is not mistyping; that is reading the wrong screen,
/// and it costs one press of the button that issues a new code.
pub const MAX_CODE_GUESSES_PER_WINDOW: u32 = 5;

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

/// A pairing window whose guesses ran out, and what the burn cost.
///
/// Carried out to the frontend so Crystal can SAY that a code was cancelled. A
/// user whose window was attacked otherwise experiences nothing but a code that
/// stopped working for no reason they can see, which is the one outcome a gate
/// like this must never produce.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BurnedPairing {
    /// How many live codes the burn took — one, unless the user asked for
    /// several without using them.
    pub codes_burned: usize,
    /// How many code-shaped guesses this window was asked to check.
    pub guesses: u32,
}

/// Why a presented key was refused.
///
/// Named rather than empty, because a burned code and an unknown one are the
/// same 401 to the caller and must not be the same thing to Crystal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// The key is neither a live code nor a known session token.
    Unknown,
    /// The key was refused AND was the guess that spent the window: every code
    /// that was live is gone, and Crystal must issue a new one.
    CodesBurned(BurnedPairing),
}

#[derive(Default)]
pub struct PairingAuthority {
    /// Live pairing codes and the moment each stops being accepted.
    codes: HashMap<String, Instant>,
    /// Tokens minted for pairings that completed. No guess budget guards these,
    /// and that is a decision rather than an omission.
    ///
    /// A token is 128 bits from a cryptographic generator, so guessing one is
    /// not something a counter can improve on — at a billion attempts a second
    /// the search still outlasts the universe. What a counter WOULD add is a way
    /// to end an established pairing from outside it: any local page could send
    /// noise until the budget was spent and unpair a client that did nothing
    /// wrong. That trades an infeasible attack for a trivial one, so the
    /// exponent is left to do the work here.
    ///
    /// A wrong token is still refused and still named. It simply cannot spend
    /// the CODE's budget, which is what `could_be_a_pairing_code` decides.
    tokens: HashSet<String>,
    /// Guesses that could have been a code, since the newest code was issued.
    ///
    /// One counter for the whole authority, deliberately. Every connection
    /// checks its key through this one lock, so opening a hundred sockets buys
    /// a hundredth of the budget each rather than a budget each — the only
    /// shape that survives an attacker who may dial as often as they like.
    ///
    /// The two alternatives are worth naming because both look plausible and
    /// neither works. Per-connection is worthless twice over: the gate sits in
    /// the handshake, so a connection makes exactly one attempt and a counter
    /// on it can never reach a second; and a page may open as many connections
    /// as it likes. Per-peer is worthless because the bridge binds loopback —
    /// every peer is `127.0.0.1` or `::1`, so the attacker's address is the
    /// user's own and there is nothing there to tell them apart.
    code_guesses: u32,
}

impl PairingAuthority {
    /// Mint a code for the user to read out, and return it.
    ///
    /// Issuing opens a new window, so the guess counter starts again. That is
    /// what keeps a burn recoverable — a code an attacker burned costs the user
    /// one press of this button — and it is safe to reset here because nothing
    /// but a person asking Crystal for a code can reach this call.
    ///
    /// Issuing does not cancel a code that is still live, so a user who presses
    /// twice holds two. The budget covers them together rather than each in
    /// turn, because a guess is checked against every live code and a burn takes
    /// all of them: `k` presses give an attacker at most `k` budgets against `k`
    /// codes, so the odds go as `k² · n / 32⁶` rather than `n / 32⁶`. At any
    /// number of presses a person actually makes that is still far below one in
    /// a million, which is why nothing here cancels the older code — doing so
    /// would be a change to what the user sees, decided for a rounding error.
    pub fn issue_code(&mut self, now: Instant) -> String {
        self.expire(now);
        self.code_guesses = 0;
        let mut rng = rand::rng();
        let code: String = (0..CODE_LENGTH)
            .map(|_| CODE_ALPHABET[rng.random_range(0..CODE_ALPHABET.len())] as char)
            .collect();
        self.codes.insert(code.clone(), now + PAIRING_CODE_TTL);
        code
    }

    /// Check one presented key. `Err` is a refusal, and the caller must not
    /// upgrade the connection.
    pub fn authenticate(&mut self, key: &str, now: Instant) -> Result<Authenticated, Refusal> {
        self.expire(now);

        if self.tokens.contains(key) {
            return Ok(Authenticated::Resumed {
                session_token: key.to_owned(),
            });
        }

        // One-time: redeeming a code removes it, so a code observed over the
        // user's shoulder is worthless the moment it has been used.
        if self.codes.remove(key).is_some() {
            let session_token = random_token();
            self.tokens.insert(session_token.clone());
            return Ok(Authenticated::Paired { session_token });
        }

        Err(self.record_miss(key))
    }

    /// Count a key that matched nothing, and burn the window if that was the
    /// last guess it had.
    ///
    /// Burning is preferred to sleeping the caller. A delay is a race an
    /// attacker widens simply by dialling in parallel, and a listener that
    /// sleeps is a listener the same page can hold shut — so a delay trades a
    /// guessing attack for a denial-of-service one. A cap that ends the window
    /// is a bounded promise instead, and no amount of concurrency changes it.
    ///
    /// Burning has a denial of service of its own and it is accepted knowingly:
    /// a page that can reach the port can end every window the user opens, five
    /// guesses at a time. What makes that the better trade is that it is LOUD —
    /// each burn is reported, so the user is told their pairing is being
    /// attacked — where the alternative is a silent compromise the user is never
    /// told about at all. A stopped bridge ends it; a delay would not.
    ///
    /// Only a key that COULD have been a live code spends the budget. That is
    /// not leniency: an attacker with any chance at all must send keys of
    /// exactly this shape, so nothing that could ever succeed goes uncounted.
    /// What the narrowing buys is that noise cannot cost the user their pairing
    /// — the client presents a stored session token once before falling back to
    /// asking for a code, and a token Crystal has forgotten must not be able to
    /// burn the code the user is about to type.
    fn record_miss(&mut self, key: &str) -> Refusal {
        if !could_be_a_pairing_code(key) {
            return Refusal::Unknown;
        }

        self.code_guesses = self.code_guesses.saturating_add(1);

        // Nothing live to burn: either this window was already spent, or nobody
        // is pairing and this is a stranger knocking at the port. Both get the
        // ordinary answer, which is also what reports the burn exactly once —
        // at the guess that caused it, and never again afterwards.
        if self.code_guesses < MAX_CODE_GUESSES_PER_WINDOW || self.codes.is_empty() {
            return Refusal::Unknown;
        }

        let burned = BurnedPairing {
            codes_burned: self.codes.len(),
            guesses: self.code_guesses,
        };
        self.codes.clear();
        Refusal::CodesBurned(burned)
    }

    /// Forget every pairing. Called when the bridge stops, so a token cannot
    /// outlive the listener that issued it.
    pub fn clear(&mut self) {
        self.codes.clear();
        self.tokens.clear();
        self.code_guesses = 0;
    }

    fn expire(&mut self, now: Instant) {
        self.codes.retain(|_, expires_at| *expires_at > now);
    }
}

/// Whether a presented key could have BEEN one of the codes this authority
/// mints: the right length, drawn from the right alphabet.
///
/// Byte length is the right measure even though `CODE_LENGTH` counts characters,
/// because the alphabet is ASCII — a key carrying a multi-byte character fails
/// the alphabet test whatever its character count, so the two can never disagree
/// on an accepted key.
fn could_be_a_pairing_code(key: &str) -> bool {
    key.len() == CODE_LENGTH && key.bytes().all(|byte| CODE_ALPHABET.contains(&byte))
}

/// Code-shaped keys that are not `avoid`, in a fixed order, for driving the
/// guess budget.
///
/// Every one is exactly what an attacker would have to send — right length,
/// right alphabet — so a test built on them spends real budget rather than being
/// waved through by `could_be_a_pairing_code`. It lives beside the alphabet it
/// draws from, and is shared by this module's tests and the server's, because
/// two copies of "what a guess looks like" would be two things to keep in step
/// with one constant.
#[cfg(test)]
pub(crate) fn wrong_codes(count: usize, avoid: &str) -> Vec<String> {
    let candidates: Vec<String> = CODE_ALPHABET
        .iter()
        .map(|last| format!("AAAAA{}", *last as char))
        .filter(|candidate| candidate != avoid)
        .take(count)
        .collect();
    // A helper that quietly handed back fewer guesses than it was asked for
    // would make a budget test pass without ever reaching the budget.
    assert_eq!(candidates.len(), count, "the alphabet ran out of wrong codes");
    candidates
}

fn random_token() -> String {
    let mut rng = rand::rng();
    let bytes: [u8; TOKEN_BYTES] = rng.random();
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Spend `count` guesses and hand back what the last one was refused with,
    /// asserting that every one of them was in fact refused.
    fn guess_wrongly(authority: &mut PairingAuthority, count: usize, avoid: &str, now: Instant) -> Refusal {
        let mut last = Refusal::Unknown;
        for candidate in wrong_codes(count, avoid) {
            last = authority
                .authenticate(&candidate, now)
                .expect_err("a wrong code is refused");
        }
        last
    }

    #[test]
    fn refuses_a_connection_carrying_no_known_key() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();

        assert_eq!(authority.authenticate("", now), Err(Refusal::Unknown));
        assert_eq!(authority.authenticate("not-a-token", now), Err(Refusal::Unknown));
        assert_eq!(authority.authenticate("ABCDEF", now), Err(Refusal::Unknown));
    }

    #[test]
    fn redeems_a_pairing_code_exactly_once() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();
        let code = authority.issue_code(now);

        let first = authority.authenticate(&code, now).expect("code is accepted");
        assert!(matches!(first, Authenticated::Paired { .. }));
        assert!(!first.resumed());

        assert_eq!(
            authority.authenticate(&code, now),
            Err(Refusal::Unknown),
            "a redeemed code is spent"
        );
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

        assert_eq!(
            authority.authenticate(&code, now + PAIRING_CODE_TTL + Duration::from_secs(1)),
            Err(Refusal::Unknown)
        );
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

        assert_eq!(authority.authenticate(&token, now), Err(Refusal::Unknown));
    }

    /// The limit is DRIVEN here rather than asserted: the correct code is
    /// presented after the budget is spent, and it has to be refused. Take the
    /// cap away and this is the test that fails, because the brute force ends
    /// with the pairing in the attacker's hands.
    #[test]
    fn burns_every_live_code_once_the_window_runs_out_of_guesses() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();
        let code = authority.issue_code(now);

        let last = guess_wrongly(
            &mut authority,
            MAX_CODE_GUESSES_PER_WINDOW as usize,
            &code,
            now,
        );

        // The outcome of the brute force comes first deliberately. It is the
        // claim worth failing on: take the cap away and this line is where the
        // test stops, with the run having ended in the attacker's hands rather
        // than with a counter that merely failed to exist.
        assert_eq!(
            authority.authenticate(&code, now),
            Err(Refusal::Unknown),
            "the real code must be worthless once the window has been burned"
        );
        // And the guess that spent the window says so, and says what it cost.
        assert_eq!(
            last,
            Refusal::CodesBurned(BurnedPairing {
                codes_burned: 1,
                guesses: MAX_CODE_GUESSES_PER_WINDOW,
            })
        );
    }

    /// A person who mistypes is not locked out of their own pairing: the budget
    /// tolerates every guess up to the last one, and the code still works.
    #[test]
    fn a_code_survives_every_mistype_short_of_the_cap() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();
        let code = authority.issue_code(now);

        let last = guess_wrongly(
            &mut authority,
            MAX_CODE_GUESSES_PER_WINDOW as usize - 1,
            &code,
            now,
        );

        assert_eq!(last, Refusal::Unknown, "nothing is burned before the cap");
        assert!(
            authority.authenticate(&code, now).is_ok(),
            "a code must survive the mistypes a person actually makes"
        );
    }

    /// A key that could never have matched a code cannot cost the user one. The
    /// stale session token the client presents before it falls back to the code
    /// field is exactly this case, and so is every short or lowercase entry.
    #[test]
    fn a_key_that_could_never_have_been_a_code_does_not_spend_the_window() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();
        let code = authority.issue_code(now);

        for _ in 0..MAX_CODE_GUESSES_PER_WINDOW * 20 {
            for key in [
                "",
                "AAAAA",                            // too short to be a code
                "AAAAAAA",                          // too long
                "aaaaaa",                           // the alphabet is upper-case
                "AAAAA0",                           // `0` is not in the alphabet
                "AAAAA1",                           // nor is `1`
                "0123456789abcdef0123456789abcdef", // a session token Crystal forgot
            ] {
                assert_eq!(authority.authenticate(key, now), Err(Refusal::Unknown));
            }
        }

        assert!(
            authority.authenticate(&code, now).is_ok(),
            "noise that could never have matched must not burn a live code"
        );
    }

    /// Issuing is how a user recovers from a burn, so it has to open a genuinely
    /// new window rather than hand back a code that is already spent.
    #[test]
    fn issuing_a_code_opens_a_new_window() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();
        let burned = authority.issue_code(now);
        guess_wrongly(
            &mut authority,
            MAX_CODE_GUESSES_PER_WINDOW as usize,
            &burned,
            now,
        );

        let fresh = authority.issue_code(now);

        assert_ne!(fresh, burned, "a new window is not the old code again");
        // The mistype has to come BEFORE the correct entry, because redeeming a
        // code never reaches the counter at all. A test that only redeemed the
        // fresh code would pass with the reset deleted, which is exactly what it
        // did until a mutation said so.
        assert_eq!(
            guess_wrongly(&mut authority, 1, &fresh, now),
            Refusal::Unknown,
            "a freshly issued code must not inherit the previous window's spent budget"
        );
        assert!(
            authority.authenticate(&fresh, now).is_ok(),
            "a user whose window was attacked must be able to pair on the next code"
        );
    }

    /// The counter must not become a way to end somebody else's pairing. A
    /// stranger who burns the code window still cannot touch the token that an
    /// established client reconnects with.
    #[test]
    fn burning_a_window_leaves_an_established_pairing_alone() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();
        let paired = authority.issue_code(now);
        let token = authority
            .authenticate(&paired, now)
            .expect("code is accepted")
            .session_token()
            .to_owned();

        let attacked = authority.issue_code(now);
        guess_wrongly(
            &mut authority,
            MAX_CODE_GUESSES_PER_WINDOW as usize,
            &attacked,
            now,
        );

        assert_eq!(
            authority.authenticate(&token, now),
            Ok(Authenticated::Resumed {
                session_token: token.clone()
            }),
            "a burned window must not unpair a client that did nothing"
        );
    }

    /// The burn is news exactly once. Reporting it on every later guess would
    /// let an attacker who keeps knocking fill Crystal with alarms about a code
    /// that has already been gone for a minute.
    #[test]
    fn reports_a_burn_once_and_answers_ordinarily_afterwards() {
        let mut authority = PairingAuthority::default();
        let now = Instant::now();
        let code = authority.issue_code(now);
        guess_wrongly(
            &mut authority,
            MAX_CODE_GUESSES_PER_WINDOW as usize,
            &code,
            now,
        );

        let after = guess_wrongly(&mut authority, 1, &code, now);

        assert_eq!(after, Refusal::Unknown);
    }
}
