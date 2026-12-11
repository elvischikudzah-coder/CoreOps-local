//! Email delivery. Every message is written to the local inbox (outbox_emails table),
//! viewable in the operator console. If SMTP is configured in .env it is also sent.

use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    transport::smtp::authentication::Credentials,
};

use crate::{
    state::AppState,
    util::{new_id, now},
};

/// Sends an email: it lands in the local inbox at once; real delivery (SMTP, when configured)
/// goes through the transactional outbox — retried with backoff behind a circuit breaker, so a
/// slow or down mail server never holds up the request that sent it.
pub async fn send(st: &AppState, to: &str, subject: &str, body: &str, link: Option<&str>) {
    let id = new_id();
    let via = if st.cfg.smtp.is_some() { "smtp_queued" } else { "local_inbox" };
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
    if st.cfg.smtp.is_some() {
        let mut p = super::outbox::email(to, subject, body, link);
        p["inbox_id"] = serde_json::json!(id);
        super::outbox::enqueue(&st.db, "email", p).await;
    }
    tracing::info!("email to {}: {subject} (via {via}) — open the local inbox to view it", super::privacy::mask_email(to));
}

/// Delivery by the outbox dispatcher: SMTP behind the "smtp" circuit breaker, with retries.
pub async fn deliver(st: &AppState, inbox_id: &str, to: &str, subject: &str, body: &str) -> Result<(), String> {
    let Some(s) = st.cfg.smtp.clone() else { return Ok(()) };
    let r = super::resilience::guarded("smtp", super::resilience::RetryPolicy::NETWORK, |_e: &String| true, || {
        let s = s.clone();
        let (to, subject, body) = (to.to_string(), subject.to_string(), body.to_string());
        async move { send_smtp(&s, &to, &subject, &body).await.map_err(|e| format!("{e:#}")) }
    }).await;
    let via = if r.is_ok() { "smtp" } else { "smtp_failed" };
    let _ = crate::db::query("UPDATE outbox_emails SET delivered_via = ? WHERE id = ?").bind(via).bind(inbox_id).execute(&st.db).await;
    r
}

async fn send_smtp(
    s: &crate::state::SmtpConfig,
    to: &str,
    subject: &str,
    body: &str,
) -> anyhow::Result<()> {
    let msg = Message::builder()
        .from(s.from.parse()?)
        .to(to.parse()?)
        .subject(subject)
        .body(body.to_string())?;
    let mailer = AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&s.host)?
        .port(s.port)
        .credentials(Credentials::new(s.user.clone(), s.pass.clone()))
        .build();
    mailer.send(msg).await?;
    Ok(())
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
