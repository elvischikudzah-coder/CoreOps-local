//! Email delivery. Every message is written to the local inbox (outbox_emails table), viewable
//! in the operator console. When RESEND_API_KEY is set it is also sent with Resend
//! (https://resend.com), from EMAIL_FROM (a sender on a domain verified in Resend).

use serde_json::json;

use crate::{
    state::AppState,
    util::{new_id, now},
};

/// Sends an email: it lands in the local inbox at once; real delivery (Resend, when configured)
/// goes through the transactional outbox — retried with backoff behind a circuit breaker, so a
/// slow or unreachable email service never holds up the request that sent it.
pub async fn send(st: &AppState, to: &str, subject: &str, body: &str, link: Option<&str>) {
    let id = new_id();
    let via = if st.cfg.email.is_some() { "resend_queued" } else { "local_inbox" };
    let r = crate::db::query(
        "INSERT INTO outbox_emails (id, to_addr, subject, body_text, link, delivered_via, created_at)
         VALUES (?,?,?,?,?,?,?)",
    )
    .bind(&id).bind(to).bind(subject).bind(body).bind(link).bind(via).bind(now())
    .execute(&st.db)
    .await;
    if let Err(e) = r {
        tracing::error!("could not store email: {e}");
        return;
    }
    // The console's local inbox updates live.
    crate::realtime::publish(crate::realtime::Audience::Platform, "mailbox");
    if st.cfg.email.is_some() {
        let mut p = super::outbox::email(to, subject, body, link);
        p["inbox_id"] = json!(id);
        super::outbox::enqueue(&st.db, "email", p).await;
    }
    tracing::info!("email to {}: {subject} (via {via}) — open the local inbox to view it", super::privacy::mask_email(to));
}

/// Delivery by the outbox dispatcher: Resend behind the "email" circuit breaker, with retries.
/// The inbox id is Resend's idempotency key, so a retry never sends the same email twice.
pub async fn deliver(st: &AppState, inbox_id: &str, to: &str, subject: &str, body: &str) -> Result<(), String> {
    let Some(cfg) = st.cfg.email.clone() else { return Ok(()) };
    let r = super::resilience::guarded("email", super::resilience::RetryPolicy::NETWORK, |e: &String| !e.starts_with("refused"), || {
        let cfg = cfg.clone();
        let (id, to, subject, body) = (inbox_id.to_string(), to.to_string(), subject.to_string(), body.to_string());
        async move { send_resend(&cfg, &id, &to, &subject, &body).await }
    }).await;
    let via = if r.is_ok() { "resend" } else { "resend_failed" };
    let _ = crate::db::query("UPDATE outbox_emails SET delivered_via = ? WHERE id = ?").bind(via).bind(inbox_id).execute(&st.db).await;
    r
}

/// One email through Resend's API. A 4xx answer (bad address, unverified sender) is "refused" and
/// not retried; network errors, 429 and 5xx are retried.
async fn send_resend(cfg: &crate::state::EmailConfig, id: &str, to: &str, subject: &str, body: &str) -> Result<(), String> {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    let client = CLIENT.get_or_init(|| reqwest::Client::builder().timeout(std::time::Duration::from_secs(20)).build().expect("http client"));
    let res = client
        .post("https://api.resend.com/emails")
        .bearer_auth(&cfg.api_key)
        .header("Idempotency-Key", id)
        .json(&json!({"from": cfg.from, "to": [to], "subject": subject, "text": body}))
        .send()
        .await
        .map_err(|e| format!("unreachable: {e}"))?;
    let status = res.status();
    if status.is_success() { return Ok(()); }
    let detail = res.text().await.unwrap_or_default();
    let detail: String = detail.chars().take(300).collect();
    if status.is_client_error() && status.as_u16() != 429 { Err(format!("refused {status}: {detail}")) } else { Err(format!("Resend error {status}: {detail}")) }
}

pub fn set_password_body(name: &str, company: &str, link: &str, invited: bool) -> String {
    let intro = if invited {
        format!("You have been given a Vantora account for {company}.")
    } else {
        "We received a request to set a new password for your Vantora account.".to_string()
    };
    format!(
        "Hello {name},\n\n{intro}\n\nSet your password using this link (valid for 24 hours, single use):\n{link}\n\nIf you did not expect this email, you can ignore it.\n\n— Vantora"
    )
}
