//! Profiles: profile picture (a cartoon avatar or an uploaded photo), settings data (account,
//! security and devices, appearance preferences), and heads of department.

use axum::{
    Json, Router,
    body::Body,
    extract::{Multipart, Path, State},
    http::header,
    response::Response,
    routing::{delete, get, post, put},
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    auth::AuthUser,
    db::{all, one},
    error::{AppError, AppResult, bad},
    state::AppState,
    util::*,
};

/// Cartoon designs available in the picker (cartoon:0 … cartoon:23).
const CARTOONS: u32 = 24;

/// SQL bits for any query that lists people: their picture and whether they head a department.
pub const PERSON_EXTRAS: &str = "u.avatar, EXISTS (SELECT 1 FROM departments hd WHERE hd.head_user_id = u.id) AS is_head";

async fn profile(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    let p = one(crate::db::query(&format!(
        "SELECT u.id, u.name, u.email, u.employee_number, u.job_title, u.role, u.status, u.created_at, u.last_login, u.password_changed_at,
                u.prefs, d.name AS department, hd.name AS heads_department, {PERSON_EXTRAS}
         FROM users u LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN departments hd ON hd.head_user_id = u.id
         WHERE u.id = ?"
    )).bind(&u.id), &st.db).await?.ok_or(AppError::NotFound)?;
    let groups: Vec<String> = crate::db::query_scalar("SELECT g.name FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.user_id = ? ORDER BY g.name")
        .bind(&u.id).fetch_all(&st.db).await?;
    Ok(Json(json!({"profile": p, "groups": groups, "tenant": u.tenant_name})))
}

#[derive(Deserialize)]
struct AvatarBody { avatar: Option<String> }

async fn set_avatar(State(st): State<AppState>, u: AuthUser, Json(b): Json<AvatarBody>) -> AppResult<Json<Value>> {
    let v = match b.avatar.as_deref() {
        None | Some("") => None,
        Some(a) => {
            let n: u32 = a.strip_prefix("cartoon:").and_then(|x| x.parse().ok()).ok_or_else(|| bad("Pick one of the avatars."))?;
            if n >= CARTOONS { return Err(bad("Pick one of the avatars.")); }
            Some(format!("cartoon:{n}"))
        }
    };
    crate::db::query("UPDATE users SET avatar = ? WHERE id = ?").bind(&v).bind(&u.id).execute(&st.db).await?;
    let _ = tokio::fs::remove_file(photo_path(&st, &u.tenant_id, &u.id)).await;
    u.audit(&st, "profile.avatar_changed", None, v.as_deref()).await;
    Ok(Json(json!({"avatar": v})))
}

fn photo_path(st: &AppState, tenant: &str, user: &str) -> std::path::PathBuf {
    st.cfg.data_dir.join(format!("avatars/{tenant}/{user}.png"))
}

/// Upload a photo: JPEG / PNG / WebP up to 5 MB, centre-cropped to a square and stored as 256×256 PNG.
async fn upload_photo(State(st): State<AppState>, u: AuthUser, mut mp: Multipart) -> AppResult<Json<Value>> {
    let mut data = None;
    while let Some(f) = mp.next_field().await.map_err(|_| bad("Upload failed."))? {
        data = Some(f.bytes().await.map_err(|_| bad("Upload failed or the picture is too large."))?);
    }
    let data = data.filter(|d| !d.is_empty()).ok_or_else(|| bad("Choose a picture."))?;
    if data.len() > 5 * 1024 * 1024 { return Err(bad("The picture is larger than 5 MB.")); }
    let ok = data.starts_with(&[0xFF, 0xD8, 0xFF]) || data.starts_with(&[0x89, b'P', b'N', b'G']) || (data.len() > 12 && &data[0..4] == b"RIFF" && &data[8..12] == b"WEBP");
    if !ok { return Err(bad("Use a JPEG, PNG or WebP picture.")); }
    let path = photo_path(&st, &u.tenant_id, &u.id);
    let png = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let img = image::load_from_memory(&data).map_err(|_| "That picture couldn't be read.".to_string())?;
        let side = img.width().min(img.height());
        let sq = img.crop_imm((img.width() - side) / 2, (img.height() - side) / 2, side, side).resize_exact(256, 256, image::imageops::FilterType::Lanczos3);
        let mut out = std::io::Cursor::new(Vec::new());
        sq.write_to(&mut out, image::ImageFormat::Png).map_err(|e| e.to_string())?;
        Ok(out.into_inner())
    }).await.map_err(|e| anyhow::anyhow!(e.to_string()))?.map_err(bad)?;
    tokio::fs::create_dir_all(path.parent().unwrap()).await.map_err(anyhow::Error::from)?;
    tokio::fs::write(&path, &png).await.map_err(anyhow::Error::from)?;
    // The version makes browsers fetch the new picture instead of a cached one.
    let v = format!("photo:{}", chrono::Utc::now().timestamp());
    crate::db::query("UPDATE users SET avatar = ? WHERE id = ?").bind(&v).bind(&u.id).execute(&st.db).await?;
    u.audit(&st, "profile.photo_uploaded", None, None).await;
    Ok(Json(json!({"avatar": v})))
}

/// Someone's uploaded photo (anyone signed in to the same company).
async fn photo(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Response> {
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).fetch_one(&st.db).await?;
    if n == 0 { return Err(AppError::NotFound); }
    let bytes = tokio::fs::read(photo_path(&st, &u.tenant_id, &id)).await.map_err(|_| AppError::NotFound)?;
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "image/png")
        .header(header::CACHE_CONTROL, "private, max-age=86400")
        .header("X-Content-Type-Options", "nosniff")
        .body(Body::from(bytes)).unwrap())
}

// ------------------------------------------------------------------ devices

async fn sessions(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    let rows = all(crate::db::query(
        "SELECT substr(token_hash, 1, 16) AS id, created_at, last_seen_at, user_agent, token_hash = ? AS current
         FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_seen_at, created_at) DESC",
    ).bind(&u.session).bind(&u.id).bind(now()), &st.db).await?;
    Ok(Json(json!({"items": rows})))
}

async fn end_session(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    if id.len() != 16 || u.session.starts_with(&id) { return Err(bad("Use Log out to end this session.")); }
    let r = crate::db::query("DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ?").bind(&u.id).bind(&id).execute(&st.db).await?;
    if r.rows_affected() == 0 { return Err(AppError::NotFound); }
    u.audit(&st, "session.ended", None, None).await;
    Ok(Json(json!({"ok": true})))
}

async fn end_other_sessions(State(st): State<AppState>, u: AuthUser) -> AppResult<Json<Value>> {
    let r = crate::db::query("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(&u.id).bind(&u.session).execute(&st.db).await?;
    u.audit(&st, "session.ended_others", None, Some(&r.rows_affected().to_string())).await;
    Ok(Json(json!({"ended": r.rows_affected()})))
}

// ------------------------------------------------------------------ appearance

async fn set_prefs(State(st): State<AppState>, u: AuthUser, Json(b): Json<Value>) -> AppResult<Json<Value>> {
    if !b.is_object() { return Err(bad("Preferences must be an object.")); }
    let text = b.to_string();
    if text.len() > 2000 { return Err(bad("Too many preferences.")); }
    crate::db::query("UPDATE users SET prefs = ? WHERE id = ?").bind(&text).bind(&u.id).execute(&st.db).await?;
    Ok(Json(json!({"prefs": b})))
}

// ------------------------------------------------------------------ heads of department

#[derive(Deserialize)]
struct HeadBody { user_id: Option<String> }

async fn set_head(State(st): State<AppState>, u: AuthUser, Path(id): Path<String>, Json(b): Json<HeadBody>) -> AppResult<Json<Value>> {
    u.require("adm.departments", "manage")?;
    let n: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM departments WHERE id = ? AND tenant_id = ?").bind(&id).bind(&u.tenant_id).fetch_one(&st.db).await?;
    if n == 0 { return Err(AppError::NotFound); }
    let head = b.user_id.filter(|x| !x.is_empty());
    if let Some(h) = &head {
        let ok: i64 = crate::db::query_scalar("SELECT COUNT(*) FROM users WHERE id = ? AND tenant_id = ?").bind(h).bind(&u.tenant_id).fetch_one(&st.db).await?;
        if ok == 0 { return Err(bad("That person isn't in this company.")); }
    }
    crate::db::query("UPDATE departments SET head_user_id = ? WHERE id = ?").bind(&head).bind(&id).execute(&st.db).await?;
    u.audit(&st, "department.head_set", Some(&id), head.as_deref()).await;
    Ok(Json(json!({"ok": true})))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/me/profile", get(profile))
        .route("/api/me/avatar", put(set_avatar))
        .route("/api/me/avatar/photo", post(upload_photo))
        .route("/api/me/sessions", get(sessions))
        .route("/api/me/sessions/others", delete(end_other_sessions))
        .route("/api/me/sessions/{id}", delete(end_session))
        .route("/api/me/prefs", put(set_prefs))
        .route("/api/avatars/{id}", get(photo))
        .route("/api/admin/departments/{id}/head", put(set_head))
}
