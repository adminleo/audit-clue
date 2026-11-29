//! Audit Clue desktop shell (desktop/README.md).
//!
//! Starts the bundled Bun backend on 127.0.0.1 with the user's own keys from the macOS Keychain and shows the web
//! app in a native window. Key values go from the Keychain into the backend's environment and nowhere else: not into
//! files, logs or the web page. The backend keeps every rule of the server (dry run, budget, request cache).

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, MenuItemKind};
use tauri::{AppHandle, Manager, RunEvent, State, Url, WebviewUrl, WebviewWindowBuilder};

const SERVICE: &str = "Audit Clue";
/// Keychain account → backend environment variable.
const SECRETS: [(&str, &str); 7] = [
    ("gemini_api_key", "GEMINI_API_KEY"),
    ("challenge_token", "AUDIT_CLUE_TOKEN"),
    // Only for an OpenAI-compatible endpoint that wants one; local Ollama or LM Studio need none.
    ("llm_api_key", "LLM_API_KEY"),
    // ClickHouse Cloud for processed results (leads, evidence, verdicts); the backend's config reads these.
    ("clickhouse_url", "CLICKHOUSE_URL"),
    ("clickhouse_user", "CLICKHOUSE_USER"),
    ("clickhouse_password", "CLICKHOUSE_PASSWORD"),
    // Optional; empty means audit_clue_dev_<dataset> (the app always runs AUDIT_CLUE_ENV=local).
    ("clickhouse_prefix", "CLICKHOUSE_DATABASE_PREFIX"),
];
/// First launch opens the invented sample company the backend writes on its own.
const DEFAULT_DATASET: &str = "local-sample";
const READY_TIMEOUT: Duration = Duration::from_secs(120);

/// Non-secret choices, in `<home>/settings.json`.
#[derive(Serialize, Deserialize, Default)]
struct Settings {
    dataset: Option<String>,
    dry_run: Option<bool>,
    #[serde(default)]
    budgets: BTreeMap<String, u64>,
    /// "gemini" (default) or "openai-compatible": an open-weights model behind `llm_base_url`.
    llm_provider: Option<String>,
    llm_base_url: Option<String>,
    llm_model: Option<String>,
}

struct Backend {
    home: PathBuf,
    payload: PathBuf,
    /// Per-launch secret: only the window that got it from us can open a session.
    token: String,
    port: Arc<AtomicU16>,
    child: Mutex<Option<Child>>,
}

fn random_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).expect("no system randomness");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    Ok(listener.local_addr().map_err(|e| e.to_string())?.port())
}

/// Same names the backend accepts: practice, final, local-<name>.
fn valid_dataset(name: &str) -> bool {
    if name == "practice" || name == "final" {
        return true;
    }
    let Some(rest) = name.strip_prefix("local-") else { return false };
    let mut chars = rest.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit())
        && rest.len() <= 40
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn secret(account: &str) -> Option<String> {
    let value = keyring::Entry::new(SERVICE, account).ok()?.get_password().ok()?;
    let value = value.trim().to_string();
    (!value.is_empty()).then_some(value)
}

impl Backend {
    fn settings(&self) -> Settings {
        fs::read_to_string(self.home.join("settings.json"))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    fn save(&self, settings: &Settings) -> Result<(), String> {
        let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
        fs::write(self.home.join("settings.json"), json).map_err(|e| e.to_string())
    }

    fn stop(&self) {
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    /// (Re)starts the backend and waits until it answers; returns its port.
    fn start(&self) -> Result<u16, String> {
        self.stop();
        let settings = self.settings();
        let dataset = settings.dataset.clone().filter(|d| valid_dataset(d)).unwrap_or(DEFAULT_DATASET.into());
        let port = free_port()?;
        let logs = self.home.join("logs");
        fs::create_dir_all(&logs).map_err(|e| e.to_string())?;
        let log = File::create(logs.join("desktop-backend.log")).map_err(|e| e.to_string())?;

        let mut cmd = Command::new(self.payload.join("runtime").join("bun"));
        // --no-env-file: a stray .env must never feed the backend; everything it gets is set right here.
        cmd.arg("--no-env-file")
            .arg(self.payload.join("server").join("server.js"))
            .current_dir(&self.home)
            .env_clear()
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
            .env("HOME", std::env::var("HOME").unwrap_or_default())
            .env("TMPDIR", std::env::temp_dir())
            .env("AUDIT_CLUE_DESKTOP", "1")
            .env("AUDIT_CLUE_ENV", "local")
            .env("AUDIT_CLUE_HOME", &self.home)
            .env("AUDIT_CLUE_WEB_DIST", self.payload.join("web"))
            .env("AUDIT_CLUE_DESKTOP_TOKEN", &self.token)
            .env("PORT", port.to_string())
            // The release step-up runs on the local mock (no Vonage); the typed release and proof gate stay.
            .env("VONAGE_MODE", "mock")
            .env("AUDIT_CLUE_DATASET", &dataset)
            .env("AUDIT_CLUE_DRY_RUN", if settings.dry_run.unwrap_or(true) { "1" } else { "0" });
        if let Some(budget) = settings.budgets.get(&dataset) {
            cmd.env(format!("AUDIT_CLUE_BUDGET_{}", dataset.to_uppercase().replace('-', "_")), budget.to_string());
        }
        if settings.llm_provider.as_deref() == Some("openai-compatible") {
            cmd.env("LLM_PROVIDER", "openai-compatible")
                .env("LLM_BASE_URL", settings.llm_base_url.clone().unwrap_or_default())
                .env("LLM_MODEL", settings.llm_model.clone().unwrap_or_default());
        }
        for (account, var) in SECRETS {
            if let Some(value) = secret(account) {
                cmd.env(var, value);
            }
        }
        // We hold stdin: when this app ends, the backend's stdin closes and it exits too.
        cmd.stdin(Stdio::piped())
            .stdout(log.try_clone().map_err(|e| e.to_string())?)
            .stderr(log);
        let child = cmd.spawn().map_err(|e| format!("could not start the backend: {e}"))?;
        *self.child.lock().unwrap() = Some(child);
        self.port.store(port, Ordering::SeqCst);
        self.wait_ready(port)?;
        Ok(port)
    }

    fn wait_ready(&self, port: u16) -> Result<(), String> {
        let started = Instant::now();
        while started.elapsed() < READY_TIMEOUT {
            if let Some(child) = self.child.lock().unwrap().as_mut() {
                if let Ok(Some(status)) = child.try_wait() {
                    return Err(format!(
                        "The backend stopped ({status}). Details: {}",
                        self.home.join("logs").join("desktop-backend.log").display()
                    ));
                }
            }
            if health(port) {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(150));
        }
        Err("The backend did not answer in time.".into())
    }

    fn enter_url(&self, port: u16, next: &str) -> Url {
        let mut url = Url::parse(&format!("http://127.0.0.1:{port}/desktop/enter")).expect("valid url");
        url.query_pairs_mut().append_pair("token", &self.token).append_pair("next", next);
        url
    }
}

fn health(port: u16) -> bool {
    let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) else { return false };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    if stream.write_all(b"GET /api/health HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n").is_err() {
        return false;
    }
    let mut head = [0u8; 16];
    stream.read(&mut head).map(|n| head[..n].starts_with(b"HTTP/1.1 200")).unwrap_or(false)
}

/// Starts the backend and opens the app in the main window, or shows why it could not start.
fn launch(app: &AppHandle, next: &str) -> Result<(), String> {
    let backend = app.state::<Backend>();
    let window = app.get_webview_window("main").ok_or("no main window")?;
    match backend.start() {
        Ok(port) => window.navigate(backend.enter_url(port, next)).map_err(|e| e.to_string()),
        Err(message) => {
            let shown = serde_json::to_string(&message).unwrap_or_default();
            let _ = window.eval(&format!("document.getElementById('status').textContent = {shown}"));
            Err(message)
        }
    }
}

#[tauri::command]
fn set_secret(name: String, value: Option<String>) -> Result<(), String> {
    if !SECRETS.iter().any(|(account, _)| *account == name) {
        return Err("unknown key".into());
    }
    let entry = keyring::Entry::new(SERVICE, &name).map_err(|e| e.to_string())?;
    match value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
        Some(v) => entry.set_password(&v).map_err(|e| e.to_string()),
        None => match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        },
    }
}

#[tauri::command]
fn save_settings(backend: State<Backend>, dataset: String, dry_run: bool, budget: Option<u64>) -> Result<(), String> {
    if !valid_dataset(&dataset) {
        return Err(format!("{dataset} is not a dataset name (practice, final or local-<name>)"));
    }
    let mut settings = backend.settings();
    if let Some(budget) = budget {
        settings.budgets.insert(dataset.clone(), budget);
    }
    settings.dataset = Some(dataset);
    settings.dry_run = Some(dry_run);
    backend.save(&settings)
}

#[tauri::command]
fn save_llm(
    backend: State<Backend>,
    provider: String,
    base_url: Option<String>,
    model: Option<String>,
) -> Result<(), String> {
    let mut settings = backend.settings();
    match provider.as_str() {
        "gemini" => settings.llm_provider = None,
        "openai-compatible" => {
            let url = base_url.map(|u| u.trim().trim_end_matches('/').to_string()).unwrap_or_default();
            let parsed = Url::parse(&url).map_err(|_| format!("{url} is not a URL"))?;
            if !matches!(parsed.scheme(), "http" | "https") {
                return Err("the endpoint must be an http or https URL".into());
            }
            let model = model.map(|m| m.trim().to_string()).filter(|m| !m.is_empty()).ok_or("name the model")?;
            settings.llm_provider = Some(provider);
            settings.llm_base_url = Some(url);
            settings.llm_model = Some(model);
        }
        _ => return Err(format!("unknown provider {provider}")),
    }
    backend.save(&settings)
}

#[tauri::command]
async fn restart_backend(app: AppHandle, next: String) -> Result<(), String> {
    let next = if next.starts_with("/app") { next } else { "/app/cases".into() };
    tauri::async_runtime::spawn_blocking(move || launch(&app, &next)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_data_folder(backend: State<Backend>) -> Result<(), String> {
    let data = backend.home.join("data");
    fs::create_dir_all(&data).map_err(|e| e.to_string())?;
    Command::new("/usr/bin/open").arg(&data).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Opens an app page in the main window once the backend runs.
fn open_page(app: &AppHandle, path: &str) {
    let port = app.state::<Backend>().port.load(Ordering::SeqCst);
    let (Some(window), true) = (app.get_webview_window("main"), port != 0) else { return };
    if let Ok(url) = Url::parse(&format!("http://127.0.0.1:{port}{path}")) {
        let _ = window.navigate(url);
    }
}

/// Inside the window: the loading page and our own backend. Other web links open in the default browser.
fn allow_navigation(url: &Url, port: &AtomicU16) -> bool {
    if url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost") {
        return true;
    }
    if url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(port.load(Ordering::SeqCst))
    {
        return true;
    }
    if matches!(url.scheme(), "https" | "http" | "mailto") {
        let _ = Command::new("/usr/bin/open").arg(url.as_str()).spawn();
    }
    false
}

fn home_dir(app: &AppHandle) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let home = app.path().data_dir()?.join("Audit Clue");
    for dir in ["data", "cache", "state", "logs"] {
        fs::create_dir_all(home.join(dir))?;
    }
    Ok(home)
}

fn payload_dir(app: &AppHandle) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let payload = app.path().resource_dir()?.join("payload");
    if !Path::new(&payload.join("runtime").join("bun")).exists() {
        return Err(format!("backend missing in {} (run bun run desktop:build)", payload.display()).into());
    }
    Ok(payload)
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![set_secret, save_settings, save_llm, restart_backend, open_data_folder])
        .setup(|app| {
            let handle = app.handle().clone();
            let port = Arc::new(AtomicU16::new(0));
            app.manage(Backend {
                home: home_dir(&handle)?,
                payload: payload_dir(&handle)?,
                token: random_token(),
                port: port.clone(),
                child: Mutex::new(None),
            });
            // Settings… (⌘,) in the app menu, where Mac users look for it.
            let menu = Menu::default(&handle)?;
            if let Some(MenuItemKind::Submenu(about)) = menu.items()?.into_iter().next() {
                let settings = MenuItem::with_id(&handle, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
                about.insert(&settings, 2)?;
            }
            app.set_menu(menu)?;
            app.on_menu_event(|app, event| {
                if event.id() == "settings" {
                    open_page(app, "/app/settings");
                }
            });
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Audit Clue")
                .inner_size(1440.0, 900.0)
                .min_inner_size(1024.0, 680.0)
                .on_navigation(move |url| allow_navigation(url, &port))
                .build()?;
            thread::spawn(move || {
                if let Err(message) = launch(&handle, "/app/cases") {
                    eprintln!("audit-clue: {message}");
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the Audit Clue app")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(backend) = app.try_state::<Backend>() {
                    backend.stop();
                }
            }
        });
}
