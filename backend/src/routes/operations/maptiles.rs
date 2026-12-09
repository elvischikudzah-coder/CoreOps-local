//! The offline map: Zimbabwe's map tiles and label fonts served by Vantora itself, so maps keep
//! working with no internet (for every browser and phone that can reach this server).
//!
//! Files (built once with `tools/build-offline-map`):
//!   <MAP_DIR>/zimbabwe.mbtiles        vector tiles, OpenMapTiles schema (made by tilemaker from
//!                                     the Geofabrik Zimbabwe OpenStreetMap extract)
//!   <MAP_DIR>/fonts/<font>/<range>.pbf label glyphs used by the Vantora map style
//! MAP_DIR defaults to <DATA_DIR>/maps. Map data © OpenStreetMap contributors (ODbL).

use std::{path::PathBuf, str::FromStr, sync::OnceLock};

use axum::{
    Json, Router,
    body::Body,
    extract::{Path, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use serde_json::{Value, json};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePool, SqlitePoolOptions};

use crate::state::AppState;

fn map_dir(st: &AppState) -> PathBuf {
    std::env::var("MAP_DIR").map(PathBuf::from).unwrap_or_else(|_| st.cfg.data_dir.join("maps"))
}

static TILES: OnceLock<Option<SqlitePool>> = OnceLock::new();

/// The tiles file, opened read-only on first use (None when it isn't there).
fn tiles(st: &AppState) -> Option<&'static SqlitePool> {
    TILES.get_or_init(|| {
        let file = map_dir(st).join("zimbabwe.mbtiles");
        if !file.is_file() { return None; }
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", file.display())).ok()?.read_only(true).immutable(true);
        Some(SqlitePoolOptions::new().max_connections(4).connect_lazy_with(opts))
    }).as_ref()
}

/// Whether this server has the offline map (the web app then uses it instead of OpenFreeMap).
async fn local(State(st): State<AppState>) -> Json<Value> {
    let dir = map_dir(&st);
    let file = dir.join("zimbabwe.mbtiles");
    let meta = std::fs::metadata(&file).ok();
    let fonts = dir.join("fonts").join("Noto Sans Regular").join("0-255.pbf").is_file();
    let mut built = None;
    if let (Some(_), Some(pool)) = (&meta, tiles(&st)) {
        built = sqlx::query_scalar::<_, String>("SELECT value FROM metadata WHERE name = 'built'").fetch_optional(pool).await.ok().flatten();
    }
    Json(json!({
        "available": meta.is_some(), "fonts": fonts, "bytes": meta.map(|m| m.len()), "built": built,
        "maxzoom": 14, "bounds": [25.2, -22.45, 33.1, -15.6],
    }))
}

async fn tile(State(st): State<AppState>, Path((z, x, file)): Path<(u32, u32, String)>) -> Response {
    let Ok(y) = file.trim_end_matches(".pbf").parse::<u32>() else { return StatusCode::NOT_FOUND.into_response() };
    if z > 14 || x >= (1 << z) || y >= (1 << z) { return StatusCode::NOT_FOUND.into_response() }
    let Some(pool) = tiles(&st) else { return StatusCode::NOT_FOUND.into_response() };
    // MBTiles rows count from the bottom (TMS).
    let row = (1u32 << z) - 1 - y;
    let data: Option<Vec<u8>> = sqlx::query_scalar("SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?")
        .bind(z).bind(x).bind(row).fetch_optional(pool).await.ok().flatten();
    let Some(data) = data else { return StatusCode::NO_CONTENT.into_response() };
    let gz = data.starts_with(&[0x1f, 0x8b]);
    let mut r = Response::builder().header(header::CONTENT_TYPE, "application/x-protobuf").header(header::CACHE_CONTROL, "public, max-age=604800");
    if gz { r = r.header(header::CONTENT_ENCODING, "gzip"); }
    r.body(Body::from(data)).unwrap()
}

async fn font(State(st): State<AppState>, Path((stack, range)): Path<(String, String)>) -> Response {
    // Only plain font names and "0-255.pbf"-style ranges (no paths).
    let ok_stack = stack.chars().all(|c| c.is_ascii_alphanumeric() || c == ' ' || c == '-');
    let ok_range = range.strip_suffix(".pbf").is_some_and(|r| r.chars().all(|c| c.is_ascii_digit() || c == '-'));
    if !ok_stack || !ok_range { return StatusCode::NOT_FOUND.into_response() }
    // A font stack can list several fonts ("Noto Sans Regular,Arial"): use the first one we have.
    for name in stack.split(',') {
        let p = map_dir(&st).join("fonts").join(name.trim()).join(&range);
        if let Ok(bytes) = tokio::fs::read(&p).await {
            return Response::builder().header(header::CONTENT_TYPE, "application/x-protobuf").header(header::CACHE_CONTROL, "public, max-age=2592000")
                .body(Body::from(bytes)).unwrap();
        }
    }
    StatusCode::NOT_FOUND.into_response()
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/map/local.json", get(local))
        .route("/map/tiles/{z}/{x}/{file}", get(tile))
        .route("/map/fonts/{stack}/{range}", get(font))
}
