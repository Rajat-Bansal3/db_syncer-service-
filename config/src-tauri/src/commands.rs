use serde::{Deserialize, Serialize};
use std::fs;
use std::process::Command;
use tauri::AppHandle;
use tauri::Manager;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct FieldMapping {
    pub local_field: String,
    pub remote_field: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Config {
    pub local_db_type: String,
    pub target_table: String,
    pub primary_key_column: String,
    pub poll_interval_seconds: u32,
    pub auth_key: String,
    pub mappings: Vec<FieldMapping>,
    pub host: String,
    pub port: String,
    pub db_user: String,
    pub db_password: String,
    pub db_name: String,
}

#[derive(Deserialize)]
struct RemoteFieldsResponse {
    error: bool,
    message: String,
    data: RemoteFieldsData,
}

#[derive(Deserialize)]
struct RemoteFieldsData {
    fields: Vec<String>,
}
#[tauri::command]
pub async fn get_local_columns(
    db_type: String,
    host: String,
    port: String,
    db_user: String,
    db_password: String,
    db_name: String,
    table: String,
) -> Result<Vec<String>, String> {
    match db_type.to_lowercase().as_str() {
        "mysql" => get_mysql_columns(&host, &port, &db_user, &db_password, &db_name, &table),
        "mssql" => get_mssql_columns(&host, &port, &db_user, &db_password, &db_name, &table).await,
        other => Err(format!("Unsupported db type: {}", other)),
    }
}

fn get_mysql_columns(
    host: &str,
    port: &str,
    user: &str,
    pass: &str,
    db: &str,
    table: &str,
) -> Result<Vec<String>, String> {
    use mysql::prelude::*;
    use mysql::*;

    let opts = OptsBuilder::new()
        .ip_or_hostname(Some(host))
        .tcp_port(port.parse::<u16>().unwrap_or(3306))
        .user(Some(user))
        .pass(Some(pass))
        .db_name(Some(db));

    let pool = Pool::new(opts).map_err(|e| format!("MySQL pool error: {}", e))?;
    let mut conn = pool
        .get_conn()
        .map_err(|e| format!("MySQL connect error: {}", e))?;

    let sanitized = table.replace('\'', "");
    let query = format!(
        "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS \
         WHERE TABLE_NAME = '{}' AND TABLE_SCHEMA = DATABASE() \
         ORDER BY ORDINAL_POSITION",
        sanitized
    );

    let columns: Vec<String> = conn
        .query_map(&query, |col: String| col)
        .map_err(|e| format!("MySQL query error: {}", e))?;

    if columns.is_empty() {
        return Err(format!("Table '{}' not found or has no columns", sanitized));
    }

    Ok(columns)
}

async fn get_mssql_columns(
    host: &str,
    port: &str,
    user: &str,
    pass: &str,
    db: &str,
    table: &str,
) -> Result<Vec<String>, String> {
    use tiberius::{AuthMethod, Client, Config as TibConfig};
    use tokio::net::TcpStream;
    use tokio_util::compat::TokioAsyncWriteCompatExt;

    let mut tib_config = TibConfig::new();
    tib_config.host(host);
    tib_config.port(port.parse::<u16>().unwrap_or(1433));
    tib_config.authentication(AuthMethod::sql_server(user, pass));
    tib_config.database(db);
    tib_config.trust_cert();

    let tcp = TcpStream::connect(tib_config.get_addr())
        .await
        .map_err(|e| format!("MSSQL TCP connect failed: {}", e))?;

    let mut client = Client::connect(tib_config, tcp.compat_write())
        .await
        .map_err(|e| format!("MSSQL handshake failed: {}", e))?;

    let sanitized = table.replace('\'', "").replace('"', "");
    let query = format!(
        "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS \
         WHERE TABLE_NAME = '{}'",
        sanitized
    );
    let rows = client
        .query(&query, &[])
        .await
        .map_err(|e| format!("MSSQL query error: {}", e))?
        .into_results()
        .await
        .map_err(|e| format!("MSSQL result error: {}", e))?;

    let columns: Vec<String> = rows
        .into_iter()
        .flatten()
        .filter_map(|row| row.get::<&str, _>(0).map(|s| s.to_string()))
        .collect();

    if columns.is_empty() {
        return Err(format!("Table '{}' not found or has no columns", sanitized));
    }

    Ok(columns)
}

#[tauri::command]
pub async fn fetch_remote_fields(
    api_endpoint: String,
    auth_key: String,
) -> Result<Vec<String>, String> {
    let client = reqwest::Client::new();

    let resp = client
        .get(&api_endpoint)
        .header("Authorization", format!("Bearer {}", auth_key))
        .send()
        .await
        .map_err(|e| format!("Request failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("API returned status {}", resp.status()));
    }

    let body: RemoteFieldsResponse = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse remote fields: {}", e))?;

    if body.error {
        return Err(format!("API error: {}", body.message));
    }

    Ok(body
        .data
        .fields
        .into_iter()
        .filter(|f| f != "auth_key")
        .collect())
}
#[tauri::command]
pub async fn save_config(config: Config, service_dir: String) -> Result<(), String> {
    let path = std::path::Path::new(&service_dir).join("config.json");
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("Failed to write config: {}", e))?;
    Ok(())
}

#[tauri::command]
pub async fn install_and_start_service(
    app: AppHandle,
    service_dir: String,
    config_path: String,
) -> Result<(), String> {
    println!("[INSTALL_SERVICE] Starting service installation sequence...");
    println!(
        "[INSTALL_SERVICE] Target service directory: {:?}",
        service_dir
    );
    println!(
        "[INSTALL_SERVICE] Provided config file path: {:?}",
        config_path
    );

    // 1. Resolve source binary resource
    let bin_resource = app
        .path()
        .resolve("db_syncer", tauri::path::BaseDirectory::Resource)
        .map_err(|e| {
            let err_msg = format!("Failed to resolve source binary resource: {}", e);
            eprintln!("[INSTALL_SERVICE] ERROR: {}", err_msg);
            err_msg
        })?;
    println!(
        "[INSTALL_SERVICE] Resolved source binary path: {:?}",
        bin_resource
    );

    // 2. Ensure target installation directory exists
    let install_dir = std::path::PathBuf::from(&service_dir);
    fs::create_dir_all(&install_dir).map_err(|e| {
        let err_msg = format!(
            "Failed to create install directory {:?}: {}",
            install_dir, e
        );
        eprintln!("[INSTALL_SERVICE] ERROR: {}", err_msg);
        err_msg
    })?;
    println!(
        "[INSTALL_SERVICE] Created/verified target directory: {:?}",
        install_dir
    );

    // 3. Define target executable path
    #[cfg(target_os = "windows")]
    let dest = install_dir.join("db_syncer.exe");

    #[cfg(not(target_os = "windows"))]
    let dest = install_dir.join("db_syncer");

    // 4. Copy binary to destination directory
    fs::copy(&bin_resource, &dest).map_err(|e| {
        let err_msg = format!(
            "Failed to copy binary from {:?} to {:?}: {}",
            bin_resource, dest, e
        );
        eprintln!("[INSTALL_SERVICE] ERROR: {}", err_msg);
        err_msg
    })?;
    println!(
        "[INSTALL_SERVICE] Binary copied successfully to: {:?}",
        dest
    );

    // 5. Apply executable permissions (Unix systems only)
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&dest, fs::Permissions::from_mode(0o755)).map_err(|e| {
            let err_msg = format!("Failed to set 0755 permissions on {:?}: {}", dest, e);
            eprintln!("[INSTALL_SERVICE] ERROR: {}", err_msg);
            err_msg
        })?;
        println!(
            "[INSTALL_SERVICE] Applied 0o755 executable permissions to: {:?}",
            dest
        );
    }

    let dest_str = dest.to_string_lossy().to_string();

    // 6. Execute elevated installation step
    println!(
        "[INSTALL_SERVICE] Invoking elevated installer for: {}",
        dest_str
    );
    run_install(&dest_str, &config_path).map_err(|e| {
        eprintln!(
            "[INSTALL_SERVICE] ERROR: Service installation step failed: {}",
            e
        );
        e
    })?;
    println!("[INSTALL_SERVICE] Service installation script completed successfully.");

    println!("[INSTALL_SERVICE] Service installation sequence finished successfully.");
    Ok(())
}
#[cfg(target_os = "windows")]
fn run_install(dest_str: &str, config_path: &str) -> Result<(), String> {
    let install_script = format!(
        "$argList = '--config', \"{}\", '--action', 'install'; \
         Start-Process -FilePath \"{}\" -ArgumentList $argList -Verb RunAs -Wait",
        config_path, dest_str
    );

    let install = Command::new("powershell")
        .args(["-NoProfile", "-Command", &install_script])
        .output()
        .map_err(|e| format!("Install failed to execute: {}", e))?;

    if !install.status.success() {
        return Err(format!(
            "Install error: {}",
            String::from_utf8_lossy(&install.stderr)
        ));
    }

    let start_script = format!(
        "$argList = '--config', \"{}\", '--action', 'start'; \
         Start-Process -FilePath \"{}\" -ArgumentList $argList -Verb RunAs -Wait",
        config_path, dest_str
    );

    let start = Command::new("powershell")
        .args(["-NoProfile", "-Command", &start_script])
        .output()
        .map_err(|e| format!("Start failed to execute: {}", e))?;

    if !start.status.success() {
        return Err(format!(
            "Start error: {}",
            String::from_utf8_lossy(&start.stderr)
        ));
    }

    Ok(())
}

#[cfg(target_os = "linux")]
fn run_install(dest_str: &str, config_path: &str) -> Result<(), String> {
    let install = Command::new("pkexec")
        .args([dest_str, "--config", config_path, "--action", "install"])
        .output()
        .map_err(|e| format!("Install failed: {}", e))?;

    if !install.status.success() {
        return Err(format!(
            "Install failed: {}",
            String::from_utf8_lossy(&install.stderr)
        ));
    }

    let start = Command::new("pkexec")
        .args([dest_str, "--config", config_path, "--action", "start"])
        .output()
        .map_err(|e| format!("Start failed: {}", e))?;

    if !start.status.success() {
        return Err(format!(
            "Start failed: {}",
            String::from_utf8_lossy(&install.stderr)
        ));
    }

    Ok(())
}

#[cfg(target_os = "macos")]
fn run_install(dest_str: &str, config_path: &str) -> Result<(), String> {
    let install_cmd = format!(
        "do shell script \"'{}' --config '{}' --action install\" with administrator privileges",
        dest_str, config_path
    );

    let install = Command::new("osascript")
        .args(["-e", &install_cmd])
        .output()
        .map_err(|e| format!("Install failed: {}", e))?;

    if !install.status.success() {
        return Err(format!(
            "Install failed: {}",
            String::from_utf8_lossy(&install.stderr)
        ));
    }

    let start_cmd = format!(
        "do shell script \"'{}' --config '{}' --action start\" with administrator privileges",
        dest_str, config_path
    );

    let start = Command::new("osascript")
        .args(["-e", &start_cmd])
        .output()
        .map_err(|e| format!("Start failed: {}", e))?;

    if !start.status.success() {
        return Err(format!(
            "Start failed: {}",
            String::from_utf8_lossy(&start.stderr)
        ));
    }

    Ok(())
}
