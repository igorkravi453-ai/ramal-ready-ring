#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
// App desktop: motor SIP nativo (UDP 5060 + RTP G.711) exposto como comandos Tauri.
mod media;
mod sip;
mod telemetry;

use media::MediaCtl;
use sip::{Config, Engine};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};
use telemetry::Telemetry;

struct App {
    engine: Mutex<Option<Arc<Engine>>>,
    telemetry: Mutex<Option<Arc<Telemetry>>>,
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
fn sip_unregister(s: State<App>) {
    if let Some(e) = s.engine.lock().unwrap().take() { e.stop(); }
    if let Some(t) = s.telemetry.lock().unwrap().as_ref() { t.publish_offline(); }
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
fn sip_dtmf(s: State<App>, digit: String) -> Result<(), String> { if let Some(d) = digit.chars().next() { eng(&s)?.dtmf(d); } Ok(()) }
#[tauri::command]
fn sip_service(s: State<App>, code: String) -> Result<(), String> { eng(&s)?.service_code(&code) }
#[tauri::command]
fn sip_subscribe(s: State<App>, exts: Vec<String>) -> Result<(), String> { eng(&s)?.set_subscriptions(exts); Ok(()) }
#[tauri::command]
fn sip_audio(s: State<App>, speaker: u32, mic: u32, muted: bool) {
    s.ctl.speaker.store(speaker, Ordering::Relaxed);
    s.ctl.mic.store(mic, Ordering::Relaxed);
    s.ctl.muted.store(muted, Ordering::Relaxed);
}

#[tauri::command]
fn telemetry_configure(app: AppHandle, s: State<App>, ext: String, name: String, peers: Vec<String>, server: Option<String>) -> Result<(), String> {
    if let Some(old) = s.telemetry.lock().unwrap().take() { old.stop(); }
    let emit_app = app.clone();
    let t = Telemetry::start(ext, name, peers, server.unwrap_or_default(), Box::new(move |ev, payload| { let _ = emit_app.emit(ev, payload); }))?;
    *s.telemetry.lock().unwrap() = Some(t);
    Ok(())
}

#[tauri::command]
fn telemetry_publish(s: State<App>, state: String, reason: String, since: u64, aa: Option<bool>, sup: Option<bool>) {
    if let Some(t) = s.telemetry.lock().unwrap().as_ref() { t.publish(&state, &reason, since, aa.unwrap_or(true), sup.unwrap_or(false)); }
}

fn main() {
    tauri::Builder::default()
        .manage(App { engine: Mutex::new(None), telemetry: Mutex::new(None), ctl: Arc::new(MediaCtl::new()) })
        .invoke_handler(tauri::generate_handler![
            sip_register, sip_unregister, sip_call, sip_answer, sip_resume, sip_hold, sip_hangup, sip_dtmf, sip_service, sip_subscribe, sip_audio,
            telemetry_configure, telemetry_publish
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Softphone");
}
