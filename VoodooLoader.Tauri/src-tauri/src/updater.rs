use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::{digest, signature};
use semver::Version;
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::ipc::Channel;

const ROOT: &str = "https://github.com/german-webdev/voodoo-loader/releases/download";
const KEY: &str = include_str!("../update-public.key");
const MAX_BYTES: u64 = 128 * 1024 * 1024;

#[derive(Default)]
pub struct Updater {
    busy: AtomicBool,
    #[cfg(windows)]
    pending: Mutex<Option<Package>>,
    #[cfg(target_os = "linux")]
    launch: Mutex<Option<&'static str>>,
}
struct Package {
    dir: tempfile::TempDir,
    checksum: String,
}

#[cfg(windows)]
pub fn check_setup(app: &AppHandle, store: &QueueStore, save_failed: &mut bool) -> bool {
    let Some(signal) = app.try_state::<setup::Shutdown>() else {
        return false;
    };
    if !signal.requested() {
        *save_failed = false;
        return false;
    }
    // Serialize manual and in-app updates. Don't close on a failed pre-save.
    let updater = app.state::<Updater>();
    if *save_failed || updater.busy.swap(true, Ordering::AcqRel) {
        return false;
    }
    let result = {
        let _gate = store.gate.lock().unwrap();
        session::checkpoint(store, &mut Vec::new())
    };
    if let Err(e) = result {
        *save_failed = true;
        updater.busy.store(false, Ordering::Release);
        let _ = app.emit(
            "desktop-error",
            format!("Не удалось сохранить очередь: {e}"),
        );
        return false;
    }
    if !signal.requested() {
        updater.busy.store(false, Ordering::Release);
        return false;
    }
    app.exit(0);
    true
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    phase: &'static str,
    percent: u8,
}

fn target(tag: &str, beta: bool, current: &str) -> Result<String, String> {
    let bad = "version";
    let next = Version::parse(tag.strip_prefix('v').ok_or(bad)?).map_err(|_| bad)?;
    let installed = Version::parse(current).map_err(|_| bad)?;
    if next <= installed || !next.build.is_empty() || tag != format!("v{next}") {
        return Err(bad.into());
    }
    if !next.pre.is_empty() {
        let n = next.pre.as_str().strip_prefix("beta.").ok_or(bad)?;
        if !beta
            || !n.bytes().all(|c| c.is_ascii_digit())
            || n.parse::<u64>().unwrap_or_default() == 0
        {
            return Err(bad.into());
        }
    }
    let suffix = if cfg!(windows) {
        "windows-x64-setup.exe"
    } else {
        "ubuntu-x64.deb"
    };
    Ok(format!("VoodooLoader-{next}-{suffix}"))
}

fn verified_sum(key: &[u8], manifest: &[u8], sig: &[u8], name: &str) -> Result<String, String> {
    signature::UnparsedPublicKey::new(&signature::ED25519, key)
        .verify(manifest, sig)
        .map_err(|_| "signature")?;
    let data = std::str::from_utf8(manifest).map_err(|_| "signature")?;
    let mut lines = data
        .lines()
        .filter_map(|line| line.split_once("  "))
        .filter(|(_, path)| *path == name);
    let (sum, _) = lines.next().ok_or("package")?;
    if lines.next().is_some() || sum.len() != 64 || !sum.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("signature".into());
    }
    Ok(sum.into())
}

fn check(bytes: &[u8], expected: &str) -> Result<(), String> {
    let hash = digest::digest(&digest::SHA256, bytes);
    let hex = hash
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    if hex != expected {
        return Err("checksum".into());
    }
    Ok(())
}

fn file_name() -> &'static str {
    if cfg!(windows) {
        "update.exe"
    } else {
        "update.deb"
    }
}
impl Package {
    fn path(&self) -> std::path::PathBuf {
        self.dir.path().join(file_name())
    }
    fn validate(&self) -> Result<(), String> {
        let bytes = std::fs::read(self.path()).map_err(|_| "disk")?;
        check(&bytes, &self.checksum)
    }
}

fn download(tag: &str, name: &str, channel: &Channel<Progress>) -> Result<Package, String> {
    let client = reqwest::blocking::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(180))
        .connect_timeout(Duration::from_secs(15))
        .user_agent("VoodooLoader-Updater")
        .build()
        .map_err(|_| "network")?;
    let fetch = |asset: &str| {
        client
            .get(format!("{ROOT}/{tag}/{asset}"))
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|_| "network")
    };
    let small = |asset: &str| -> Result<Vec<u8>, String> {
        let mut bytes = Vec::new();
        fetch(asset)?
            .take(16385)
            .read_to_end(&mut bytes)
            .map_err(|_| "network")?;
        if bytes.len() > 16384 {
            return Err("signature".into());
        }
        Ok(bytes)
    };
    let key = URL_SAFE_NO_PAD
        .decode(KEY.trim())
        .map_err(|_| "signature")?;
    let checksum = verified_sum(
        &key,
        &small("SHA256SUMS.txt")?,
        &small("SHA256SUMS.txt.sig")?,
        name,
    )?;
    let mut resp = fetch(name)?;
    let total = resp.content_length().unwrap_or_default();
    if total > MAX_BYTES {
        return Err("package".into());
    }
    let mut bytes = Vec::new();
    let mut buf = [0; 65536];
    let mut prev = None;
    loop {
        let n = resp.read(&mut buf).map_err(|_| "network")?;
        if n == 0 {
            break;
        }
        if bytes.len() as u64 + n as u64 > MAX_BYTES {
            return Err("package".into());
        }
        bytes.extend_from_slice(&buf[..n]);
        let percent = (bytes.len() as u64 * 100)
            .checked_div(total)
            .unwrap_or_default()
            .min(100) as u8;
        if prev != Some(percent) {
            let _ = channel.send(Progress {
                phase: "download",
                percent,
            });
            prev = Some(percent);
        }
    }
    let _ = channel.send(Progress {
        phase: "verify",
        percent: 100,
    });
    check(&bytes, &checksum)?;
    let package = Package {
        dir: tempfile::Builder::new()
            .prefix("voodoo-update-")
            .tempdir()
            .map_err(|_| "disk")?,
        checksum,
    };
    std::fs::write(package.path(), &bytes).map_err(|_| "disk")?;
    package.validate()?;
    Ok(package)
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    tag: String,
    beta: bool,
    progress: Channel<Progress>,
) -> Result<(), String> {
    let state = app.state::<Updater>();
    if state.busy.swap(true, Ordering::AcqRel) {
        return Err("busy".into());
    }
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let name = target(&tag, beta, env!("CARGO_PKG_VERSION"))?;
        let package = download(&tag, &name, &progress)?;
        let _ = progress.send(Progress {
            phase: "save",
            percent: 100,
        });
        let store = handle.state::<Arc<QueueStore>>();
        {
            let _gate = store.gate.lock().unwrap();
            session::checkpoint(&store, &mut Vec::new()).map_err(|_| "session".to_string())?;
        }
        let _ = progress.send(Progress {
            phase: "install",
            percent: 100,
        });
        #[cfg(windows)]
        {
            *handle.state::<Updater>().pending.lock().unwrap() = Some(package);
            handle.exit(0);
        }
        #[cfg(target_os = "linux")]
        {
            let status = std::process::Command::new("/usr/bin/pkexec")
                .arg("/usr/bin/dpkg")
                .arg("-i")
                .arg(package.path())
                .status()
                .map_err(|_| "permission".to_string())?;
            if !status.success() {
                return Err("install".to_string());
            }
            let executable = if tag.contains("-beta.") {
                "/usr/bin/voodooloader-beta"
            } else {
                "/usr/bin/voodooloadertauri"
            };
            if !std::path::Path::new(executable).is_file() {
                return Err("launch".to_string());
            }
            // After dpkg replaces the executable, /proc/self/exe may point to a deleted inode.
            *handle.state::<Updater>().launch.lock().unwrap() = Some(executable);
            handle.exit(0);
        }
        Ok(())
    })
    .await
    .unwrap_or_else(|_| Err("install".into()));
    if result.is_err() {
        state.busy.store(false, Ordering::Release)
    }
    result
}

#[cfg(target_os = "linux")]
pub fn after_shutdown(app: &AppHandle, queue_saved: bool) {
    let Some(executable) = app.state::<Updater>().launch.lock().unwrap().take() else {
        return;
    };
    if !queue_saved || std::process::Command::new(executable).spawn().is_err() {
        rfd::MessageDialog::new().set_title("Voodoo Loader")
            .set_description("Обновление установлено. Проверьте очередь после ручного запуска. / Update installed. Start the app manually and check your queue.")
            .set_level(rfd::MessageLevel::Warning).show();
    }
}

#[cfg(windows)]
pub fn after_shutdown(app: &AppHandle, ready: bool) {
    let Some(package) = app.state::<Updater>().pending.lock().unwrap().take() else {
        return;
    };
    // NSIS still needs to wait for this application's own image to be released.
    if ready && package.validate().is_ok() {
        let path = package.path();
        if std::process::Command::new(&path)
            .current_dir(package.dir.path())
            .args(["/P", "/UPDATE", "/R", "/ARGS"])
            .spawn()
            .is_ok()
        {
            // The installer must still be readable after this process exits.
            let _ = package.dir.keep();
            return;
        }
    }
    rfd::MessageDialog::new().set_title("Voodoo Loader")
        .set_description("Обновление отменено. Проверьте сохранение очереди, остановку aria2c и установщик. / Update cancelled. Check queue save, aria2c shutdown and installer.")
        .set_level(rfd::MessageLevel::Error).show();
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::KeyPair;

    #[test]
    fn accepts_node_release_signer_fixture() {
        // Produced by scripts/sign-update.cjs with an ephemeral, non-production key.
        let key = URL_SAFE_NO_PAD
            .decode("X_pR6UzutAAoeQ2gpw3NjIkSEB6InrWpU4k5N9cC388")
            .unwrap();
        let sig=URL_SAFE_NO_PAD.decode("sK75HSXoJSTXZ-DHj8L79FS1aVTv0VHhvgD5V2EONAltNEbQpbNhUAYMM2ijSqXbXyNEIZ12iE36TBuxl2uzAQ").unwrap();
        let data = b"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  setup.exe\n";
        let sum = verified_sum(&key, data, &sig, "setup.exe").unwrap();
        assert!(check(b"abc", &sum).is_ok());
        assert!(verified_sum(
            &URL_SAFE_NO_PAD.decode(KEY.trim()).unwrap(),
            data,
            &sig,
            "setup.exe"
        )
        .is_err());
    }
    #[test]
    fn only_upgrades_for_selected_channel() {
        for value in [
            "v0.2.0",
            "v0.3.0-beta.3",
            "v0.3.0-rc.1",
            "v1.0.0-beta.0",
            "v1.0.0+build",
            "v2.0.0/other",
            "https://example.org",
        ] {
            assert!(target(value, true, "0.3.0-beta.3").is_err());
        }
        assert!(target("v0.3.0-beta.4", false, "0.3.0-beta.3").is_err());
        assert!(target("v0.3.0-beta.10", true, "0.3.0-beta.3").is_ok());
        assert!(target("v0.3.0", false, "0.3.0-beta.3").is_ok());
    }
    #[test]
    fn require_signature_version_and_matching_bytes() {
        assert_eq!(URL_SAFE_NO_PAD.decode(KEY.trim()).unwrap().len(), 32);
        let key = signature::Ed25519KeyPair::from_seed_unchecked(&[23; 32]).unwrap();
        let data = b"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  setup.exe\n";
        let sig = key.sign(data);
        let public = key.public_key().as_ref();
        let sum = verified_sum(public, data, sig.as_ref(), "setup.exe").unwrap();
        assert!(check(b"abc", &sum).is_ok());
        assert!(check(b"abd", &sum).is_err());
        assert!(verified_sum(public, data, sig.as_ref(), "other.exe").is_err());
        assert!(verified_sum(public, data, &[0; 64], "setup.exe").is_err());
        assert!(verified_sum(public, &data[1..], sig.as_ref(), "setup.exe").is_err());
    }
}
