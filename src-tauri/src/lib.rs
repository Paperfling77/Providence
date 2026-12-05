use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

/// Local port the AI-assistant bridge listens on (127.0.0.1 only).
const BRIDGE_PORT: u16 = 47319;

/// Requests from the MCP server waiting for the app's answer, by id.
#[derive(Default)]
struct Bridge {
  pending: Mutex<HashMap<u64, mpsc::Sender<String>>>,
  next: AtomicU64,
}

/// Called by the app's window with the result of a tool call.
#[tauri::command]
fn mcp_respond(state: State<'_, Arc<Bridge>>, id: u64, body: String) {
  if let Some(tx) = state.pending.lock().unwrap().remove(&id) {
    let _ = tx.send(body);
  }
}

/**
 * The AI-assistant bridge. The MCP server (mcp/server.ts) never opens the database itself: it
 * sends each tool call here, the app's window runs it with the app's own data code, and the
 * answer goes back. So the app is the only program that ever writes the database.
 *
 * Only plain local requests are accepted: 127.0.0.1, a matching Host header, no browser Origin,
 * and the X-Providence-Bridge header (web pages can't send that cross-site without permission).
 */
fn start_bridge(app: AppHandle, bridge: Arc<Bridge>) {
  std::thread::spawn(move || {
    let listener = match TcpListener::bind(("127.0.0.1", BRIDGE_PORT)) {
      Ok(l) => l,
      Err(e) => {
        log::warn!("AI-assistant bridge not started (port {BRIDGE_PORT} busy?): {e}");
        return;
      }
    };
    for stream in listener.incoming().flatten() {
      let app = app.clone();
      let bridge = bridge.clone();
      std::thread::spawn(move || {
        let _ = handle(stream, &app, &bridge);
      });
    }
  });
}

fn reply(stream: &mut TcpStream, status: &str, body: &str) -> std::io::Result<()> {
  write!(
    stream,
    "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
    body.len()
  )
}

fn handle(mut stream: TcpStream, app: &AppHandle, bridge: &Bridge) -> std::io::Result<()> {
  stream.set_read_timeout(Some(Duration::from_secs(30)))?;
  let mut reader = BufReader::new(stream.try_clone()?);
  let mut line = String::new();
  reader.read_line(&mut line)?;
  let mut parts = line.split_whitespace();
  let (method, path) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));

  let mut length = 0usize;
  let mut host_ok = false;
  let mut marked = false;
  let mut has_origin = false;
  loop {
    let mut h = String::new();
    if reader.read_line(&mut h)? == 0 || h == "\r\n" || h == "\n" {
      break;
    }
    let (name, value) = match h.split_once(':') {
      Some((n, v)) => (n.trim().to_ascii_lowercase(), v.trim().to_string()),
      None => continue,
    };
    match name.as_str() {
      "content-length" => length = value.parse().unwrap_or(0),
      "host" => host_ok = value == format!("127.0.0.1:{BRIDGE_PORT}") || value == format!("localhost:{BRIDGE_PORT}"),
      "x-providence-bridge" => marked = value == "1",
      "origin" => has_origin = true,
      _ => {}
    }
  }
  if !host_ok || !marked || has_origin {
    return reply(&mut stream, "403 Forbidden", r#"{"text":"Not allowed.","isError":true}"#);
  }
  if method == "GET" && path == "/ping" {
    let version = app.package_info().version.to_string();
    return reply(&mut stream, "200 OK", &format!(r#"{{"app":"providence","version":"{version}"}}"#));
  }
  if method != "POST" || path != "/tool" || length > 64 * 1024 * 1024 {
    return reply(&mut stream, "404 Not Found", r#"{"text":"Unknown request.","isError":true}"#);
  }
  let mut body = vec![0u8; length];
  reader.read_exact(&mut body)?;
  let body = String::from_utf8_lossy(&body).to_string();

  let id = bridge.next.fetch_add(1, Ordering::SeqCst);
  let (tx, rx) = mpsc::channel();
  bridge.pending.lock().unwrap().insert(id, tx);
  let _ = app.emit("mcp-request", serde_json::json!({ "id": id, "body": body }));
  match rx.recv_timeout(Duration::from_secs(300)) {
    Ok(answer) => reply(&mut stream, "200 OK", &answer),
    Err(_) => {
      bridge.pending.lock().unwrap().remove(&id);
      reply(&mut stream, "504 Gateway Timeout", r#"{"text":"Providence didn't answer in time. Is it still open?","isError":true}"#)
    }
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let bridge = Arc::new(Bridge::default());
  tauri::Builder::default()
    .plugin(tauri_plugin_sql::Builder::default().build())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_opener::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_process::init())
    .manage(bridge.clone())
    .invoke_handler(tauri::generate_handler![mcp_respond])
    .setup(move |app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      start_bridge(app.handle().clone(), bridge.clone());
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
