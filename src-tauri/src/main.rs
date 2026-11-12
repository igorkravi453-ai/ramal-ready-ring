#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Ponto de entrada do app desktop. O motor SIP nativo (UDP 5060 / RTP via PJSIP)
// será exposto aqui como comandos Tauri: sip_register, sip_call, sip_answer, sip_hangup.
#[tauri::command]
fn sip_register(server: String, user: String, login: String, password: String) -> Result<String, String> {
    let _ = (&login, &password);
    Err(format!("Motor SIP nativo ainda não integrado ({user}@{server})"))
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![sip_register])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Softphone");
}
