//! Encryption at rest: AES-256-GCM with the key in VANTORA_DATA_KEY (32 bytes, base64), kept in
//! the .env file, outside the data it protects.
//!
//! * Stored files (receipt photos, documents, profile pictures): every file is sealed before it is
//!   written to the folder or to Cloudflare R2, and opened when read. Each file gets its own random
//!   nonce; the authentication tag means a changed file is refused, never served.
//! * Secrets kept in the database (e.g. the kitchen's Microsoft 365 client secret) are sealed as text
//!   ("enc1:" + base64).
//!
//! Files and secrets written before encryption was turned on are still read as they are, and are
//! sealed in the background at start-up. Without the key nothing can be read back, so the key must
//! be backed up with the database.

use std::sync::OnceLock;

use base64::{Engine, engine::general_purpose::STANDARD as B64};
use ring::{
    aead::{AES_256_GCM, Aad, LessSafeKey, NONCE_LEN, Nonce, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};

/// The first bytes of a sealed file. Never the start of a JPEG, PNG, PDF or WebP.
const MAGIC: &[u8] = b"VNTENC1\0";
const TEXT: &str = "enc1:";

pub struct Cipher(LessSafeKey);

impl Cipher {
    pub fn new(key: &[u8]) -> anyhow::Result<Self> {
        anyhow::ensure!(key.len() == 32, "VANTORA_DATA_KEY must be 32 bytes (base64)");
        Ok(Cipher(LessSafeKey::new(UnboundKey::new(&AES_256_GCM, key).map_err(|_| anyhow::anyhow!("bad key"))?)))
    }

    pub fn from_base64(b64: &str) -> anyhow::Result<Self> {
        Self::new(&B64.decode(b64.trim())?)
    }

    pub fn seal(&self, plain: &[u8]) -> Vec<u8> {
        let mut nonce = [0u8; NONCE_LEN];
        SystemRandom::new().fill(&mut nonce).expect("system random");
        let mut buf = plain.to_vec();
        self.0.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(MAGIC), &mut buf).expect("seal");
        [MAGIC, &nonce, &buf].concat()
    }

    /// Opens a sealed file; anything else (written before encryption) is returned as it is.
    pub fn open(&self, data: Vec<u8>) -> Result<Vec<u8>, String> {
        if !is_sealed(&data) { return Ok(data); }
        let (nonce, body) = data[MAGIC.len()..].split_at(NONCE_LEN);
        let nonce = Nonce::try_assume_unique_for_key(nonce).map_err(|_| "damaged file".to_string())?;
        let mut body = body.to_vec();
        let plain = self.0.open_in_place(nonce, Aad::from(MAGIC), &mut body).map_err(|_| "the file was changed or the key is wrong".to_string())?;
        Ok(plain.to_vec())
    }

    pub fn seal_text(&self, s: &str) -> String {
        format!("{TEXT}{}", B64.encode(self.seal(s.as_bytes())))
    }

    pub fn open_text(&self, s: &str) -> Result<String, String> {
        let Some(b) = s.strip_prefix(TEXT) else { return Ok(s.to_string()) };
        let raw = B64.decode(b).map_err(|_| "damaged secret".to_string())?;
        String::from_utf8(self.open(raw)?).map_err(|_| "damaged secret".to_string())
    }
}

pub fn is_sealed(data: &[u8]) -> bool {
    data.len() >= MAGIC.len() + NONCE_LEN && data.starts_with(MAGIC)
}

pub fn is_sealed_text(s: &str) -> bool {
    s.starts_with(TEXT)
}

/// The server's key, from VANTORA_DATA_KEY (none: nothing is encrypted, and the start-up log says so).
pub fn cipher() -> Option<&'static Cipher> {
    static C: OnceLock<Option<Cipher>> = OnceLock::new();
    C.get_or_init(|| {
        let k = std::env::var("VANTORA_DATA_KEY").ok().filter(|k| !k.trim().is_empty())?;
        match Cipher::from_base64(&k) {
            Ok(c) => Some(c),
            Err(e) => panic!("VANTORA_DATA_KEY is not usable: {e}"),
        }
    }).as_ref()
}

/// A secret for the database: sealed when there is a key.
pub fn seal_text(s: &str) -> String {
    cipher().map_or_else(|| s.to_string(), |c| c.seal_text(s))
}

/// A secret from the database, opened if it was sealed.
pub fn open_text(s: &str) -> String {
    match cipher() {
        Some(c) => c.open_text(s).unwrap_or_default(),
        None => s.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c() -> Cipher { Cipher::new(&[7u8; 32]).unwrap() }

    #[test]
    fn files_are_sealed_and_opened() {
        let photo = b"\xff\xd8\xff\xe0 a receipt".to_vec();
        let sealed = c().seal(&photo);
        assert!(is_sealed(&sealed));
        assert!(!sealed.windows(9).any(|w| w == b"a receipt"), "the content isn't readable");
        assert_ne!(c().seal(&photo), sealed, "a new nonce every time");
        assert_eq!(c().open(sealed).unwrap(), photo);
        // Files from before encryption are read as they are.
        assert_eq!(c().open(photo.clone()).unwrap(), photo);
    }

    #[test]
    fn a_changed_file_or_another_key_is_refused() {
        let mut sealed = c().seal(b"receipt");
        let last = sealed.len() - 1;
        sealed[last] ^= 1;
        assert!(c().open(sealed).is_err());
        let other = Cipher::new(&[8u8; 32]).unwrap();
        assert!(other.open(c().seal(b"receipt")).is_err());
    }

    #[test]
    fn secrets_are_sealed_as_text() {
        let s = c().seal_text("client-secret-123");
        assert!(is_sealed_text(&s) && !s.contains("client-secret"));
        assert_eq!(c().open_text(&s).unwrap(), "client-secret-123");
        assert_eq!(c().open_text("old plain value").unwrap(), "old plain value");
    }
}
