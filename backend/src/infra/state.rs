use std::path::PathBuf;

use sqlx::SqlitePool;

#[derive(Clone)]
pub struct Config {
    /// Public URL of the company app, used in emailed links.
    pub app_url: String,
    /// URL of the operator console (Super Admin + local inbox).
    pub console_url: String,
    pub data_dir: PathBuf,
    pub web_dir: PathBuf,
    pub smtp: Option<SmtpConfig>,
    pub secure_cookies: bool,
    /// Google Maps JavaScript API browser key. None = styled OpenStreetMap fallback.
    pub google_maps_key: Option<String>,
    /// Local Tesseract (and Poppler for PDFs). None = OCR uploads are refused with a clear message.
    pub ocr: Option<OcrTools>,
}

#[derive(Clone, Debug)]
pub struct OcrTools {
    pub tesseract: PathBuf,
    /// Poppler's pdftoppm, used to turn PDF pages into images. None = images only.
    pub pdftoppm: Option<PathBuf>,
    /// e.g. "tesseract 5.4.0"
    pub version: String,
}

#[derive(Clone)]
pub struct SmtpConfig {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub pass: String,
    pub from: String,
}

#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub cfg: Config,
}
