use std::sync::Arc;

fn roots() -> rustls::RootCertStore {
    rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    }
}

pub(super) fn configure(builder: reqwest::ClientBuilder) -> reqwest::ClientBuilder {
    // Use Rustls' standard WebPKI chain, expiry and hostname verification. Android
    // cannot use reqwest's default platform verifier without a separate JNI
    // runtime; these release-pinned Mozilla roots need no Java initialization.
    let tls = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .expect("ring supports the enabled TLS versions")
    .with_root_certificates(roots())
    .with_no_client_auth();
    builder.tls_backend_preconfigured(tls)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rustls::client::danger::ServerCertVerifier;

    #[tokio::test(flavor = "current_thread")]
    async fn bundled_tls_needs_no_mobile_runtime_and_keeps_https_only() {
        assert!(!roots().is_empty());
        let client = configure(reqwest::Client::builder())
            .https_only(true)
            .no_proxy()
            .build()
            .expect("bundled TLS must build without Android JNI initialization");
        let result = client.get("http://127.0.0.1:9/").send().await;
        assert!(result.expect_err("HTTP must be rejected before connecting").is_builder());
    }

    #[test]
    fn bundled_trust_roots_reject_an_invalid_certificate() {
        let verifier = rustls::client::WebPkiServerVerifier::builder_with_provider(
            Arc::new(roots()),
            Arc::new(rustls::crypto::ring::default_provider()),
        )
        .build()
        .unwrap();
        let result = verifier.verify_server_cert(
            &rustls::pki_types::CertificateDer::from(vec![0x30, 0x00]),
            &[],
            &rustls::pki_types::ServerName::try_from("api.deepseek.com").unwrap(),
            &[],
            rustls::pki_types::UnixTime::now(),
        );
        assert!(matches!(result, Err(rustls::Error::InvalidCertificate(_))));
    }
}
