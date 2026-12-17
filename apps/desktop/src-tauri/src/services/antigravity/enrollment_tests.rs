use super::*;

const GOOGLE: &str = "https://accounts.google.com/o/oauth2/auth";

fn fake_acp(home: &Path, url: &str, response: &str) -> Command {
    let mut child = Command::new("/bin/sh");
    child.current_dir(home).args([
        "-c",
        r#"
        IFS= read -r initialize
        printf '%s\n' '{"id":1,"result":{"authMethods":[{"id":"oauth-personal"}]}}'
        IFS= read -r authenticate
        printf '%s' "$1" > authorization-url
        mkdir -p .gemini/antigravity-cli
        printf '%s' '{"id_token_email":"b@example.test","token":{"refresh_token":"fixture"}}' > .gemini/antigravity-cli/antigravity-oauth-token
        printf '%s\n' "$2"
        "#,
        "fake-acp",
        url,
        response,
    ]);
    child
}

#[test]
fn accepts_the_completed_google_flow_and_reads_only_the_isolated_session() {
    let root = tempfile::tempdir().unwrap();
    let mut opened = false;
    let session = run_acp(
        fake_acp(root.path(), GOOGLE, r#"{"id":2,"result":{}}"#),
        root.path(),
        &Mutex::new(false),
        Duration::from_secs(2),
        |url| {
            assert_eq!(url.as_str(), GOOGLE);
            opened = true;
            Ok(())
        },
    )
    .unwrap();
    assert!(opened);
    assert_eq!(session.email(), "b@example.test");
    assert!(session.shared_login.starts_with("go-keyring-base64:"));
}

#[test]
fn rejects_untrusted_urls_browser_failures_and_refused_oauth() {
    let cancelled = Mutex::new(false);
    let run = |url: &str, response: &str, callback: fn(&Url) -> Result<()>| {
        let root = tempfile::tempdir().unwrap();
        run_acp(
            fake_acp(root.path(), url, response),
            root.path(),
            &cancelled,
            Duration::from_secs(2),
            callback,
        )
        .err()
        .unwrap()
        .code
    };
    let success = r#"{"id":2,"result":{}}"#;
    assert_eq!(
        run("https://example.test", success, |_| panic!("must not open")),
        "ANTIGRAVITY_AUTHORIZATION_FAILED"
    );
    assert_eq!(
        run(GOOGLE, success, |_| Err(AppError::new(
            "BROWSER_FAILED",
            "test"
        ))),
        "BROWSER_FAILED"
    );
    assert_eq!(
        run(GOOGLE, r#"{"id":2,"error":{"code":-32603}}"#, |_| Ok(())),
        "ANTIGRAVITY_AUTHORIZATION_FAILED"
    );
}

#[test]
fn cancel_interrupts_authorization_and_timeout_does_not_import_a_session() {
    let root = tempfile::tempdir().unwrap();
    let cancel = Mutex::new(false);
    let result = run_acp(
        fake_acp(root.path(), GOOGLE, r#"{"id":2,"result":{}}"#),
        root.path(),
        &cancel,
        Duration::from_secs(2),
        |_| {
            *cancel.lock().unwrap() = true;
            Ok(())
        },
    );
    assert_eq!(
        result.err().unwrap().code,
        "ANTIGRAVITY_AUTHORIZATION_CANCELLED"
    );

    let mut hanging = Command::new("/bin/sh");
    hanging.args(["-c", "exec sleep 10"]);
    let result = run_acp(
        hanging,
        root.path(),
        &Mutex::new(false),
        Duration::ZERO,
        |_| Ok(()),
    );
    assert_eq!(
        result.err().unwrap().code,
        "ANTIGRAVITY_AUTHORIZATION_TIMEOUT"
    );
}
