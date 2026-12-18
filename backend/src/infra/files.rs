//! Stored files (receipt photos and PDFs, odometer and vehicle document photos, profile pictures,
//! cut-out receipts): Cloudflare R2 when its keys are set, otherwise a folder on this computer
//! (DATA_DIR/files). Keys look like `receipts/<tenant>/<id>.jpg`; both kinds of storage use the
//! same keys, so a company can move from the folder to R2 by copying the files across.
//!
//! Every file is encrypted (AES-256-GCM, see crypt.rs) before it is stored, when VANTORA_DATA_KEY
//! is set; the folder and R2 only ever hold sealed bytes.
//!
//! R2 settings: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET (default
//! "vantora"). R2_ENDPOINT overrides the endpoint (any S3-compatible storage).

use std::{path::{Path, PathBuf}, sync::Arc};

use bytes::Bytes;
use futures::TryStreamExt;
use object_store::{ObjectStore, ObjectStoreExt, PutPayload, aws::AmazonS3Builder, local::LocalFileSystem, path::Path as Key};

#[derive(Clone)]
pub struct Files {
    store: Arc<dyn ObjectStore>,
    /// Where the files are, for the start-up message.
    pub place: String,
}

#[derive(Debug)]
pub enum FileError {
    NotFound,
    Other(String),
}

impl std::fmt::Display for FileError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self { FileError::NotFound => write!(f, "file not found"), FileError::Other(e) => write!(f, "{e}") }
    }
}

impl std::error::Error for FileError {}

impl From<FileError> for crate::error::AppError {
    fn from(e: FileError) -> Self {
        match e { FileError::NotFound => crate::error::AppError::NotFound, FileError::Other(e) => crate::error::AppError::Internal(anyhow::anyhow!(e)) }
    }
}

impl From<object_store::Error> for FileError {
    fn from(e: object_store::Error) -> Self {
        match e { object_store::Error::NotFound { .. } => FileError::NotFound, e => FileError::Other(e.to_string()) }
    }
}

fn env(k: &str) -> Option<String> {
    std::env::var(k).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

impl Files {
    /// R2 when R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY (and R2_ACCOUNT_ID or R2_ENDPOINT) are set,
    /// otherwise `<data_dir>/files`.
    pub fn from_env(data_dir: &Path) -> anyhow::Result<Self> {
        let endpoint = env("R2_ENDPOINT").or_else(|| env("R2_ACCOUNT_ID").map(|a| format!("https://{a}.r2.cloudflarestorage.com")));
        if let (Some(endpoint), Some(key), Some(secret)) = (endpoint, env("R2_ACCESS_KEY_ID"), env("R2_SECRET_ACCESS_KEY")) {
            let bucket = env("R2_BUCKET").unwrap_or_else(|| "vantora".into());
            let store = AmazonS3Builder::new()
                .with_endpoint(&endpoint)
                .with_bucket_name(&bucket)
                .with_access_key_id(key)
                .with_secret_access_key(secret)
                .with_region("auto")
                .with_allow_http(endpoint.starts_with("http://"))
                .build()?;
            return Ok(Files { store: Arc::new(store), place: format!("Cloudflare R2 bucket \"{bucket}\"") });
        }
        Self::folder(&data_dir.join("files"))
    }

    /// Files kept in a folder (also used by the tests).
    pub fn folder(dir: &Path) -> anyhow::Result<Self> {
        std::fs::create_dir_all(dir)?;
        let store = LocalFileSystem::new_with_prefix(dir)?.with_automatic_cleanup(true);
        Ok(Files { store: Arc::new(store), place: format!("folder {}", dir.display()) })
    }

    pub async fn put(&self, key: &str, data: impl Into<Bytes>) -> Result<(), FileError> {
        let data: Bytes = data.into();
        let data = match crate::infra::crypt::cipher() { Some(c) => Bytes::from(c.seal(&data)), None => data };
        self.store.put(&Key::from(key), PutPayload::from_bytes(data)).await?;
        Ok(())
    }

    pub async fn get(&self, key: &str) -> Result<Vec<u8>, FileError> {
        let raw = self.store.get(&Key::from(key)).await?.bytes().await?.to_vec();
        match crate::infra::crypt::cipher() {
            Some(c) => c.open(raw).map_err(|e| FileError::Other(format!("{key}: {e}"))),
            None if crate::infra::crypt::is_sealed(&raw) => Err(FileError::Other(format!("{key} is encrypted and VANTORA_DATA_KEY is not set"))),
            None => Ok(raw),
        }
    }

    /// Encrypts the files stored before encryption was turned on (run once at start-up, in the
    /// background). Returns how many were sealed.
    pub async fn encrypt_existing(&self) -> Result<usize, FileError> {
        let Some(c) = crate::infra::crypt::cipher() else { return Ok(0) };
        let keys: Vec<Key> = self.store.list(None).map_ok(|m| m.location).try_collect().await?;
        let mut n = 0;
        for k in keys {
            let raw = self.store.get(&k).await?.bytes().await?.to_vec();
            if crate::infra::crypt::is_sealed(&raw) { continue; }
            self.store.put(&k, PutPayload::from_bytes(Bytes::from(c.seal(&raw)))).await?;
            n += 1;
        }
        Ok(n)
    }

    pub async fn exists(&self, key: &str) -> bool {
        self.store.head(&Key::from(key)).await.is_ok()
    }

    /// Removes the file; a file that is already gone is not an error.
    pub async fn delete(&self, key: &str) -> Result<(), FileError> {
        match self.store.delete(&Key::from(key)).await {
            Ok(()) | Err(object_store::Error::NotFound { .. }) => Ok(()),
            Err(e) => Err(e.into()),
        }
    }

    /// Removes every file under `prefix/` (e.g. all cut-outs of one scanned document).
    pub async fn delete_all(&self, prefix: &str) -> Result<(), FileError> {
        let keys: Vec<Key> = self.store.list(Some(&Key::from(prefix))).map_ok(|m| m.location).try_collect().await?;
        for k in keys { self.delete(k.as_ref()).await?; }
        Ok(())
    }

    /// A copy of the file on this computer (for Tesseract and the OCR worker, which read files),
    /// written into `dir`. The caller removes `dir` when done.
    pub async fn local_copy(&self, key: &str, dir: &Path) -> Result<PathBuf, FileError> {
        let data = self.get(key).await?;
        let name = key.rsplit('/').next().unwrap_or("file");
        tokio::fs::create_dir_all(dir).await.map_err(|e| FileError::Other(e.to_string()))?;
        let path = dir.join(format!("source-{name}"));
        tokio::fs::write(&path, data).await.map_err(|e| FileError::Other(e.to_string()))?;
        Ok(path)
    }

    /// Stores a file from this computer under `key`.
    pub async fn put_file(&self, key: &str, path: &Path) -> Result<(), FileError> {
        let data = tokio::fs::read(path).await.map_err(|e| FileError::Other(e.to_string()))?;
        self.put(key, data).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn folder_put_get_list_delete() {
        let dir = std::env::temp_dir().join(format!("vantora-files-{}", uuid::Uuid::new_v4()));
        let f = Files::folder(&dir).unwrap();
        f.put("ocr/t1/d1/r1.png", b"one".to_vec()).await.unwrap();
        f.put("ocr/t1/d1/p1.jpg", b"two".to_vec()).await.unwrap();
        assert_eq!(f.get("ocr/t1/d1/r1.png").await.unwrap(), b"one");
        assert!(f.exists("ocr/t1/d1/p1.jpg").await);
        assert!(matches!(f.get("nope/x").await, Err(FileError::NotFound)));
        f.delete_all("ocr/t1/d1").await.unwrap();
        assert!(!f.exists("ocr/t1/d1/r1.png").await);
        f.delete("ocr/t1/d1/r1.png").await.unwrap(); // already gone: fine
        let _ = std::fs::remove_dir_all(dir);
    }
}
