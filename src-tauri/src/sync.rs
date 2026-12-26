use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Router,
    body::Bytes,
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::PathBuf,
    sync::Arc,
    net::UdpSocket,
};
use tokio::net::TcpListener;

#[derive(Clone)]
pub struct SyncState {
    pub vault_directory: PathBuf,
    pub token: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct SyncInfo {
    pub host: String,
    pub token: String,
}

fn get_local_ip() -> String {
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                return addr.ip().to_string();
            }
        }
    }
    "127.0.0.1".to_string()
}

pub async fn start_server(vault_directory: PathBuf) -> Result<SyncInfo, String> {
    println!("DEBUG: Inside sync::start_server");
    let token = crate::random_id();
    
    let state = Arc::new(SyncState {
        vault_directory,
        token: token.clone(),
    });

    let app = Router::new()
        .route("/handshake", get(handshake))
        .route("/notes", get(list_notes))
        .route("/notes/:id", get(download_note).post(upload_note))
        .with_state(state);

    println!("DEBUG: Binding TCP listener");
    let listener = match TcpListener::bind("0.0.0.0:0").await {
        Ok(l) => l,
        Err(e) => {
            println!("DEBUG: Bind failed: {}", e);
            return Err(format!("Failed to bind: {}", e));
        }
    };
    println!("DEBUG: Binding TCP listener using std::net");
    let std_listener = std::net::TcpListener::bind("0.0.0.0:0")
        .map_err(|e| format!("Failed to bind std socket: {}", e))?;
    std_listener.set_nonblocking(true)
        .map_err(|e| format!("Failed to set nonblocking: {}", e))?;
    let listener = tokio::net::TcpListener::from_std(std_listener)
        .map_err(|e| format!("Failed to convert to tokio socket: {}", e))?;
    
    let port = listener.local_addr().unwrap().port();
    println!("DEBUG: Getting local IP, port is {}", port);
    let ip = get_local_ip();
    let host = format!("{}:{}", ip, port);

    println!("DEBUG: Spawning axum");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    println!("DEBUG: Returning SyncInfo");
    Ok(SyncInfo { host, token })
}

fn check_auth(headers: &HeaderMap, token: &str) -> Result<(), StatusCode> {
    if let Some(auth) = headers.get("Authorization") {
        if let Ok(auth_str) = auth.to_str() {
            if auth_str == token {
                return Ok(());
            }
        }
    }
    Err(StatusCode::UNAUTHORIZED)
}

async fn handshake(
    State(state): State<Arc<SyncState>>,
    headers: HeaderMap,
) -> Result<&'static str, StatusCode> {
    check_auth(&headers, &state.token)?;
    Ok("ok")
}

async fn list_notes(
    State(state): State<Arc<SyncState>>,
    headers: HeaderMap,
) -> Result<axum::Json<Vec<String>>, StatusCode> {
    check_auth(&headers, &state.token)?;
    
    let mut notes = Vec::new();
    if let Ok(entries) = fs::read_dir(&state.vault_directory) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|v| v.to_str()) == Some("note") {
                if let Some(name) = path.file_stem().and_then(|v| v.to_str()) {
                    notes.push(name.to_string());
                }
            }
        }
    }
    Ok(axum::Json(notes))
}

async fn download_note(
    State(state): State<Arc<SyncState>>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Vec<u8>, StatusCode> {
    check_auth(&headers, &state.token)?;
    
    let path = state.vault_directory.join(format!("{}.note", id));
    fs::read(&path).map_err(|_| StatusCode::NOT_FOUND)
}

async fn upload_note(
    State(state): State<Arc<SyncState>>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<(), StatusCode> {
    check_auth(&headers, &state.token)?;
    
    let path = state.vault_directory.join(format!("{}.note", id));
    if path.exists() {
        return Ok(());
    }
    
    fs::write(&path, body).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(())
}