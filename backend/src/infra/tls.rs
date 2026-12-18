//! HTTPS on the office Wi-Fi, with Vantora's own certificate authority (CA).
//!
//! * The CA is made once and kept in TLS_DIR (default DATA_DIR/tls): `ca.crt` (public: the phone
//!   and Windows apps carry a copy and trust it) and `ca.key` (secret, never leaves the server).
//!   It is **name-constrained**: the only host name it may vouch for is `localhost`, so a stolen CA
//!   key can't impersonate a website by name in software that enforces the rule (the apps do).
//!   Addresses are deliberately not constrained: the apps' TLS library (BoringSSL, in Flutter)
//!   refuses every certificate from a CA that has IP address constraints.
//! * The server certificate is issued again at every start, for this PC's addresses (APP_URL,
//!   PHONE_URL, CONSOLE_URL and TLS_HOSTS), so it follows a new Wi-Fi address by itself.
//! * The app port then speaks HTTPS. A browser that comes with plain http is sent to https. Plain
//!   http is only served to connections that never leave this machine: Docker's health check
//!   (inside the container) and our own Cloudflare link container, which adds its own HTTPS.

use std::{
    net::{IpAddr, Ipv4Addr},
    path::Path,
    sync::Arc,
    time::Duration,
};

use axum::{Router, extract::ConnectInfo, http::Request};
use hyper_util::{
    rt::{TokioExecutor, TokioIo},
    server::conn::auto::Builder,
    service::TowerToHyperService,
};
use rcgen::{
    BasicConstraints, CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose, GeneralSubtree, IsCa, Issuer, KeyPair,
    KeyUsagePurpose, NameConstraints, SanType,
};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use tower::ServiceExt;

pub struct Tls {
    pub config: Arc<rustls::ServerConfig>,
    /// The CA certificate (PEM), served at /vantora-ca.crt for setting up other computers.
    pub ca_pem: String,
}

/// The addresses the server certificate must cover: localhost, 127.0.0.1 and the host of every
/// given URL or name ("https://192.168.1.80:8080" → 192.168.1.80). Only names the CA may vouch
/// for are kept.
pub fn hosts_from(urls: &[String]) -> Vec<SanType> {
    let mut out = vec![SanType::DnsName("localhost".try_into().unwrap()), SanType::IpAddress(IpAddr::V4(Ipv4Addr::LOCALHOST))];
    for u in urls {
        let rest = u.trim().split_once("://").map_or(u.trim(), |(_, r)| r);
        let host = rest.split('/').next().unwrap_or("");
        let host = if host.starts_with('[') { host.trim_start_matches('[').split(']').next().unwrap_or("") } else { host.rsplit_once(':').map_or(host, |(h, _)| h) };
        let san = match host.parse::<IpAddr>() {
            Ok(ip) if private(ip) => SanType::IpAddress(ip),
            _ => continue,
        };
        if !out.contains(&san) { out.push(san); }
    }
    out
}

fn private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => v.is_private() || v.is_loopback(),
        IpAddr::V6(v) => v.is_loopback(),
    }
}

fn ca_params() -> CertificateParams {
    let mut p = CertificateParams::default();
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, "Vantora office CA");
    dn.push(DnType::OrganizationName, "Vantora");
    p.distinguished_name = dn;
    p.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    p.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign, KeyUsagePurpose::DigitalSignature];
    p.name_constraints = Some(NameConstraints {
        permitted_subtrees: vec![
            GeneralSubtree::DnsName("localhost".into()),
        ],
        excluded_subtrees: vec![],
    });
    let now = time::OffsetDateTime::now_utc();
    p.not_before = now - time::Duration::days(1);
    p.not_after = now + time::Duration::days(365 * 20);
    p
}

/// The old CA's 192.168.0.0/16 constraint, as it is written in the certificate.
fn has_ip_constraints(der: &[u8]) -> bool {
    der.windows(10).any(|w| w == [0x87, 8, 192, 168, 0, 0, 255, 255, 0, 0])
}

/// Loads the CA from `dir` (making it the first time) and issues a server certificate for `sans`.
pub fn load_or_create(dir: &Path, sans: Vec<SanType>) -> anyhow::Result<Tls> {
    std::fs::create_dir_all(dir)?;
    let (crt, key) = (dir.join("ca.crt"), dir.join("ca.key"));
    // The first CA had IP address constraints, which the apps can't read: set it aside, make a new one.
    if crt.exists() && has_ip_constraints(&pem_der(&std::fs::read_to_string(&crt)?)?) {
        std::fs::rename(&crt, dir.join("ca-old.crt"))?;
        if key.exists() { std::fs::rename(&key, dir.join("ca-old.key"))?; }
        tracing::warn!("HTTPS: replaced the certificate authority; the phone and Windows apps need the new one.");
    }
    if !crt.exists() || !key.exists() {
        let k = KeyPair::generate()?;
        let c = ca_params().self_signed(&k)?;
        std::fs::write(&key, k.serialize_pem())?;
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(&key, std::fs::Permissions::from_mode(0o600))?; }
        std::fs::write(&crt, c.pem())?;
        tracing::info!("HTTPS: made Vantora's certificate authority in {}", dir.display());
    }
    let ca_pem = std::fs::read_to_string(&crt)?;
    let ca_key = KeyPair::from_pem(&std::fs::read_to_string(&key)?)?;
    let ca_der = rustls::pki_types::CertificateDer::from(pem_der(&ca_pem)?);
    let issuer = Issuer::from_ca_cert_pem(&ca_pem, ca_key)?;

    let mut p = CertificateParams::default();
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, "Vantora server");
    p.distinguished_name = dn;
    p.subject_alt_names = sans;
    p.is_ca = IsCa::ExplicitNoCa;
    p.key_usages = vec![KeyUsagePurpose::DigitalSignature, KeyUsagePurpose::KeyEncipherment];
    p.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    p.use_authority_key_identifier_extension = true;
    let now = time::OffsetDateTime::now_utc();
    p.not_before = now - time::Duration::days(1);
    p.not_after = now + time::Duration::days(397);
    let leaf_key = KeyPair::generate()?;
    let leaf = p.signed_by(&leaf_key, &issuer)?;

    let mut config = rustls::ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()?
        .with_no_client_auth()
        .with_single_cert(
            vec![CertificateDer::from(leaf.der().to_vec()), ca_der],
            PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(leaf_key.serialize_der())),
        )?;
    config.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    Ok(Tls { config: Arc::new(config), ca_pem })
}

fn pem_der(pem: &str) -> anyhow::Result<Vec<u8>> {
    use base64::Engine;
    let body: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
    Ok(base64::engine::general_purpose::STANDARD.decode(body.trim())?)
}

/// Serves the app on `listener`: HTTPS when `tls` is set (plain http is redirected, except for
/// connections from inside this machine), plain http otherwise.
pub async fn serve(listener: tokio::net::TcpListener, app: Router, tls: Option<Arc<rustls::ServerConfig>>) -> std::io::Result<()> {
    let acceptor = tls.map(tokio_rustls::TlsAcceptor::from);
    loop {
        let (stream, peer) = match listener.accept().await {
            Ok(c) => c,
            Err(e) => { tracing::warn!("accept: {e}"); tokio::time::sleep(Duration::from_millis(50)).await; continue; }
        };
        let (app, acceptor) = (app.clone(), acceptor.clone());
        tokio::spawn(async move {
            let svc = app.map_request(move |mut r: Request<hyper::body::Incoming>| { r.extensions_mut().insert(ConnectInfo(peer)); r });
            let Some(acceptor) = acceptor else { return conn(TokioIo::new(stream), svc).await };
            let mut first = [0u8; 1];
            let hello = matches!(tokio::time::timeout(Duration::from_secs(15), stream.peek(&mut first)).await, Ok(Ok(1))) && first[0] == 0x16;
            if hello {
                if let Ok(Ok(s)) = tokio::time::timeout(Duration::from_secs(15), acceptor.accept(stream)).await { conn(TokioIo::new(s), svc).await }
            } else if crate::infra::shield::inside_this_machine(peer.ip()) {
                conn(TokioIo::new(stream), svc).await
            } else {
                conn(TokioIo::new(stream), tower::service_fn(to_https)).await
            }
        });
    }
}

async fn conn<I, S>(io: I, svc: S)
where
    I: hyper::rt::Read + hyper::rt::Write + Unpin + Send + 'static,
    S: tower::Service<Request<hyper::body::Incoming>, Response = axum::response::Response, Error = std::convert::Infallible> + Clone + Send + 'static,
    S::Future: Send + 'static,
{
    let _ = Builder::new(TokioExecutor::new()).serve_connection_with_upgrades(io, TowerToHyperService::new(svc)).await;
}

/// Plain http from a browser or phone: the same address with https (308 keeps the method and body).
async fn to_https(req: Request<hyper::body::Incoming>) -> Result<axum::response::Response, std::convert::Infallible> {
    use axum::{http::{StatusCode, header}, response::IntoResponse};
    let host = req.headers().get(header::HOST).and_then(|h| h.to_str().ok()).filter(|h| h.chars().all(|c| c.is_ascii_alphanumeric() || ".-:[]".contains(c)));
    let Some(host) = host else { return Ok((StatusCode::BAD_REQUEST, "Use https.").into_response()) };
    let path = req.uri().path_and_query().map(|p| p.as_str()).unwrap_or("/");
    Ok((StatusCode::PERMANENT_REDIRECT, [(header::LOCATION, format!("https://{host}{path}"))], "Vantora uses https.").into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_certificate_covers_this_pcs_addresses_only() {
        let s = hosts_from(&["https://192.168.1.80:8080".into(), "http://localhost:8080".into(), "https://abc.trycloudflare.com".into(), "8.8.8.8".into()]);
        assert!(s.contains(&SanType::IpAddress("192.168.1.80".parse().unwrap())));
        assert!(!s.iter().any(|x| matches!(x, SanType::IpAddress(ip) if ip.to_string() == "8.8.8.8")), "a public address is never covered");
        assert_eq!(s.len(), 3, "{s:?}");
    }

    /// Flutter's TLS library refuses every certificate of a CA with IP address constraints, so the
    /// phone and Windows apps could not connect at all.
    #[test]
    fn the_ca_is_readable_by_the_apps_and_an_old_one_is_replaced() {
        let only_names = |p: &CertificateParams| p.name_constraints.as_ref().unwrap().permitted_subtrees.iter().all(|s| matches!(s, GeneralSubtree::DnsName(n) if n == "localhost"));
        assert!(only_names(&ca_params()));

        let dir = std::env::temp_dir().join(format!("vantora-tls-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut old = ca_params();
        old.name_constraints.as_mut().unwrap().permitted_subtrees.push(GeneralSubtree::IpAddress(rcgen::CidrSubnet::V4([192, 168, 0, 0], [255, 255, 0, 0])));
        let k = KeyPair::generate().unwrap();
        let pem = old.self_signed(&k).unwrap().pem();
        std::fs::write(dir.join("ca.crt"), &pem).unwrap();
        std::fs::write(dir.join("ca.key"), k.serialize_pem()).unwrap();
        let new = load_or_create(&dir, hosts_from(&[])).unwrap();
        assert_ne!(new.ca_pem, pem);
        assert!(!has_ip_constraints(&pem_der(&new.ca_pem).unwrap()));
        assert_eq!(load_or_create(&dir, hosts_from(&[])).unwrap().ca_pem, new.ca_pem, "replaced once only");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn the_ca_is_made_once_and_the_server_certificate_works() {
        let dir = std::env::temp_dir().join(format!("vantora-tls-{}", uuid::Uuid::new_v4()));
        let a = load_or_create(&dir, hosts_from(&["https://192.168.1.80:8080".into()])).unwrap();
        let b = load_or_create(&dir, hosts_from(&["https://10.0.0.7:8080".into()])).unwrap();
        assert_eq!(a.ca_pem, b.ca_pem, "the CA stays the same, so the apps keep trusting it");
        // The server certificate chains to the CA for the new address.
        let ca = CertificateDer::from(pem_der(&a.ca_pem).unwrap());
        let mut roots = rustls::RootCertStore::empty();
        roots.add(ca).unwrap();
        let client = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions().unwrap().with_root_certificates(roots).with_no_client_auth();
        let (c, s) = tokio::io::duplex(64 * 1024);
        let server = tokio::spawn(async move { tokio_rustls::TlsAcceptor::from(b.config).accept(s).await.is_ok() });
        let name = rustls::pki_types::ServerName::IpAddress("10.0.0.7".parse::<IpAddr>().unwrap().into());
        let ok = tokio_rustls::TlsConnector::from(Arc::new(client)).connect(name, c).await;
        assert!(ok.is_ok(), "{:?}", ok.err());
        assert!(server.await.unwrap());
        let _ = std::fs::remove_dir_all(dir);
    }
}
