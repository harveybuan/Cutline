use super::{blocking, Outcome};
use security_framework::passwords::{get_generic_password, set_generic_password};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
const SERVICE: &str = "studio.cutline.desktop.credentials";
#[derive(Default, Serialize, Deserialize)]
pub struct Config {
    pub client: String,
    pub secret: String,
}
pub fn read() -> Outcome<Config> {
    let mut c: Config = match get_generic_password(SERVICE, "google") {
        Ok(data) => serde_json::from_slice(&data)
            .map_err(|_| "Reset the Google credentials in Settings.")?,
        Err(e) if e.code() == -25300 => Config::default(),
        Err(_) => return Err("Allow Cutline to access its macOS Keychain entry.".into()),
    };
    if c.client.is_empty() {
        c.client = std::env::var("GOOGLE_CLIENT_ID").unwrap_or_default()
    }
    if c.secret.is_empty() {
        c.secret = std::env::var("GOOGLE_CLIENT_SECRET").unwrap_or_default()
    }
    Ok(c)
}
#[tauri::command]
pub async fn credentials(update: Option<Config>, reset: bool) -> Outcome<Value> {
    blocking(move || {
        let mut c = read()?;
        if update.is_some() || reset {
            if reset {
                c = Config::default()
            }
            if let Some(v) = update {
                if !v.client.is_empty() {
                    c.client = v.client
                }
                if !v.secret.is_empty() {
                    c.secret = v.secret
                }
            }
            set_generic_password(
                SERVICE,
                "google",
                &serde_json::to_vec(&c).map_err(crate::shared::msg)?,
            )
            .map_err(|_| "Could not write to macOS Keychain.")?;
        }
        Ok(json!({"Upload":!c.client.is_empty()&&!c.secret.is_empty()}))
    })
    .await
}
