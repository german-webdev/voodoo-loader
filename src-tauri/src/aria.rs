use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

pub struct Aria {
    child: Child,
    bootstrap: Option<super::dht::Bootstrap>,
    #[cfg(windows)]
    shutting_down: bool,
    client: Client,
    endpoint: String,
    token: String,
}

pub fn binary() -> Result<PathBuf, String> {
    let name = if cfg!(windows) {
        "voodoo-aria2c.exe"
    } else if env!("CARGO_PKG_VERSION").contains("-beta.") {
        "voodoo-aria2c-beta"
    } else {
        "voodoo-aria2c"
    };
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let packaged = exe.with_file_name(name);
    if packaged.is_file() {
        return Ok(packaged);
    }
    #[cfg(debug_assertions)]
    if let Some(bin) = std::env::var_os("VOODOO_ARIA2C") {
        return Ok(PathBuf::from(bin));
    }
    #[cfg(target_os = "linux")]
    if Path::new("/usr/bin/aria2c").is_file() {
        return Ok("/usr/bin/aria2c".into());
    }
    Err("aria2c не найден. Переустановите Voodoo Loader вместе с движком.".into())
}

impl Aria {
    #[cfg(test)]
    pub fn spawn(bin: &Path, offline: bool) -> Result<Self, String> {
        Self::start(bin, offline, None)
    }

    pub fn online(bin: &Path, data: Option<&Path>) -> Result<Self, String> {
        Self::start(bin, false, data)
    }

    fn start(bin: &Path, offline: bool, data: Option<&Path>) -> Result<Self, String> {
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(5))
            .build()
            .map_err(|e| e.to_string())?;
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .and_then(|s| s.local_addr())
            .map_err(|e| e.to_string())?
            .port();
        let secret = format!(
            "{:032x}{:032x}",
            rand::random::<u128>(),
            rand::random::<u128>()
        );
        let mut config = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
        writeln!(config, "rpc-secret={secret}").map_err(|e| e.to_string())?;
        let mut cmd = Command::new(bin);
        cmd.arg(format!("--conf-path={}", config.path().display()))
            .arg(format!("--rpc-listen-port={port}"))
            .arg(format!("--stop-with-process={}", std::process::id()))
            .args([
                "--enable-rpc=true",
                "--rpc-listen-all=false",
                "--rpc-allow-origin-all=false",
                "--rpc-save-upload-metadata=false",
                "--rpc-max-request-size=32M",
                "--no-netrc=true",
                "--file-allocation=none",
                "--seed-time=0",
                "--bt-tracker-connect-timeout=8",
                "--bt-tracker-timeout=15",
                "--max-concurrent-downloads=1000",
                "--allow-overwrite=false",
                "--auto-file-renaming=true",
                "--follow-metalink=false",
                "--follow-torrent=false",
                "--summary-interval=0",
                "--enable-color=false",
                "--max-tries=4",
                "--retry-wait=2",
                "--auto-save-interval=2",
                "--max-download-result=10000",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let bootstrap = data.map(|dir| super::dht::Bootstrap::new(dir.join("dht-v3.dat")));
        if offline {
            cmd.args([
                "--enable-dht=false",
                "--enable-dht6=false",
                "--bt-enable-lpd=false",
                "--enable-peer-exchange=false",
            ]);
        } else {
            if let Some(cache) = &bootstrap {
                cmd.arg(format!("--dht-file-path={}", cache.path.display()));
            }
            cmd.args([
                "--enable-dht=true",
                "--dht-entry-point=dht.transmissionbt.com:6881",
                "--enable-peer-exchange=true",
            ]);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let child = cmd.spawn().map_err(|e| format!("aria2c: {e}"))?;
        let mut rpc = Self {
            child,
            bootstrap,
            #[cfg(windows)]
            shutting_down: false,
            client,
            endpoint: format!("http://127.0.0.1:{port}/jsonrpc"),
            token: format!("token:{secret}"),
        };
        for _ in 0..100 {
            if let Some(exit) = rpc.child.try_wait().map_err(|e| e.to_string())? {
                return Err(format!("aria2c завершился при запуске: {exit}"));
            }
            if let Ok(v) = rpc.call("getVersion", vec![]) {
                if !v["enabledFeatures"]
                    .as_array()
                    .is_some_and(|fs| fs.iter().any(|f| f == "BitTorrent"))
                {
                    return Err("aria2c: нет поддержки BitTorrent".into());
                }
                return Ok(rpc);
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        Err("aria2c: нет ответа при запуске".into())
    }

    pub fn call(&self, method: &str, mut params: Vec<Value>) -> Result<Value, String> {
        params.insert(0, json!(self.token));
        let body =
            json!({"jsonrpc":"2.0","id":"vl","method":format!("aria2.{method}"),"params":params});
        let response: Value = self
            .client
            .post(&self.endpoint)
            .json(&body)
            .send()
            .and_then(|r| r.json())
            .map_err(|_| "aria2c: нет ответа от локального движка")?;
        response
            .get("result")
            .cloned()
            .ok_or_else(|| format!("aria2c: {} ({})", method, response["error"]["code"]))
    }

    pub fn healthy(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    #[cfg(windows)]
    pub fn shutdown(mut self) -> bool {
        self.shutting_down = true;
        if let Ok(Some(status)) = self.child.try_wait() {
            return status.success();
        }
        // Only our authenticated RPC endpoint and our Child handle. On timeout
        // veto the update and leave --stop-with-process as the final fallback.
        let accepted = self.call("shutdown", vec![]).is_ok_and(|v| v == "OK");
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        loop {
            match self.child.try_wait() {
                Ok(Some(status)) => {
                    // aria2 reports transfer results (e.g. 7 for incomplete
                    // downloads), not whether the RPC shutdown succeeded.
                    #[cfg(test)]
                    eprintln!("aria2 shutdown: accepted={accepted}, {status}");
                    return accepted && matches!(status.code(), Some(0..=32));
                }
                Ok(None) if std::time::Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(50));
                }
                _ => return false,
            }
        }
    }
}

impl Drop for Aria {
    fn drop(&mut self) {
        #[cfg(windows)]
        if self.shutting_down {
            return;
        }
        if self.healthy() {
            if self.call("forceShutdown", vec![]).is_ok() {
                for _ in 0..100 {
                    if !self.healthy() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
            }
            if self.healthy() {
                let _ = self.child.kill();
            }
        }
        let _ = self.child.wait();
    }
}

#[derive(Default, Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Options {
    pub connections: u32,
    pub max_connections_per_server: u32,
    pub splits: u32,
    pub chunk_size: String,
    pub user_agent: String,
    pub file_name: Option<String>,
    pub torrent: Option<std::sync::Arc<String>>,
    pub selection: Vec<usize>,
}

pub fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.trim() == name
        && !name.ends_with('.')
        && !name
            .chars()
            .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
        && !matches!(
            name.split('.')
                .next()
                .unwrap_or("")
                .to_ascii_uppercase()
                .as_str(),
            "NUL"
                | "PRN"
                | "CON"
                | "AUX"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        )
}

pub fn validate_url(raw: &str) -> Result<(), String> {
    let bad = "Нужна ссылка HTTP(S), FTP или magnet с BitTorrent v1";
    if raw.chars().any(char::is_control) {
        return Err(bad.into());
    }
    let u = url::Url::parse(raw).map_err(|_| bad)?;
    match u.scheme() {
        "http" | "https" | "ftp"
            if u.host_str().is_some() && u.username().is_empty() && u.password().is_none() =>
        {
            Ok(())
        }
        "magnet"
            if u.query_pairs().any(|(k, v)| {
                k == "xt"
                    && v.to_lowercase().strip_prefix("urn:btih:").is_some_and(|h| {
                        h.len() == 40 && h.bytes().all(|b| b.is_ascii_hexdigit())
                            || h.len() == 32
                                && h.bytes()
                                    .all(|b| b.is_ascii_alphabetic() || (b'2'..=b'7').contains(&b))
                    })
            }) =>
        {
            Ok(())
        }
        _ => Err(bad.into()),
    }
}

#[derive(serde::Deserialize)]
struct Metainfo {
    info: Info,
}
#[derive(serde::Deserialize)]
struct Info {
    name: String,
    length: Option<u64>,
    files: Option<Vec<TorrentFile>>,
    pieces: serde_bytes::ByteBuf,
}
#[derive(serde::Deserialize)]
struct TorrentFile {
    path: Vec<String>,
    length: u64,
}

#[derive(serde::Serialize)]
pub struct TorrentDetails {
    pub name: String,
    pub files: Vec<(String, u64)>,
}

#[tauri::command]
pub fn inspect_torrent(data: String) -> Result<TorrentDetails, String> {
    parse(&data)
}

pub fn parse(data: &str) -> Result<TorrentDetails, String> {
    let bad = "Некорректный .torrent или неподдерживаемый формат (нужен BitTorrent v1)";
    if data.len() > 12 * 1024 * 1024 {
        return Err("Размер .torrent превышает 9 МБ".into());
    }
    let raw = STANDARD.decode(data).map_err(|_| bad)?;
    let info = serde_bencode::from_bytes::<Metainfo>(&raw)
        .map_err(|_| bad)?
        .info;
    if !safe_name(&info.name) || info.pieces.is_empty() || info.pieces.len() % 20 != 0 {
        return Err(bad.into());
    }
    let mut files = vec![];
    if let Some(list) = info.files {
        for entry in list {
            if entry.path.is_empty() || entry.path.iter().any(|s| !safe_name(s)) {
                return Err(bad.into());
            }
            files.push((entry.path.join("/"), entry.length));
        }
    } else {
        files.push((info.name.clone(), info.length.ok_or(bad)?));
    }
    if files.is_empty() {
        return Err(bad.into());
    }
    Ok(TorrentDetails {
        name: info.name,
        files,
    })
}

impl Aria {
    pub fn ready_for(&mut self, item: &super::QueueItem) -> bool {
        let Some(bootstrap) = self.bootstrap.as_mut() else {
            return true;
        };
        let url = item.url.split(['?', '#']).next().unwrap_or_default();
        if item.options.torrent.is_none()
            && !url.eq_ignore_ascii_case("magnet:")
            && !url.to_ascii_lowercase().ends_with(".torrent")
        {
            return true;
        }
        bootstrap.ready()
    }

    pub fn add(&self, item: &mut super::QueueItem) -> Result<String, String> {
        let dir = super::files::stage(item)?;
        let o = &item.options;
        let connections = if o.max_connections_per_server > 0 {
            o.max_connections_per_server
        } else {
            o.connections
        };
        let mut options = json!({
            "dir":dir, "max-connection-per-server":connections.clamp(1,16).to_string(),
            "split":o.splits.clamp(1,64).to_string(),"check-integrity":"true",
            "continue":"false","always-resume":"true", "allow-overwrite":"false",
            "auto-file-renaming":"true",
        });
        if !o.chunk_size.is_empty() {
            options["min-split-size"] = json!(o.chunk_size);
        }
        if !o.user_agent.is_empty() {
            options["user-agent"] = json!(o.user_agent);
        }
        let reply = if let Some(data) = &o.torrent {
            if !o.selection.is_empty() {
                options["select-file"] = json!(o
                    .selection
                    .iter()
                    .map(|n| n.to_string())
                    .collect::<Vec<_>>()
                    .join(","));
            }
            self.call("addTorrent", vec![json!(data.as_str()), json!([]), options])?
        } else {
            validate_url(&item.url)?;
            let remote_torrent = item
                .url
                .split(['?', '#'])
                .next()
                .unwrap_or("")
                .to_ascii_lowercase()
                .ends_with(".torrent");
            if remote_torrent {
                options["follow-torrent"] = json!("mem");
            }
            self.call("addUri", vec![json!([item.url]), options])?
        };
        reply
            .as_str()
            .map(str::to_owned)
            .ok_or("aria2c: нет GID".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_bad_sources_and_unsafe_names() {
        for raw in [
            "file:///tmp/file",
            "magnet:?xt=urn:btih:bad",
            "https://user:pass@example.com/",
        ] {
            assert!(validate_url(raw).is_err());
        }
        for name in ["..", "../target", "CON.txt", "foo:bar", "a\\b"] {
            assert!(!safe_name(name));
        }
        assert!(parse("YWJj").is_err());
    }
}
