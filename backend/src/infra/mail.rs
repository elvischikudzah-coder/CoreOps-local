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

pub async fn send(st: &AppState, to: &str, subject: &str, body: &str, link: Option<&str>) {
    let mut via = "local_inbox".to_string();
    if let Some(s) = &st.cfg.smtp {
        via = match send_smtp(s, to, subject, body).await {
            Ok(()) => "smtp".into(),
            Err(e) => {
                tracing::warn!("SMTP send failed: {e:#}");
                "smtp_failed".into()
            }
        };
    }
    let r = sqlx::query(
        "INSERT INTO outbox_emails (id, to_addr, subject, body_text, link, delivered_via, created_at)
         VALUES (?,?,?,?,?,?,?)",
    )
    .bind(new_id())
    .bind(to)
    .bind(subject)
    .bind(body)
    .bind(link)
    .bind(&via)
    .bind(now())
    .execute(&st.db)
    .await;
    if let Err(e) = r {
        tracing::error!("could not store email: {e}");
    } else {
        // The console's local inbox updates live.
        crate::realtime::publish(crate::realtime::Audience::Platform, "mailbox");
    }
    tracing::info!("email to {}: {subject} (via {via}) — open the local inbox to view it", super::privacy::mask_email(to));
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
