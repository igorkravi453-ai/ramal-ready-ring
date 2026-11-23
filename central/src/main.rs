// Gestão Central: servidor HTTP local (TCP 8088) que recebe o status dos softphones
// e mostra o painel. Sem banco, sem internet: tudo fica em memória nesta máquina.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "console")]
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Instant;

pub const PORT: u16 = 8088;
const STALE_SECS: u64 = 20;
const STATES: [&str; 6] = ["unknown", "offline", "idle", "ringing", "busy", "dnd"];

struct Entry { data: Value, at: Instant }
type Db = Arc<Mutex<HashMap<String, Entry>>>;

fn clip(v: &Value, k: &str, max: usize) -> String {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("").trim().chars().take(max).collect()
}

/// Valida e normaliza o status recebido. Retorna (ramal, dados) ou None.
pub fn sanitize(body: &str) -> Option<(String, Value)> {
    let v: Value = serde_json::from_str(body).ok()?;
    let ext = clip(&v, "ext", 32);
    if ext.is_empty() || !ext.chars().all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c)) { return None; }
    let state = clip(&v, "state", 16);
    if !STATES.contains(&state.as_str()) { return None; }
    let reason = if state == "dnd" { clip(&v, "reason", 40) } else { String::new() };
    let since = v.get("since").and_then(|x| x.as_u64()).unwrap_or(0);
    let aa = v.get("aa").and_then(|x| x.as_bool()).unwrap_or(true);
    let sup = v.get("sup").and_then(|x| x.as_bool()).unwrap_or(false);
    Some((ext.clone(), json!({ "ext": ext, "name": clip(&v, "name", 60), "state": state, "reason": reason, "since": since, "aa": aa, "sup": sup })))
}

fn list(db: &Db) -> Value {
    let map = db.lock().unwrap();
    let mut out: Vec<Value> = map.values().filter_map(|e| {
        let age = e.at.elapsed();
        if age.as_secs() > 12 * 3600 { return None; }
        let mut d = e.data.clone();
        d["ageMs"] = json!(age.as_millis() as u64);
        if age.as_secs() > STALE_SECS { d["state"] = json!("offline"); d["reason"] = json!(""); }
        Some(d)
    }).collect();
    out.sort_by(|a, b| a["ext"].as_str().cmp(&b["ext"].as_str()));
    Value::Array(out)
}

fn respond(s: &mut TcpStream, code: &str, ctype: &str, body: &[u8]) {
    let head = format!("HTTP/1.1 {code}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", body.len());
    let _ = s.write_all(head.as_bytes());
    let _ = s.write_all(body);
}

fn handle(mut s: TcpStream, db: Db) {
    let _ = s.set_read_timeout(Some(std::time::Duration::from_secs(5)));
    let mut r = BufReader::new(s.try_clone().unwrap());
    let mut line = String::new();
    if r.read_line(&mut line).is_err() { return; }
    let mut parts = line.split_whitespace();
    let (method, path) = (parts.next().unwrap_or(""), parts.next().unwrap_or("/"));
    let mut len = 0usize;
    loop {
        let mut h = String::new();
        if r.read_line(&mut h).is_err() || h.trim().is_empty() { break; }
        if let Some((k, v)) = h.split_once(':') { if k.eq_ignore_ascii_case("content-length") { len = v.trim().parse().unwrap_or(0); } }
    }
    match (method, path.split('?').next().unwrap_or("/")) {
        ("OPTIONS", _) => respond(&mut s, "204 No Content", "text/plain", b""),
        ("POST", "/api/status") => {
            if len > 4096 { return respond(&mut s, "413 Payload Too Large", "text/plain", b"grande demais"); }
            let mut buf = vec![0u8; len];
            if r.read_exact(&mut buf).is_err() { return; }
            match sanitize(&String::from_utf8_lossy(&buf)) {
                Some((ext, data)) => { db.lock().unwrap().insert(ext, Entry { data, at: Instant::now() }); respond(&mut s, "200 OK", "application/json", b"{\"ok\":true}") }
                None => respond(&mut s, "400 Bad Request", "application/json", b"{\"ok\":false}"),
            }
        }
        ("GET", "/api/status") => respond(&mut s, "200 OK", "application/json", list(&db).to_string().as_bytes()),
        ("GET", "/") => respond(&mut s, "200 OK", "text/html; charset=utf-8", PAGE.as_bytes()),
        _ => respond(&mut s, "404 Not Found", "text/plain", b"nao encontrado"),
    }
}

fn main() {
    #[cfg(windows)]
    {
        // Tenta liberar a porta de entrada (funciona quando aberto como Administrador ou pelo instalador).
        let _ = std::process::Command::new("netsh").args(["advfirewall", "firewall", "delete", "rule", "name=Gestao Central"]).output();
        let _ = std::process::Command::new("netsh").args(["advfirewall", "firewall", "add", "rule", "name=Gestao Central", "dir=in", "action=allow", "protocol=TCP", &format!("localport={PORT}"), "profile=any"]).output();
    }
    let listener = match TcpListener::bind(("0.0.0.0", PORT)) {
        Ok(l) => l,
        Err(e) => { eprintln!("Não foi possível abrir a porta {PORT}: {e}\nJá existe outra Central aberta nesta máquina?"); std::thread::sleep(std::time::Duration::from_secs(30)); return; }
    };
    println!("Gestão Central ativa na porta {PORT}.");
    println!("Nos softphones, use em 'Endereço da Central' o IP desta máquina (ex.: 192.168.101.2).");
    println!("Painel: http://localhost:{PORT}  — deixe esta janela aberta.");
    let db: Db = Arc::new(Mutex::new(HashMap::new()));
    for s in listener.incoming().flatten() { let db = db.clone(); thread::spawn(move || handle(s, db)); }
}

const PAGE: &str = r#"<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Gestão Central</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;font:13px system-ui,sans-serif;background:#12151b;color:#e6e8ec}h1{font-size:15px;margin:0;padding:12px 16px;border-bottom:1px solid #262b35}
#g{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px;padding:12px}.c{border:1px solid #262b35;border-radius:12px;padding:8px 10px;background:#181c24}
.n{font-weight:600}.s{margin-top:4px}.dnd{border-color:#d9534f;background:#2a1a1c}.busy{border-color:#e0a030}.idle{border-color:#3fae6a}.offline{opacity:.5}
.t{font-size:10px;padding:1px 6px;border-radius:8px;margin-left:4px}.on{background:#1f3d2b;color:#6fd394}.off{background:#43301a;color:#f0a347}</style></head>
<body><h1>Gestão Central · <span id="k"></span></h1><div id="g"></div><script>
const L={idle:"🟢 Livre",busy:"🟠 Em ligação",ringing:"🔔 Chamando",dnd:"🔴 DND",offline:"⚫ Offline",unknown:"⚪ ?"};
const f=ms=>{const s=Math.max(0,Math.floor(ms/1000)),h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;return (h?h+":":"")+String(m).padStart(2,"0")+":"+String(x).padStart(2,"0")};
const e=t=>String(t).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
async function r(){try{const d=await (await fetch("/api/status")).json();document.getElementById("k").textContent=d.length+" estação(ões)";
document.getElementById("g").innerHTML=d.map(o=>`<div class="c ${o.state}"><div class="n">${e(o.name||o.ext)} (${e(o.ext)})<span class="t ${o.aa?"on":"off"}">${o.aa?"AA":"AA OFF"}</span></div><div class="s">${L[o.state]||o.state}${o.reason?" · "+e(o.reason):""}${o.since&&o.state!=="offline"?" há "+f(Date.now()-o.since):""}</div></div>`).join("")}catch{document.getElementById("k").textContent="sem conexão"}}
r();setInterval(r,2000)</script></body></html>"#;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_dnd_reason_and_aa() {
        let (ext, d) = sanitize(r#"{"ext":"2105","name":"Sup","state":"dnd","reason":"Água","since":5,"aa":false}"#).unwrap();
        assert_eq!(ext, "2105");
        assert_eq!(d["reason"], "Água");
        assert_eq!(d["aa"], false);
    }
    #[test]
    fn drops_reason_when_not_dnd_and_rejects_bad_input() {
        let (_, d) = sanitize(r#"{"ext":"2102","state":"busy","reason":"Água"}"#).unwrap();
        assert_eq!(d["reason"], "");
        assert!(sanitize(r#"{"ext":"2102","state":"hacked"}"#).is_none());
        assert!(sanitize(r#"{"ext":"","state":"idle"}"#).is_none());
        assert!(sanitize(r#"{"ext":"21 02","state":"idle"}"#).is_none());
    }
}
