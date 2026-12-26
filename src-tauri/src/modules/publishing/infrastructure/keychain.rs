use super::super::domain::{Account, Vault};
use security_framework::passwords::{
    delete_generic_password, get_generic_password, set_generic_password,
};

const SERVICE: &str = "studio.cutline.desktop.youtube";
const ACCOUNT: &str = "publishing-v1";
const NOT_FOUND: i32 = -25300;
const UNAVAILABLE: &str =
    "Cutline could not access macOS Keychain. Unlock your login keychain and allow access.";

// One Keychain item keeps the grant and its upload sessions together. No tokens,
// session URLs or user metadata go to the project database, UI or logs.
pub(crate) struct Keychain;
impl Vault for Keychain {
    fn load(&self) -> Result<Option<Account>, String> {
        match get_generic_password(SERVICE,ACCOUNT) {
            Ok(data)=>serde_json::from_slice(&data).map(Some).map_err(|_|"The saved YouTube connection is unreadable. Check Keychain Access before retrying.".into()),
            Err(e) if e.code()==NOT_FOUND=>Ok(None),
            Err(_)=>Err(UNAVAILABLE.into())
        }
    }
    fn save(&self, account: &Account) -> Result<(), String> {
        let data =
            serde_json::to_vec(account).map_err(|_| "Could not encode the YouTube connection.")?;
        set_generic_password(SERVICE, ACCOUNT, &data).map_err(|_| UNAVAILABLE.into())
    }
    fn erase(&self) -> Result<(), String> {
        match delete_generic_password(SERVICE, ACCOUNT) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == NOT_FOUND => Ok(()),
            Err(_) => Err(UNAVAILABLE.into()),
        }
    }
}
