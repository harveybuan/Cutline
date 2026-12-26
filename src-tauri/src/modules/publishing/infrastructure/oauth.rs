use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{rngs::OsRng, RngCore};
use sha2::{Digest, Sha256};
use std::{
    io::{BufRead, BufReader, ErrorKind, Read, Write},
    net::{TcpListener, TcpStream},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use url::Url;

pub(super) const SCOPES:&str="https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly";
const LOCAL_ERROR:&str="Cutline could not open a local sign-in callback. Check local network permissions and try again.";
const BROWSER_ERROR: &str = "Could not launch your default browser for Google sign-in.";

pub(super) struct Grant {
    pub code: String,
    pub verifier: String,
    pub redirect: String,
}

fn nonce() -> Result<String, String> {
    let mut bytes = [0; 32];
    OsRng
        .try_fill_bytes(&mut bytes)
        .map_err(|_| "Could not create a secure sign-in request.")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn consent_url(client: &str, redirect: &str, state: &str, verifier: &str) -> Result<Url, String> {
    let mut url =
        Url::parse("https://accounts.google.com/o/oauth2/v2/auth").map_err(|_| BROWSER_ERROR)?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier));
    url.query_pairs_mut().extend_pairs([
        ("client_id", client),
        ("redirect_uri", redirect),
        ("response_type", "code"),
        ("scope", SCOPES),
        ("code_challenge_method", "S256"),
        ("code_challenge", &challenge),
        ("state", state),
        ("access_type", "offline"),
        ("prompt", "select_account consent"),
    ]);
    Ok(url)
}

// Ignore unrelated requests (including browser prefetches) until we receive
// a single, state-bound result. Never echo a URL, authorization code or error.
fn callback(target: &str, state: &str) -> Option<Result<String, String>> {
    let query = target.strip_prefix("/?")?;
    let mut valid = false;
    let mut result = None;
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        match key.as_ref() {
            "state" if !valid && value == state => valid = true,
            "code" if result.is_none() && !value.is_empty() => {
                result = Some(Ok(value.into_owned()))
            }
            "error" if result.is_none() => {
                result = Some(Err(if value == "access_denied" {
                    "Google sign-in was cancelled.".into()
                } else {
                    "Google did not approve sign-in. Check the desktop OAuth client and try again."
                        .into()
                }))
            }
            "state" | "code" | "error" => return None,
            _ => {}
        }
    }
    result.filter(|_| valid)
}

fn receive(mut stream: TcpStream, state: &str) -> Option<Result<String, String>> {
    // Some platforms propagate the listener's nonblocking flag. A browser
    // may send the request line after accept() has already returned.
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    stream
        .set_write_timeout(Some(Duration::from_secs(2)))
        .ok()?;
    let mut line = String::new();
    let mut request = BufReader::new((&stream).take(8192));
    request.read_line(&mut line).ok()?;
    let target = line.strip_prefix("GET ")?.strip_suffix(" HTTP/1.1\r\n")?;
    let result = callback(target, state);
    loop {
        line.clear();
        if request.read_line(&mut line).ok()? == 0 {
            return None;
        }
        if line == "\r\n" {
            break;
        }
    }
    let (status, body) = if result.is_some() {
        (
            "200 OK",
            "Return to Cutline to check the sign-in result. You can close this tab.",
        )
    } else {
        ("400 Bad Request", "Unexpected callback.")
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\n\
         Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n\r\n{body}"
    );
    result
}

pub(super) fn request_code(client: &str) -> Result<Grant, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|_| LOCAL_ERROR)?;
    listener.set_nonblocking(true).map_err(|_| LOCAL_ERROR)?;
    let redirect = format!(
        "http://{}/",
        listener.local_addr().map_err(|_| LOCAL_ERROR)?
    );
    let verifier = nonce()?;
    let state = nonce()?;
    let url = consent_url(client, &redirect, &state, &verifier)?;
    let opened = Command::new("/usr/bin/open")
        .arg(url.as_str())
        .stderr(Stdio::null())
        .status()
        .map_err(|_| BROWSER_ERROR)?;
    if !opened.success() {
        return Err(BROWSER_ERROR.into());
    }
    let deadline = Instant::now() + Duration::from_secs(180);
    while Instant::now() < deadline {
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(result) = receive(stream, &state) {
                    return Ok(Grant {
                        code: result?,
                        verifier,
                        redirect,
                    });
                }
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(75)),
            Err(_) => return Err(LOCAL_ERROR.into()),
        }
    }
    Err("Google sign-in timed out. Connect again when you are ready.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn uses_pkce_s256_and_only_the_two_required_scopes() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let redirect = "http://127.0.0.1:40354/";
        let url = consent_url("desktop", redirect, "unique", verifier).unwrap();
        let params = url.query_pairs().collect::<HashMap<_, _>>();
        assert_eq!(url.host_str(), Some("accounts.google.com"));
        assert_eq!(params["redirect_uri"], redirect);
        assert_eq!(params["state"], "unique");
        assert_eq!(params["code_challenge_method"], "S256");
        assert_eq!(
            params["code_challenge"],
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        assert!(!url.as_str().contains(verifier));
        assert_eq!(params["scope"].split_whitespace().count(), 2);
        assert!(params["scope"].contains("youtube.upload"));
        assert!(params["scope"].contains("youtube.readonly"));
    }

    #[test]
    fn callback_rejects_forged_or_ambiguous_requests() {
        assert_eq!(
            callback("/?code=a%2Bb&state=ok", "ok").unwrap().unwrap(),
            "a+b"
        );
        assert!(callback("/?state=ok&error=access_denied", "ok")
            .unwrap()
            .is_err());
        for target in [
            "/favicon.ico",
            "/?code=code",
            "/?code=code&state=other",
            "//bad.host/?state=ok&code=bad",
            "/?code=code&state=ok&state=other",
            "/?state=ok&code=a&code=b",
        ] {
            assert!(callback(target, "ok").is_none());
        }
    }

    #[test]
    fn handles_a_delayed_request_on_a_nonblocking_loopback_socket() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let mut browser = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (incoming, _) = listener.accept().unwrap();
        incoming.set_nonblocking(true).unwrap();
        let sender = thread::spawn(move || {
            thread::sleep(Duration::from_millis(75));
            browser
                .write_all(b"GET /?state=expected&code=fake HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                .unwrap();
            let mut page = String::new();
            browser.read_to_string(&mut page).unwrap();
            assert!(page.starts_with("HTTP/1.1 200"));
            assert!(!page.contains("fake"));
        });
        assert_eq!(receive(incoming, "expected").unwrap().unwrap(), "fake");
        sender.join().unwrap();
    }
}
