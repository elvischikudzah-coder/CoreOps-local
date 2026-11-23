use sqlx::SqlitePool;

use crate::util::now;

pub async fn log(
    db: &SqlitePool,
    tenant_id: Option<&str>,
    actor_type: &str,
    actor_id: Option<&str>,
    actor_email: Option<&str>,
    action: &str,
    target: Option<&str>,
    detail: Option<&str>,
) {
    let r = sqlx::query(
        "INSERT INTO audit_log (tenant_id, actor_type, actor_id, actor_email, action, target, detail, created_at)
         VALUES (?,?,?,?,?,?,?,?)",
    )
    .bind(tenant_id)
    .bind(actor_type)
    .bind(actor_id)
    .bind(actor_email)
    .bind(action)
    .bind(target)
    .bind(detail)
    .bind(now())
    .execute(db)
    .await;
    if let Err(e) = r {
        tracing::error!("audit write failed: {e}");
    }
}
