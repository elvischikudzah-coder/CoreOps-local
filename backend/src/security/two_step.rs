//! Two-step sign-in: six-digit codes from an authenticator app (TOTP, RFC 6238: SHA-1, 30 seconds),
//! and one-time recovery codes. Secrets are sealed in the database (infra/crypt.rs).

use ring::hmac;

const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

pub fn base32(data: &[u8]) -> String {
    let (mut out, mut buf, mut bits) = (String::new(), 0u32, 0);
    for b in data {
        buf = (buf << 8) | *b as u32;
        bits += 8;
        while bits >= 5 { bits -= 5; out.push(ALPHABET[(buf >> bits) as usize & 31] as char); }
        buf &= (1 << bits) - 1;
    }
    if bits > 0 { out.push(ALPHABET[(buf << (5 - bits)) as usize & 31] as char); }
    out
}

fn unbase32(s: &str) -> Option<Vec<u8>> {
    let (mut out, mut buf, mut bits) = (vec![], 0u32, 0);
    for c in s.bytes() {
        buf = (buf << 5) | ALPHABET.iter().position(|a| *a == c)? as u32;
        bits += 5;
        if bits >= 8 { bits -= 8; out.push((buf >> bits) as u8); buf &= (1 << bits) - 1; }
    }
    Some(out)
}

/// A new 160-bit secret, as the base32 text authenticator apps use.
pub fn new_secret() -> String {
    use rand::RngCore;
    let mut b = [0u8; 20];
    rand::thread_rng().fill_bytes(&mut b);
    base32(&b)
}

fn code_at(key: &[u8], step: u64) -> String {
    let tag = hmac::sign(&hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, key), &step.to_be_bytes());
    let t = tag.as_ref();
    let o = (t[19] & 15) as usize;
    let n = u32::from_be_bytes([t[o] & 0x7f, t[o + 1], t[o + 2], t[o + 3]]) % 1_000_000;
    format!("{n:06}")
}

/// The 30-second step `code` belongs to, if it is right now (or one step early or late, for phones
/// whose clock is slightly off). None for a wrong code, and for a missing or damaged secret.
pub fn step_of(secret: &str, code: &str, unix: i64) -> Option<i64> {
    let key = unbase32(secret).filter(|k| k.len() >= 16)?;
    let now = unix / 30;
    [now, now - 1, now + 1].into_iter().find(|s| code_at(&key, *s as u64) == code)
}

#[cfg(test)]
pub fn code_now(secret: &str) -> String {
    code_at(&unbase32(secret).unwrap(), (chrono::Utc::now().timestamp() / 30) as u64)
}

/// What the authenticator app scans.
pub fn uri(email: &str, secret: &str) -> String {
    let label: String = email.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
    format!("otpauth://totp/Vantora:{label}?secret={secret}&issuer=Vantora")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_match_the_standard() {
        // RFC 6238, appendix B (last six digits).
        let key = b"12345678901234567890";
        for (t, code) in [(59u64, "287082"), (1111111109, "081804"), (1234567890, "005924"), (20000000000, "353130")] {
            assert_eq!(code_at(key, t / 30), code);
        }
        assert_eq!(base32(key), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assert_eq!(unbase32(&base32(key)).unwrap(), key);
    }

    #[test]
    fn wrong_old_and_unreadable_are_refused() {
        let s = base32(b"12345678901234567890");
        assert_eq!(step_of(&s, "287082", 59), Some(1));
        assert_eq!(step_of(&s, "287082", 59 + 30), Some(1), "one step late is fine");
        assert_eq!(step_of(&s, "287082", 59 + 90), None);
        // A secret that can't be opened must never mean "any code from an empty key works".
        assert_eq!(step_of("", &code_at(b"", 1), 59), None);
    }
}
