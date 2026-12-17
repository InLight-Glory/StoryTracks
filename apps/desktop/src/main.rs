#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use serde_json::Value;
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use storytracks_core::Store;
use tauri::Manager;
mod fonts;
#[tauri::command]
async fn list_system_fonts() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(fonts::installed)
        .await
        .map_err(|e| e.to_string())?
}
struct AppState(Mutex<Store>);
// Only accept the file handed to this process by the shell. The webview
// cannot provide a path or request a second read on reload.
struct LaunchArchive(Mutex<Option<PathBuf>>);

fn read_launch_archive(path: &Path) -> Result<Vec<u8>, String> {
    const LIMIT: u64 = 150 * 1024 * 1024;
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("storytracks"))
        || !path.is_file()
    {
        return Err("Choose a .storytracks backup file.".into());
    }
    let file = std::fs::File::open(path).map_err(|e| format!("Could not open backup. {e}"))?;
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > LIMIT {
        return Err("Archive exceeds the 150 MB limit.".into());
    }
    if bytes.is_empty() {
        return Err("The StoryTracks backup is empty.".into());
    }
    Ok(bytes)
}

#[tauri::command]
async fn take_launch_archive(
    state: tauri::State<'_, LaunchArchive>,
) -> Result<tauri::ipc::Response, String> {
    let path = state
        .0
        .lock()
        .map_err(|_| "Launch file unavailable")?
        .take();
    let bytes = match path {
        Some(path) => tauri::async_runtime::spawn_blocking(move || read_launch_archive(&path))
            .await
            .map_err(|e| e.to_string())??,
        None => Vec::new(),
    };
    Ok(tauri::ipc::Response::new(bytes))
}

#[test]
fn launch_backup_requires_a_nonempty_storytracks_file() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("My book.STORYTRACKS");
    assert!(read_launch_archive(&path).is_err());
    std::fs::write(&path, []).unwrap();
    assert!(read_launch_archive(&path).is_err());
    std::fs::write(&path, b"archive").unwrap();
    assert_eq!(read_launch_archive(&path).unwrap(), b"archive");
    let other = path.with_extension("txt");
    std::fs::rename(&path, &other).unwrap();
    assert!(read_launch_archive(&other).is_err());
}
#[tauri::command]
fn list_projects(state: tauri::State<AppState>) -> Result<Vec<Value>, String> {
    state.0.lock().map_err(|_| "Storage unavailable")?.list()
}
#[tauri::command]
fn save_project(
    state: tauri::State<AppState>,
    project: Value,
    expected_revision: u64,
) -> Result<Value, String> {
    state
        .0
        .lock()
        .map_err(|_| "Storage unavailable")?
        .save(project, expected_revision)
}
#[tauri::command]
fn delete_project(state: tauri::State<AppState>, id: String) -> Result<(), String> {
    state
        .0
        .lock()
        .map_err(|_| "Storage unavailable")?
        .delete(&id)
}
#[tauri::command]
async fn publish_project(
    state: tauri::State<'_, AppState>,
    id: String,
    revision: u64,
    include_suspended: bool,
) -> Result<bool, String> {
    let project = state
        .0
        .lock()
        .map_err(|_| "Storage unavailable")?
        .snapshot(&id, revision)?;
    let output = storytracks_core::publish::publication(&project, include_suspended)?;
    let Some(folder) = rfd::AsyncFileDialog::new()
        .set_title("Choose a folder for this storytrack snapshot")
        .pick_folder()
        .await
    else {
        return Ok(false);
    };
    let parent = folder.path();
    let base = format!("{}-storytrack", output.name);
    let mut destination = parent.join(&base);
    let mut suffix = 2;
    while destination.exists() {
        destination = parent.join(format!("{base}-{suffix}"));
        suffix += 1;
    }
    let staging = tempfile::tempdir_in(parent).map_err(|e| e.to_string())?;
    std::fs::write(
        staging.path().join(format!("{}-st.md", output.name)),
        output.markdown,
    )
    .map_err(|e| e.to_string())?;
    if let Some(history) = output.history {
        std::fs::write(
            staging.path().join(format!("{}-history.md", output.name)),
            history,
        )
        .map_err(|e| e.to_string())?;
    }
    if !output.assets.is_empty() {
        std::fs::create_dir(staging.path().join("assets")).map_err(|e| e.to_string())?;
    }
    for (path, bytes) in output.assets {
        std::fs::write(staging.path().join(path), bytes).map_err(|e| e.to_string())?;
    }
    std::fs::rename(staging.path(), &destination).map_err(|e| e.to_string())?;
    Ok(true)
}
#[tauri::command]
async fn write_export(filename: String, bytes: Vec<u8>) -> Result<bool, String> {
    if bytes.len() > 200 * 1024 * 1024 {
        return Err("Export exceeds the 200 MB limit.".into());
    }
    // The native dialog chooses the destination; web content cannot supply arbitrary paths.
    let safe: String = filename
        .chars()
        .filter(|c| !"<>:\"/\\|?*".contains(*c) && !c.is_control())
        .collect();
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_file_name(safe)
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let path = file.path();
    let parent = path.parent().ok_or("Invalid export destination.")?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    temp.write_all(&bytes).map_err(|e| e.to_string())?;
    temp.as_file().sync_all().map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    Ok(true)
}
fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            let store = Store::open(dir).map_err(std::io::Error::other)?;
            app.manage(AppState(Mutex::new(store)));
            let path = std::env::args_os().skip(1).map(PathBuf::from).find(|p| {
                p.extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("storytracks"))
            });
            app.manage(LaunchArchive(Mutex::new(path)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_system_fonts,
            take_launch_archive,
            list_projects,
            save_project,
            delete_project,
            write_export,
            publish_project
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start StoryTracks");
}
