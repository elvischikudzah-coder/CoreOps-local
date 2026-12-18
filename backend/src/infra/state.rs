use std::path::PathBuf;

use sqlx::PgPool;

#[derive(Clone)]
pub struct Config {
    /// Public URL of the company app, used in emailed links.
    pub app_url: String,
    /// Where phones reach this server when the web app is opened as "localhost" (PHONE_URL).
    pub phone_url: Option<String>,
    /// URL of the operator console (Super Admin + local inbox).
    pub console_url: String,
    pub data_dir: PathBuf,
    pub web_dir: PathBuf,
    /// Resend (email delivery). None = emails stay in the local inbox only.
    pub email: Option<EmailConfig>,
    pub secure_cookies: bool,
    /// Company Admins, Finance and platform operators also need a code from an authenticator app.
    pub two_step: bool,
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
pub struct EmailConfig {
    /// Resend API key (RESEND_API_KEY).
    pub api_key: String,
    /// Sender, e.g. "Vantora <no-reply@yourcompany.com>" (EMAIL_FROM; the domain must be verified in Resend).
    pub from: String,
}

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub cfg: Config,
    /// Stored files: Cloudflare R2, or a folder on this computer.
    pub files: crate::infra::files::Files,
}
