#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
// App desktop: motor SIP nativo (UDP 5060 + RTP G.711) exposto como comandos Tauri.
mod media;
mod sip;

use media::MediaCtl;
use sip::{Config, Engine};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

struct App {
    engine: Mutex<Option<Arc<Engine>>>,
    ctl: Arc<MediaCtl>,
}

fn eng(s: &State<App>) -> Result<Arc<Engine>, String> {
    s.engine.lock().unwrap().clone().ok_or_else(|| "Ramal não configurado".to_string())
}

#[tauri::command]
fn sip_register(app: AppHandle, s: State<App>, server: String, user: String, login: String, password: String) -> Result<(), String> {
    if let Some(old) = s.engine.lock().unwrap().take() { old.stop(); }
    let emit_app = app.clone();
    let e = Engine::start(Config { server, user, login, password }, s.ctl.clone(), Box::new(move |ev, payload| { let _ = emit_app.emit(ev, payload); }))?;
    *s.engine.lock().unwrap() = Some(e);
    Ok(())
}
#[tauri::command]
async fn sip_unregister(s: State<'_, App>) -> Result<bool, String> {
    let engine = s.engine.lock().unwrap().take();
    if let Some(e) = engine {
        tauri::async_runtime::spawn_blocking(move || e.stop())
            .await
            .map_err(|e| format!("Falha ao aguardar o desregistro: {e}"))
    } else {
        Ok(true)
    }
}
#[tauri::command]
fn sip_call(s: State<App>, target: String) -> Result<String, String> { eng(&s)?.call(&target, false) }
#[tauri::command]
fn sip_answer(s: State<App>, call_id: Option<String>) -> Result<(), String> { eng(&s)?.answer(call_id.as_deref()) }
#[tauri::command]
fn sip_resume(s: State<App>, call_id: String) -> Result<(), String> { eng(&s)?.resume(&call_id) }
#[tauri::command]
fn sip_hold(s: State<App>, call_id: String) -> Result<(), String> { eng(&s)?.hold(&call_id) }
#[tauri::command]
fn sip_hangup(s: State<App>, call_id: Option<String>) { if let Ok(e) = eng(&s) { e.hangup(call_id.as_deref()); } }
#[tauri::command]
fn sip_dtmf(s: State<App>, digit: String, call_id: Option<String>) -> Result<(), String> {
    if let Some(d) = digit.chars().next() { eng(&s)?.dtmf(d, call_id.as_deref()); }
    Ok(())
}
#[tauri::command]
async fn sip_service(s: State<'_, App>, code: String) -> Result<(), String> {
    let engine = eng(&s)?;
    tauri::async_runtime::spawn_blocking(move || engine.service_code(&code))
        .await
        .map_err(|e| format!("Falha ao aguardar o Issabel: {e}"))?
}
#[tauri::command]
fn sip_set_dnd(s: State<App>, enabled: bool) { if let Ok(e) = eng(&s) { e.set_dnd(enabled); } }
#[tauri::command]
fn sip_transfer(s: State<App>, call_id: String, target: String, replace_call_id: Option<String>) -> Result<(), String> {
    eng(&s)?.transfer(&call_id, &target, replace_call_id.as_deref())
}
#[tauri::command]
fn sip_subscribe(s: State<App>, exts: Vec<String>) -> Result<(), String> { eng(&s)?.set_subscriptions(exts); Ok(()) }
#[tauri::command]
fn sip_audio(s: State<App>, speaker: u32, mic: u32, muted: bool) {
    s.ctl.speaker.store(speaker, Ordering::Relaxed);
    s.ctl.mic.store(mic, Ordering::Relaxed);
    s.ctl.muted.store(muted, Ordering::Relaxed);
}
#[tauri::command]
fn sip_audio_levels(s: State<App>) -> serde_json::Value {
    let (speaker, mic) = s.ctl.levels();
    serde_json::json!({ "speaker": speaker, "mic": mic })
}

fn main() {
    tauri::Builder::default()
        .manage(App { engine: Mutex::new(None), ctl: Arc::new(MediaCtl::new()) })
        .invoke_handler(tauri::generate_handler![
            sip_register, sip_unregister, sip_call, sip_answer, sip_resume, sip_hold, sip_hangup, sip_dtmf, sip_service, sip_set_dnd, sip_transfer, sip_subscribe, sip_audio, sip_audio_levels
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Softphone");
}
