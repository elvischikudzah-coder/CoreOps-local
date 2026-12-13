//! Safe retries for offline apps.
//!
//! The Vantora app keeps changes made offline (claims, requests, receipts…) in an outbox and sends
//! them when the connection is back — possibly more than once (a send can time out after the server
//! already did the work). Each change carries an `Idempotency-Key` header; the first response for
//! a key is stored, and any repeat from the same person gets that same response instead of doing
//! the work again. Server errors (5xx) are not stored, so the app can simply try again. A change
//! whose sender went away mid-way (the app was closed during an upload) never finishes: after
//! `ABANDONED_AFTER` its key is freed, so the app's next try goes through.

use axum::{
    body::{Body, to_bytes},
    extract::{FromRequestParts, Request, State},
    http::{HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde_json::json;

use crate::{auth::AuthUser, state::AppState, util::{in_future, now}};

const MAX_STORED: usize = 2 * 1024 * 1024;
/// Longer than any upload takes; a key still "in progress" after this was abandoned.
const ABANDONED_AFTER: chrono::Duration = chrono::Duration::minutes(2);

pub async fn layer(State(st): State<AppState>, req: Request, next: Next) -> Response {
    if matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS) { return next.run(req).await; }
    let Some(key) = req.headers().get("idempotency-key").and_then(|v| v.to_str().ok()).map(str::trim)
        .filter(|k| !k.is_empty() && k.len() <= 100).map(String::from) else { return next.run(req).await };
    let (mut parts, body) = req.into_parts();
    let Ok(u) = AuthUser::from_request_parts(&mut parts, &st).await else { return next.run(Request::from_parts(parts, body)).await };
    let scope = format!("{} {}", parts.method, parts.uri.path());

    // Free keys whose request was cut off before it finished (never stored a response).
    let _ = crate::db::query("DELETE FROM idempotency_keys WHERE user_id = ? AND key = ? AND status = 0 AND created_at < ?")
        .bind(&u.id).bind(&key).bind(in_future(-ABANDONED_AFTER)).execute(&st.db).await;
    let row: Option<(i64, Option<Vec<u8>>, Option<String>, String)> = crate::db::query_as(
        "SELECT status, body, content_type, scope FROM idempotency_keys WHERE user_id = ? AND key = ?")
        .bind(&u.id).bind(&key).fetch_optional(&st.db).await.ok().flatten();
    if let Some((status, stored, ctype, was)) = row {
        if was != scope {
            return (StatusCode::UNPROCESSABLE_ENTITY, axum::Json(json!({"error": "idempotency", "message": "This change key was already used for something else."}))).into_response();
        }
        if status == 0 {
            return (StatusCode::CONFLICT, axum::Json(json!({"error": "in_progress", "message": "This change is still being saved. Try again in a moment."}))).into_response();
        }
        let mut res = Response::new(Body::from(stored.unwrap_or_default()));
        *res.status_mut() = StatusCode::from_u16(status as u16).unwrap_or(StatusCode::OK);
        if let Some(c) = ctype.and_then(|c| HeaderValue::from_str(&c).ok()) { res.headers_mut().insert(header::CONTENT_TYPE, c); }
        res.headers_mut().insert("idempotent-replay", HeaderValue::from_static("true"));
        return res;
    }
    // Claim the key (a second copy arriving at the same moment gets "still being saved").
    let claimed = crate::db::query("INSERT INTO idempotency_keys (user_id, key, scope, status, created_at) VALUES (?,?,?,0,?)")
        .bind(&u.id).bind(&key).bind(&scope).bind(now()).execute(&st.db).await.is_ok();
    if !claimed {
        return (StatusCode::CONFLICT, axum::Json(json!({"error": "in_progress", "message": "This change is still being saved. Try again in a moment."}))).into_response();
    }
    let res = next.run(Request::from_parts(parts, body)).await;
    if res.status().is_server_error() {
        let _ = crate::db::query("DELETE FROM idempotency_keys WHERE user_id = ? AND key = ?").bind(&u.id).bind(&key).execute(&st.db).await;
        return res;
    }
    let (rp, rb) = res.into_parts();
    let bytes = to_bytes(rb, MAX_STORED).await.unwrap_or_default();
    let ctype = rp.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).map(String::from);
    let _ = crate::db::query("UPDATE idempotency_keys SET status = ?, body = ?, content_type = ? WHERE user_id = ? AND key = ?")
        .bind(rp.status.as_u16() as i64).bind(bytes.to_vec()).bind(ctype).bind(&u.id).bind(&key).execute(&st.db).await;
    Response::from_parts(rp, Body::from(bytes))
}
