// Motor SIP nativo sobre UDP (porta 5060), no mesmo estilo do MicroSIP.
// REGISTER com Digest, chamadas (INVITE/ACK/BYE/CANCEL), BLF via SUBSCRIBE dialog e DND por código.
use crate::media::{Media, MediaCtl};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{SocketAddr, ToSocketAddrs, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

pub type Emit = Box<dyn Fn(&str, Value) + Send + Sync>;

pub struct Config {
    pub server: String,
    pub user: String,
    pub login: String,
    pub password: String,
}

// ---------- Mensagens ----------
#[derive(Clone, Debug)]
pub struct Msg {
    pub start: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

fn canon(n: &str) -> String {
    let l = n.trim().to_ascii_lowercase();
    match l.as_str() {
        "i" => "call-id", "f" => "from", "t" => "to", "v" => "via", "m" => "contact",
        "l" => "content-length", "c" => "content-type", "o" => "event", "k" => "supported",
        _ => return l,
    }.to_string()
}

impl Msg {
    pub fn parse(raw: &str) -> Option<Msg> {
        let (head, body) = raw.split_once("\r\n\r\n").unwrap_or((raw, ""));
        let mut lines = head.split("\r\n");
        let start = lines.next()?.trim().to_string();
        if start.is_empty() { return None; }
        let mut headers: Vec<(String, String)> = Vec::new();
        for l in lines {
            if (l.starts_with(' ') || l.starts_with('\t')) && !headers.is_empty() {
                headers.last_mut().unwrap().1.push_str(l.trim());
                continue;
            }
            if let Some((k, v)) = l.split_once(':') { headers.push((canon(k), v.trim().to_string())); }
        }
        Some(Msg { start, headers, body: body.to_string() })
    }
    pub fn h(&self, n: &str) -> Option<&str> {
        let n = canon(n);
        self.headers.iter().find(|(k, _)| *k == n).map(|(_, v)| v.as_str())
    }
    pub fn all(&self, n: &str) -> Vec<&str> {
        let n = canon(n);
        self.headers.iter().filter(|(k, _)| *k == n).map(|(_, v)| v.as_str()).collect()
    }
    pub fn is_response(&self) -> bool { self.start.starts_with("SIP/2.0") }
    pub fn status(&self) -> u16 { self.start.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0) }
    pub fn method(&self) -> &str { self.start.split_whitespace().next().unwrap_or("") }
    pub fn cseq(&self) -> (u32, String) {
        let v = self.h("cseq").unwrap_or("");
        let mut it = v.split_whitespace();
        (it.next().and_then(|n| n.parse().ok()).unwrap_or(0), it.next().unwrap_or("").to_string())
    }
    pub fn call_id(&self) -> String { self.h("call-id").unwrap_or("").to_string() }
}

pub fn uri_of(h: &str) -> String {
    if let (Some(a), Some(b)) = (h.find('<'), h.find('>')) { return h[a + 1..b].to_string(); }
    h.split(';').next().unwrap_or("").trim().to_string()
}
pub fn tag_of(h: &str) -> Option<String> {
    let after = if let Some(b) = h.find('>') { &h[b..] } else { h };
    after.split(';').find_map(|p| p.trim().strip_prefix("tag=").map(|t| t.to_string()))
}
pub fn user_of(uri: &str) -> String {
    let u = uri.trim_start_matches("sips:").trim_start_matches("sip:");
    u.split('@').next().unwrap_or(u).to_string()
}
fn rand_hex(n: usize) -> String { (0..n).map(|_| format!("{:x}", rand::random::<u8>() & 0xf)).collect() }

// ---------- Digest ----------
fn auth_param(h: &str, k: &str) -> Option<String> {
    let lower = h.to_ascii_lowercase();
    let key = format!("{}=", k);
    let mut idx = 0;
    while let Some(p) = lower[idx..].find(&key) {
        let at = idx + p;
        let ok = at == 0 || matches!(lower.as_bytes()[at - 1], b' ' | b',' | b'\t');
        let rest = &h[at + key.len()..];
        if ok {
            return Some(if let Some(r) = rest.strip_prefix('"') { r.split('"').next().unwrap_or("").to_string() } else { rest.split(',').next().unwrap_or("").trim().to_string() });
        }
        idx = at + key.len();
    }
    None
}
pub fn digest(chal: &str, method: &str, uri: &str, login: &str, pass: &str) -> String {
    let md5 = |s: String| format!("{:x}", md5::compute(s));
    let realm = auth_param(chal, "realm").unwrap_or_default();
    let nonce = auth_param(chal, "nonce").unwrap_or_default();
    let opaque = auth_param(chal, "opaque");
    let qop = auth_param(chal, "qop").filter(|q| q.split(',').any(|x| x.trim() == "auth"));
    let ha1 = md5(format!("{login}:{realm}:{pass}"));
    let ha2 = md5(format!("{method}:{uri}"));
    let mut out = format!("Digest username=\"{login}\", realm=\"{realm}\", nonce=\"{nonce}\", uri=\"{uri}\", algorithm=MD5");
    if qop.is_some() {
        let cnonce = rand_hex(16);
        let resp = md5(format!("{ha1}:{nonce}:00000001:{cnonce}:auth:{ha2}"));
        out += &format!(", response=\"{resp}\", qop=auth, nc=00000001, cnonce=\"{cnonce}\"");
    } else {
        out += &format!(", response=\"{}\"", md5(format!("{ha1}:{nonce}:{ha2}")));
    }
    if let Some(o) = opaque { out += &format!(", opaque=\"{o}\""); }
    out
}

// ---------- SDP ----------
pub fn sdp(ip: &str, port: u16, pts: &[u8]) -> String {
    let id = (rand::random::<u32>() / 2).max(1);
    sdp_session(ip, port, pts, "sendrecv", id, 1)
}

fn sdp_session(ip: &str, port: u16, pts: &[u8], direction: &str, sess_id: u32, sess_ver: u32) -> String {
    let list: Vec<String> = pts.iter().map(|p| p.to_string()).collect();
    let mut s = format!("v=0\r\no=- {sess_id} {sess_ver} IN IP4 {ip}\r\ns=Softphone\r\nc=IN IP4 {ip}\r\nt=0 0\r\nm=audio {port} RTP/AVP {} 101\r\n", list.join(" "));
    for p in pts { s += &format!("a=rtpmap:{p} {}/8000\r\n", if *p == 8 { "PCMA" } else { "PCMU" }); }
    s += &format!("a=rtpmap:101 telephone-event/8000\r\na=fmtp:101 0-16\r\na=ptime:20\r\na={direction}\r\n");
    s
}

fn answer_direction(remote_sdp: &str, local_held: bool) -> &'static str {
    if remote_sdp.lines().any(|l| l.trim() == "a=inactive") { return "inactive"; }
    if remote_sdp.lines().any(|l| l.trim() == "a=sendonly") { return if local_held { "inactive" } else { "recvonly" }; }
    if remote_sdp.lines().any(|l| l.trim() == "a=recvonly") { return "sendonly"; }
    if local_held { "sendonly" } else { "sendrecv" }
}
/// Retorna (endereço RTP remoto, payload G.711 escolhido, payload telephone-event negociado).
pub fn parse_sdp(body: &str) -> Option<(SocketAddr, u8, u8)> {
    let mut ip = None; let mut port = None; let mut pt = None; let mut dtmf_pt = 101u8;
    for l in body.lines() {
        let l = l.trim();
        if let Some(c) = l.strip_prefix("c=IN IP4 ") { ip = Some(c.trim().to_string()); }
        if let Some(m) = l.strip_prefix("m=audio ") {
            let mut it = m.split_whitespace();
            port = it.next().and_then(|p| p.parse::<u16>().ok());
            pt = it.skip(1).filter_map(|p| p.parse::<u8>().ok()).find(|p| *p == 0 || *p == 8);
        }
        if let Some(rest) = l.strip_prefix("a=rtpmap:") {
            let mut it = rest.split_whitespace();
            if let (Some(num), Some(codec)) = (it.next().and_then(|p| p.parse::<u8>().ok()), it.next()) {
                if codec.to_ascii_lowercase().starts_with("telephone-event/") {
                    dtmf_pt = num;
                }
            }
        }
    }
    let addr: SocketAddr = format!("{}:{}", ip?, port?).parse().ok()?;
    Some((addr, pt?, dtmf_pt))
}

// ---------- Engine ----------
#[derive(Clone)]
struct OutReq {
    method: String, ruri: String, from: Option<String>, to: String, to_tag: Option<String>, call_id: String, from_tag: String,
    cseq: u32, branch: String, extra: Vec<String>, body: String, ctype: String, tries: u8,
}

struct Call {
    call_id: String, local_tag: String, local_uri: String, remote_tag: Option<String>, remote_uri: String, target: String,
    cseq: u32, incoming: bool, invite: Option<(Msg, SocketAddr)>, established: bool, peer: String,
    service: bool, cancelled: bool, held: bool, media: Option<Media>, rtp: Option<UdpSocket>, rtp_port: u16, local_sdp: String,
    sdp_id: u32, sdp_ver: u32, pt: u8,
}

struct Sub { call_id: String, from_tag: String, to_tag: Option<String>, cseq: u32, refresh: Instant }

struct Inner {
    pending: HashMap<String, OutReq>,
    reg_call_id: String, reg_tag: String, reg_cseq: u32, next_reg: Instant, registered: bool,
    subs: HashMap<String, Sub>,
    calls: HashMap<String, Call>,
    active_call: Option<String>,
    dnd: bool,
    unregister_done: bool,
    unregister_ok: bool,
    service_outcomes: HashMap<String, bool>,
}

pub struct Engine {
    sock: UdpSocket, server: SocketAddr, domain: String, cfg: Config, ip: String, port: u16,
    emit: Emit, inner: Mutex<Inner>, running: AtomicBool, pub ctl: Arc<MediaCtl>,
}

const REG_EXPIRES: u32 = 300;
const SUB_EXPIRES: u32 = 600;

fn queue_service_target(target: &str) -> bool {
    let trimmed = target.trim();
    let peer = trimmed.strip_prefix("sip:").or_else(|| trimmed.strip_prefix("sips:")).unwrap_or(trimmed);
    let peer: String = peer.split(['@', ';', '?']).next().unwrap_or("").chars().filter(|c| !c.is_whitespace()).collect();
    matches!(peer.trim_end_matches('#'), "*461" | "*462")
}

impl Engine {
    pub fn start(cfg: Config, ctl: Arc<MediaCtl>, emit: Emit) -> Result<Arc<Engine>, String> {
        let host = cfg.server.trim().trim_start_matches("sip:").to_string();
        let target = if host.contains(':') { host.clone() } else { format!("{host}:5060") };
        let server = target.to_socket_addrs().map_err(|e| format!("Servidor inválido: {e}"))?.find(|a| a.is_ipv4()).ok_or("Servidor sem IPv4")?;
        let domain = host.split(':').next().unwrap_or(&host).to_string();
        let probe = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
        probe.connect(server).map_err(|e| format!("Sem rota até o servidor: {e}"))?;
        let ip = probe.local_addr().map_err(|e| e.to_string())?.ip().to_string();
        let sock = UdpSocket::bind("0.0.0.0:5060").or_else(|_| UdpSocket::bind("0.0.0.0:0")).map_err(|e| e.to_string())?;
        let port = sock.local_addr().map_err(|e| e.to_string())?.port();
        sock.set_read_timeout(Some(Duration::from_millis(300))).ok();
        let eng = Arc::new(Engine {
            sock, server, domain, cfg, ip, port, emit, ctl, running: AtomicBool::new(true),
            inner: Mutex::new(Inner {
                pending: HashMap::new(), reg_call_id: format!("{}@softphone", rand_hex(20)), reg_tag: rand_hex(10),
                reg_cseq: 0, next_reg: Instant::now(), registered: false, subs: HashMap::new(), calls: HashMap::new(), active_call: None, dnd: false, unregister_done: false, unregister_ok: false, service_outcomes: HashMap::new(),
            }),
        });
        (eng.emit)("sip-reg", json!({"state": "connecting"}));
        let e = eng.clone();
        thread::spawn(move || e.recv_loop());
        let e = eng.clone();
        thread::spawn(move || e.timer_loop());
        Ok(eng)
    }

    /// Mantém o receptor ativo até o Issabel responder ao REGISTER Expires: 0,
    /// inclusive ao desafio 401/407, ou até um limite curto de segurança.
    pub fn stop(&self) -> bool {
        let ids: Vec<String> = self.inner.lock().unwrap().calls.keys().cloned().collect();
        for id in ids { self.hangup(Some(&id)); }
        let mut i = self.inner.lock().unwrap();
        let subs: Vec<String> = i.subs.keys().cloned().collect();
        for ext in subs { self.send_subscribe(&mut i, &ext, 0); }
        i.unregister_done = !i.registered;
        i.unregister_ok = !i.registered;
        if i.registered { self.send_register(&mut i, 0); }
        drop(i);
        let deadline = Instant::now() + Duration::from_millis(2500);
        while self.running.load(Ordering::Relaxed) && Instant::now() < deadline {
            if self.inner.lock().unwrap().unregister_done { break; }
            thread::sleep(Duration::from_millis(20));
        }
        let confirmed = self.inner.lock().unwrap().unregister_ok;
        self.running.store(false, Ordering::Relaxed);
        confirmed
    }

    fn aor(&self) -> String { format!("sip:{}@{}", self.user(), self.domain) }
    fn user(&self) -> &str { if self.cfg.user.is_empty() { &self.cfg.login } else { &self.cfg.user } }
    fn local(&self) -> String { format!("{}:{}", self.ip, self.port) }
    fn send(&self, s: &str, to: SocketAddr) { let _ = self.sock.send_to(s.as_bytes(), to); }

    fn build(&self, r: &OutReq, auth: Option<String>) -> String {
        let to_tag = r.to_tag.as_ref().map(|t| format!(";tag={t}")).unwrap_or_default();
        let from = r.from.as_deref().map(str::to_string).unwrap_or_else(|| self.aor());
        let mut s = format!(
            "{m} {ruri} SIP/2.0\r\nVia: SIP/2.0/UDP {local};branch={b};rport\r\nMax-Forwards: 70\r\nFrom: <{aor}>;tag={ft}\r\nTo: <{to}>{to_tag}\r\nCall-ID: {cid}\r\nCSeq: {cseq} {m}\r\nContact: <sip:{user}@{local};transport=udp>\r\nUser-Agent: Softphone Issabel\r\nAllow: INVITE, ACK, CANCEL, BYE, OPTIONS, NOTIFY, INFO\r\n",
            m = r.method, ruri = r.ruri, local = self.local(), b = r.branch, aor = from, ft = r.from_tag,
            to = r.to, cid = r.call_id, cseq = r.cseq, user = self.user(),
        );
        if let Some(a) = auth { s += &a; s += "\r\n"; }
        for e in &r.extra { s += e; s += "\r\n"; }
        if !r.body.is_empty() { s += &format!("Content-Type: {}\r\n", r.ctype); }
        s += &format!("Content-Length: {}\r\n\r\n{}", r.body.len(), r.body);
        s
    }

    fn send_req(&self, i: &mut Inner, r: OutReq) {
        let raw = self.build(&r, None);
        self.send(&raw, self.server);
        if r.method != "ACK" { i.pending.insert(format!("{} {}", r.call_id, r.method), r); }
    }

    fn new_branch() -> String { format!("z9hG4bK{}", rand_hex(16)) }

    fn send_register(&self, i: &mut Inner, expires: u32) {
        i.reg_cseq += 1;
        let r = OutReq {
            method: "REGISTER".into(), ruri: format!("sip:{}", self.domain), from: None, to: self.aor(), to_tag: None,
            call_id: i.reg_call_id.clone(), from_tag: i.reg_tag.clone(), cseq: i.reg_cseq, branch: Self::new_branch(),
            extra: vec![format!("Expires: {expires}")], body: String::new(), ctype: String::new(), tries: 0,
        };
        i.next_reg = Instant::now() + Duration::from_secs(if expires == 0 { 1_000_000 } else { (REG_EXPIRES - 30) as u64 });
        self.send_req(i, r);
    }

    fn send_subscribe(&self, i: &mut Inner, ext: &str, expires: u32) {
        let uri = format!("sip:{ext}@{}", self.domain);
        let sub = i.subs.entry(ext.to_string()).or_insert_with(|| Sub {
            call_id: format!("{}@softphone", rand_hex(20)), from_tag: rand_hex(10), to_tag: None, cseq: 0, refresh: Instant::now(),
        });
        sub.cseq += 1;
        sub.refresh = Instant::now() + Duration::from_secs((SUB_EXPIRES - 60) as u64);
        let r = OutReq {
            method: "SUBSCRIBE".into(), ruri: uri.clone(), from: None, to: uri, to_tag: sub.to_tag.clone(), call_id: sub.call_id.clone(),
            from_tag: sub.from_tag.clone(), cseq: sub.cseq, branch: Self::new_branch(),
            extra: vec!["Event: dialog".into(), "Accept: application/dialog-info+xml".into(), format!("Expires: {expires}")],
            body: String::new(), ctype: String::new(), tries: 0,
        };
        if expires == 0 { i.subs.remove(ext); }
        self.send_req(i, r);
    }

    pub fn set_subscriptions(&self, exts: Vec<String>) {
        let mut i = self.inner.lock().unwrap();
        let old: Vec<String> = i.subs.keys().cloned().collect();
        for e in old.iter().filter(|e| !exts.contains(e)) { self.send_subscribe(&mut i, e, 0); }
        if !i.registered { return; }
        for e in exts.iter().filter(|e| !old.contains(e)) { self.send_subscribe(&mut i, e, SUB_EXPIRES); }
    }

    fn timer_loop(self: Arc<Self>) {
        let mut ka = Instant::now();
        while self.running.load(Ordering::Relaxed) {
            {
                let mut i = self.inner.lock().unwrap();
                if Instant::now() >= i.next_reg { self.send_register(&mut i, REG_EXPIRES); }
                if i.registered {
                    let due: Vec<String> = i.subs.iter().filter(|(_, s)| Instant::now() >= s.refresh).map(|(k, _)| k.clone()).collect();
                    for e in due { self.send_subscribe(&mut i, &e, SUB_EXPIRES); }
                }
            }
            if ka.elapsed() > Duration::from_secs(15) { self.send("\r\n\r\n", self.server); ka = Instant::now(); }
            thread::sleep(Duration::from_millis(500));
        }
    }

    fn recv_loop(self: Arc<Self>) {
        let mut buf = vec![0u8; 65535];
        while self.running.load(Ordering::Relaxed) {
            let Ok((n, src)) = self.sock.recv_from(&mut buf) else { continue };
            let raw = String::from_utf8_lossy(&buf[..n]).to_string();
            if raw.trim().is_empty() { continue; }
            let Some(m) = Msg::parse(&raw) else { continue };
            if m.is_response() { self.on_response(m); } else { self.on_request(m, src); }
        }
    }

    fn on_response(&self, m: Msg) {
        let code = m.status();
        let (cseq, method) = m.cseq();
        let key = format!("{} {}", m.call_id(), method);
        let mut i = self.inner.lock().unwrap();
        let Some(mut req) = i.pending.get(&key).cloned() else { return };
        if req.cseq != cseq { return; }
        if code < 200 {
            if method == "INVITE" {
                if let Some(c) = i.calls.get_mut(&req.call_id) {
                    if code == 180 || code == 183 {
                        if !c.service { (self.emit)("sip-call", json!({"id": c.call_id, "state": "ringing", "peer": c.peer})); }
                        if code == 183 && c.media.is_none() && !c.held && (!c.service || queue_service_target(&c.peer)) { self.start_media(c, &m.body); }
                    }
                    if let Some(t) = m.h("to").and_then(tag_of) { c.remote_tag = Some(t); }
                    if c.cancelled { self.send_cancel(&req); }
                }
            }
            return;
        }
        i.pending.remove(&key);
        if method == "INVITE" && code >= 300 { self.send_ack_non2xx(&req, &m); }
        if (code == 401 || code == 407) && req.tries < 2 {
            let chal = m.h(if code == 401 { "www-authenticate" } else { "proxy-authenticate" }).unwrap_or("").to_string();
            req.cseq += 1; req.tries += 1; req.branch = Self::new_branch();
            if req.method == "REGISTER" { i.reg_cseq = req.cseq; }
            if req.method == "INVITE" { if let Some(c) = i.calls.get_mut(&req.call_id) { c.cseq = req.cseq; } }
            if req.method == "SUBSCRIBE" { if let Some(s) = i.subs.values_mut().find(|s| s.call_id == req.call_id) { s.cseq = req.cseq; } }
            let a = digest(&chal, &req.method, &req.ruri, &self.cfg.login, &self.cfg.password);
            let raw = self.build(&req, Some(format!("{}: {a}", if code == 401 { "Authorization" } else { "Proxy-Authorization" })));
            self.send(&raw, self.server);
            i.pending.insert(key, req);
            return;
        }
        match method.as_str() {
            "REGISTER" => {
                let exp0 = req.extra.iter().any(|e| e == "Expires: 0");
                if exp0 {
                    i.unregister_done = true;
                    i.unregister_ok = (200..300).contains(&code);
                    i.registered = false;
                    if (200..300).contains(&code) {
                        (self.emit)("sip-reg", json!({"state": "off"}));
                    } else {
                        (self.emit)("sip-reg", json!({"state": "failed", "reason": format!("{code} {}", m.start.splitn(3, ' ').nth(2).unwrap_or(""))}));
                    }
                } else if (200..300).contains(&code) {
                    let first = !i.registered;
                    i.registered = true;
                    (self.emit)("sip-reg", json!({"state": "registered"}));
                    if first {
                        let exts: Vec<String> = i.subs.keys().cloned().collect();
                        i.subs.clear();
                        for e in exts { self.send_subscribe(&mut i, &e, SUB_EXPIRES); }
                    }
                } else {
                    i.registered = false;
                    i.next_reg = Instant::now() + Duration::from_secs(30);
                    (self.emit)("sip-reg", json!({"state": "failed", "reason": format!("{code} {}", m.start.splitn(3, ' ').nth(2).unwrap_or(""))}));
                }
            }
            "SUBSCRIBE" => {
                let ext = i.subs.iter().find(|(_, s)| s.call_id == req.call_id).map(|(k, _)| k.clone());
                if let Some(ext) = ext {
                    if (200..300).contains(&code) {
                        if let Some(t) = m.h("to").and_then(tag_of) { if let Some(s) = i.subs.get_mut(&ext) { s.to_tag = Some(t); } }
                    } else {
                        if let Some(s) = i.subs.get_mut(&ext) { s.to_tag = None; s.call_id = format!("{}@softphone", rand_hex(20)); s.refresh = Instant::now() + Duration::from_secs(60); }
                        (self.emit)("sip-presence", json!({"ext": ext, "state": if code == 404 { "offline" } else { "unknown" }}));
                    }
                }
            }
            "INVITE" => {
                let is_active = i.active_call.as_deref() == Some(req.call_id.as_str());
                let service_confirmed = (200..300).contains(&code) && i.calls.get(&req.call_id).map(|c| c.service).unwrap_or(false);
                if service_confirmed { i.service_outcomes.insert(req.call_id.clone(), true); }
                let Some(c) = i.calls.get_mut(&req.call_id) else { return };
                if (200..300).contains(&code) {
                    if let Some(t) = m.h("to").and_then(tag_of) { c.remote_tag = Some(t); }
                    if let Some(ct) = m.h("contact") { c.target = uri_of(ct); }
                    c.established = true;
                    let ack = OutReq { method: "ACK".into(), ruri: c.target.clone(), from: Some(c.local_uri.clone()), to: c.remote_uri.clone(), to_tag: c.remote_tag.clone(),
                        call_id: c.call_id.clone(), from_tag: c.local_tag.clone(), cseq, branch: Self::new_branch(),
                        extra: vec![], body: String::new(), ctype: String::new(), tries: 0 };
                    let raw = self.build(&ack, None);
                    self.send(&raw, self.server);
                    if c.cancelled { drop(i); self.hangup(Some(&req.call_id)); return; }
                    if c.service && queue_service_target(&c.peer) {
                        if let Some((addr, _, _)) = parse_sdp(&m.body) {
                            if let Some(media) = &c.media { media.update_remote(addr); }
                            else { self.start_media(c, &m.body); }
                        }
                    }
                    if !c.service {
                        if let Some((addr, pt, _)) = parse_sdp(&m.body) {
                            c.pt = pt;
                            if let Some(media) = &c.media { media.update_remote(addr); }
                        }
                        if let Some(media) = &c.media {
                            media.pause(c.held || !is_active);
                        } else if is_active && !c.held {
                            self.start_media(c, &m.body);
                        }
                        (self.emit)("sip-call", json!({"id": c.call_id, "state": if c.held { "held" } else { "active" }, "peer": c.peer}));
                    }
                } else if c.established {
                    // Uma falha no reINVITE de espera/retomada NÃO encerra uma ligação já estabelecida.
                    let requested_hold = req.body.contains("a=sendonly");
                    c.held = !requested_hold;
                    if let Some(media) = &c.media { media.pause(c.held || !is_active); }
                    if !c.service {
                        (self.emit)("sip-call", json!({"id": c.call_id, "state": if c.held { "held" } else { "active" }, "peer": c.peer, "reason": code}));
                    }
                } else {
                    let svc = c.service;
                    let peer = c.peer.clone();
                    let phrase = m.start.splitn(3, ' ').nth(2).unwrap_or("").trim().to_string();
                    if svc { i.service_outcomes.insert(req.call_id.clone(), false); }
                    i.calls.remove(&req.call_id);
                    if i.active_call.as_deref() == Some(req.call_id.as_str()) { i.active_call = None; }
                    if !svc { (self.emit)("sip-call", json!({"id": req.call_id, "state": "ended", "peer": peer, "reason": code, "reasonPhrase": phrase})); }
                }
            }
            "REFER" => {
                if !(200..300).contains(&code) {
                    (self.emit)("sip-transfer", json!({"id": req.call_id, "ok": false, "reason": format!("Transferência recusada ({code})")}));
                }
            }
            _ => {}
        }
    }

    fn send_ack_non2xx(&self, req: &OutReq, resp: &Msg) {
        let to_tag = resp.h("to").and_then(tag_of);
        let ack = OutReq { method: "ACK".into(), to_tag, extra: vec![], body: String::new(), ..req.clone() };
        let raw = self.build(&ack, None);
        self.send(&raw, self.server);
    }

    fn send_cancel(&self, invite: &OutReq) {
        let c = OutReq { method: "CANCEL".into(), extra: vec![], body: String::new(), to_tag: None, ..invite.clone() };
        let raw = self.build(&c, None);
        self.send(&raw, self.server);
    }

    fn start_media(&self, c: &mut Call, body: &str) {
        let Some((addr, pt, dtmf_pt)) = parse_sdp(body) else { return };
        let Some(sock) = c.rtp.take() else { return };
        c.pt = pt;
        c.media = Some(if c.service {
            let ctl = Arc::new(MediaCtl::new());
            ctl.speaker.store(self.ctl.speaker.load(Ordering::Relaxed), Ordering::Relaxed);
            Media::start_receive_only(sock, addr, pt, dtmf_pt, ctl)
        } else { Media::start(sock, addr, pt, dtmf_pt, self.ctl.clone()) });
    }

    fn respond(&self, req: &Msg, src: SocketAddr, code: u16, reason: &str, to_tag: Option<&str>, body: Option<String>) {
        let mut s = format!("SIP/2.0 {code} {reason}\r\n");
        for v in req.all("via") { s += &format!("Via: {v}\r\n"); }
        s += &format!("From: {}\r\n", req.h("from").unwrap_or(""));
        let to = req.h("to").unwrap_or("");
        match (to_tag, tag_of(to)) {
            (Some(t), None) => s += &format!("To: {to};tag={t}\r\n"),
            _ => s += &format!("To: {to}\r\n"),
        }
        s += &format!("Call-ID: {}\r\nCSeq: {}\r\n", req.call_id(), req.h("cseq").unwrap_or(""));
        if req.method() == "INVITE" { s += &format!("Contact: <sip:{}@{};transport=udp>\r\n", self.user(), self.local()); }
        s += "User-Agent: Softphone Issabel\r\nAllow: INVITE, ACK, CANCEL, BYE, OPTIONS, NOTIFY, INFO, REFER\r\n";
        match body {
            Some(b) => s += &format!("Content-Type: application/sdp\r\nContent-Length: {}\r\n\r\n{b}", b.len()),
            None => s += "Content-Length: 0\r\n\r\n",
        }
        self.send(&s, src);
    }

    fn on_request(&self, m: Msg, src: SocketAddr) {
        let mut i = self.inner.lock().unwrap();
        match m.method() {
            "OPTIONS" | "INFO" | "MESSAGE" => self.respond(&m, src, 200, "OK", None, None),
            "NOTIFY" => {
                self.respond(&m, src, 200, "OK", None, None);
                let cid = m.call_id();
                let ext = i.subs.iter().find(|(_, s)| s.call_id == cid).map(|(k, _)| k.clone());
                if let Some(ext) = ext {
                    if m.h("subscription-state").map(|s| s.starts_with("terminated")).unwrap_or(false) {
                        if let Some(s) = i.subs.get_mut(&ext) { s.to_tag = None; s.call_id = format!("{}@softphone", rand_hex(20)); s.refresh = Instant::now() + Duration::from_secs(5); }
                        (self.emit)("sip-presence", json!({"ext": ext, "state": "offline"}));
                    }
                    if !m.body.trim().is_empty() { (self.emit)("sip-presence", json!({"ext": ext, "body": m.body})); }
                } else if i.calls.contains_key(&cid) && m.body.contains("200 OK") {
                    // NOTIFY sipfrag 200 OK de uma transferência REFER concluída: encerra o diálogo local.
                    drop(i);
                    self.hangup(Some(&cid));
                    return;
                }
            }
            "INVITE" => {
                let cid = m.call_id();
                if let Some(c) = i.calls.get_mut(&cid) {
                    // re-INVITE (espera/refresh/mudança de mídia): atualiza endereço RTP remoto e responde com SDP válido.
                    if let Some((addr, pt, _)) = parse_sdp(&m.body) {
                        c.pt = pt;
                        if let Some(media) = &c.media { media.update_remote(addr); }
                    }
                    let body = if c.rtp_port > 0 {
                        let dir = answer_direction(&m.body, c.held);
                        c.sdp_ver += 1;
                        c.local_sdp = sdp_session(&self.ip, c.rtp_port, &[c.pt], dir, c.sdp_id, c.sdp_ver);
                        c.local_sdp.clone()
                    } else {
                        c.local_sdp.clone()
                    };
                    let tag = c.local_tag.clone();
                    self.respond(&m, src, 200, "OK", Some(&tag), if body.is_empty() { None } else { Some(body) });
                    return;
                }
                if i.calls.len() >= 4 {
                    self.respond(&m, src, 486, "Busy Here", Some(&rand_hex(10)), None);
                    return;
                }
                if i.dnd {
                    self.respond(&m, src, 486, "Busy Here", Some(&rand_hex(10)), None);
                    return;
                }
                if let Some(active) = i.active_call.clone() { let _ = self.set_held(&mut i, &active, true); }
                let tag = rand_hex(10);
                let from = m.h("from").unwrap_or("").to_string();
                let local_uri = m.h("to").map(uri_of).filter(|u| !u.is_empty()).unwrap_or_else(|| self.aor());
                let remote_uri = uri_of(&from);
                let disp = from.split('<').next().unwrap_or("").trim().trim_matches('"').to_string();
                let num = user_of(&remote_uri);
                let peer = if disp.is_empty() || disp == num { num.clone() } else { format!("{disp} ({num})") };
                self.respond(&m, src, 100, "Trying", None, None);
                self.respond(&m, src, 180, "Ringing", Some(&tag), None);
                i.calls.insert(cid.clone(), Call {
                    call_id: cid.clone(), local_tag: tag, local_uri, remote_tag: tag_of(&from), remote_uri: remote_uri.clone(),
                    target: m.h("contact").map(uri_of).unwrap_or(remote_uri), cseq: 0, incoming: true,
                    invite: Some((m, src)), established: false, peer: peer.clone(), service: false, cancelled: false,
                    held: false, media: None, rtp: None, rtp_port: 0, local_sdp: String::new(),
                    sdp_id: (rand::random::<u32>() / 2).max(1), sdp_ver: 0, pt: 0,
                });
                i.active_call = Some(cid.clone());
                (self.emit)("sip-call", json!({"id": cid, "state": "incoming", "peer": peer}));
            }
            "ACK" => {
                if let Some(c) = i.calls.get_mut(&m.call_id()) {
                    if let Some((addr, pt, _)) = parse_sdp(&m.body) {
                        c.pt = pt;
                        if let Some(media) = &c.media { media.update_remote(addr); }
                    }
                }
            }
            "BYE" => {
                self.respond(&m, src, 200, "OK", None, None);
                if let Some(c) = i.calls.remove(&m.call_id()) {
                    if i.active_call.as_deref() == Some(c.call_id.as_str()) { i.active_call = None; }
                    if !c.service { (self.emit)("sip-call", json!({"id": c.call_id, "state": "ended", "peer": c.peer})); }
                }
            }
            "CANCEL" => {
                self.respond(&m, src, 200, "OK", None, None);
                if i.calls.get(&m.call_id()).map(|c| !c.established).unwrap_or(false) {
                    let c = i.calls.remove(&m.call_id()).unwrap();
                    if i.active_call.as_deref() == Some(c.call_id.as_str()) { i.active_call = None; }
                    if let Some((inv, s)) = &c.invite { self.respond(inv, *s, 487, "Request Terminated", Some(&c.local_tag), None); }
                    (self.emit)("sip-call", json!({"id": c.call_id, "state": "ended", "peer": c.peer, "reason": "missed"}));
                }
            }
            _ => self.respond(&m, src, 501, "Not Implemented", None, None),
        }
    }

    // ---------- Ações ----------
    fn set_held(&self, i: &mut Inner, id: &str, held: bool) -> Result<(), String> {
        let c = i.calls.get_mut(id).ok_or("Chamada não encontrada")?;
        if !c.established { return Err("A chamada ainda não foi atendida".into()); }
        if c.held == held { return Ok(()); }
        // Mantém o mesmo socket RTP e os mesmos streams de áudio: retomar só reativa o fluxo.
        if let Some(media) = &c.media { media.pause(held); }
        // RFC 3264: mantém o mesmo sess-id da chamada e incrementa sess-version a cada re-INVITE.
        c.sdp_ver += 1;
        c.local_sdp = sdp_session(&self.ip, c.rtp_port, &[c.pt], if held { "sendonly" } else { "sendrecv" }, c.sdp_id, c.sdp_ver);
        c.cseq += 1;
        c.held = held;
        let r = OutReq {
            method: "INVITE".into(), ruri: c.target.clone(), from: Some(c.local_uri.clone()), to: c.remote_uri.clone(), to_tag: c.remote_tag.clone(),
            call_id: c.call_id.clone(), from_tag: c.local_tag.clone(), cseq: c.cseq, branch: Self::new_branch(),
            extra: vec![], body: c.local_sdp.clone(), ctype: "application/sdp".into(), tries: 0,
        };
        let peer = c.peer.clone();
        self.send_req(i, r);
        (self.emit)("sip-call", json!({"id": id, "state": if held { "held" } else { "active" }, "peer": peer}));
        Ok(())
    }

    pub fn call(&self, target: &str, service: bool) -> Result<String, String> {
        if !service && queue_service_target(target) { return Err("Use os controles de pausa do Softphone.".into()); }
        let mut i = self.inner.lock().unwrap();
        if !i.registered { return Err("Ramal não registrado".into()); }
        if !service && i.calls.values().filter(|c| !c.service).count() >= 4 {
            return Err("Limite de 4 chamadas atingido".into());
        }
        if !service {
            if let Some(active) = i.active_call.clone() {
                if i.calls.get(&active).map(|c| c.established).unwrap_or(false) {
                    self.set_held(&mut i, &active, true)?;
                }
            }
        }
        let rtp = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
        let port = rtp.local_addr().map_err(|e| e.to_string())?.port();
        let uri = format!("sip:{target}@{}", self.domain);
        let call_id = format!("{}@softphone", rand_hex(20));
        let tag = rand_hex(10);
        let sdp_id = (rand::random::<u32>() / 2).max(1);
        let offer = sdp_session(&self.ip, port, &[0, 8], "sendrecv", sdp_id, 1);
        i.calls.insert(call_id.clone(), Call {
            call_id: call_id.clone(), local_tag: tag.clone(), local_uri: self.aor(), remote_tag: None, remote_uri: uri.clone(), target: uri.clone(),
            cseq: 1, incoming: false, invite: None, established: false, peer: target.to_string(), service, cancelled: false,
            held: false, media: None, rtp: Some(rtp), rtp_port: port, local_sdp: offer.clone(),
            sdp_id, sdp_ver: 1, pt: 0,
        });
        if !service { i.active_call = Some(call_id.clone()); }
        let r = OutReq {
            method: "INVITE".into(), ruri: uri.clone(), from: None, to: uri, to_tag: None, call_id: call_id.clone(), from_tag: tag, cseq: 1,
            branch: Self::new_branch(), extra: vec![], body: offer, ctype: "application/sdp".into(), tries: 0,
        };
        self.send_req(&mut i, r);
        if !service { (self.emit)("sip-call", json!({"id": call_id, "state": "calling", "peer": target})); }
        Ok(call_id)
    }

    pub fn answer(&self, id: Option<&str>) -> Result<(), String> {
        let mut i = self.inner.lock().unwrap();
        let id = id.map(str::to_string).or_else(|| i.active_call.clone()).ok_or("Sem chamada")?;
        if let Some(active) = i.active_call.clone() {
            if active != id && i.calls.get(&active).map(|c| c.established).unwrap_or(false) {
                self.set_held(&mut i, &active, true)?;
            }
        }
        i.active_call = Some(id.clone());
        let c = i.calls.get_mut(&id).ok_or("Sem chamada")?;
        if !c.incoming || c.established { return Ok(()); }
        let (inv, src) = c.invite.clone().ok_or("Sem INVITE")?;
        let rtp = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
        let port = rtp.local_addr().map_err(|e| e.to_string())?.port();
        let pt = parse_sdp(&inv.body).map(|(_, p, _)| p).unwrap_or(0);
        c.pt = pt;
        c.sdp_ver = 1;
        let body = sdp_session(&self.ip, port, &[pt], "sendrecv", c.sdp_id, c.sdp_ver);
        c.rtp = Some(rtp);
        c.rtp_port = port;
        c.local_sdp = body.clone();
        self.start_media(c, &inv.body);
        c.established = true;
        let tag = c.local_tag.clone();
        let peer = c.peer.clone();
        self.respond(&inv, src, 200, "OK", Some(&tag), Some(body));
        (self.emit)("sip-call", json!({"id": id, "state": "active", "peer": peer}));
        Ok(())
    }

    pub fn resume(&self, id: &str) -> Result<(), String> {
        let mut i = self.inner.lock().unwrap();
        if !i.calls.contains_key(id) { return Err("Chamada não encontrada".into()); }
        if let Some(active) = i.active_call.clone() {
            if active != id && i.calls.get(&active).map(|c| c.established).unwrap_or(false) {
                self.set_held(&mut i, &active, true)?;
            }
        }
        i.active_call = Some(id.to_string());
        self.set_held(&mut i, id, false)
    }

    pub fn hold(&self, id: &str) -> Result<(), String> {
        let mut i = self.inner.lock().unwrap();
        if !i.calls.contains_key(id) { return Err("Chamada não encontrada".into()); }
        if i.active_call.as_deref() == Some(id) { i.active_call = None; }
        self.set_held(&mut i, id, true)
    }

    pub fn hangup(&self, id: Option<&str>) {
        let mut i = self.inner.lock().unwrap();
        let Some(id) = id.map(str::to_string).or_else(|| i.active_call.clone()) else { return };
        let Some(c) = i.calls.get_mut(&id) else { return };
        if c.established {
            c.cseq += 1;
            let bye = OutReq {
                method: "BYE".into(), ruri: c.target.clone(), from: Some(c.local_uri.clone()), to: c.remote_uri.clone(), to_tag: c.remote_tag.clone(),
                call_id: c.call_id.clone(), from_tag: c.local_tag.clone(), cseq: c.cseq, branch: Self::new_branch(),
                extra: vec![], body: String::new(), ctype: String::new(), tries: 0,
            };
            let raw = self.build(&bye, None);
            self.send(&raw, self.server);
        } else if c.incoming {
            if let Some((inv, src)) = &c.invite { self.respond(inv, *src, 486, "Busy Here", Some(&c.local_tag), None); }
        } else {
            let key = format!("{} INVITE", c.call_id);
            if let Some(inv) = i.pending.get(&key).cloned() { self.send_cancel(&inv); }
        }
        let c = i.calls.remove(&id).unwrap();
        if i.active_call.as_deref() == Some(id.as_str()) { i.active_call = None; }
        if !c.service { (self.emit)("sip-call", json!({"id": id, "state": "ended", "peer": c.peer})); }
    }

    /// Envia dígito DTMF via RFC 4733 (RTP) e SIP INFO (application/dtmf-relay) para máxima compatibilidade com Issabel/ChanSpy.
    pub fn dtmf(&self, d: char, call_id: Option<&str>) {
        if !matches!(d, '0'..='9' | '*' | '#') { return; }
        let mut i = self.inner.lock().unwrap();
        let target_id = call_id
            .filter(|id| i.calls.contains_key(*id))
            .map(str::to_string)
            .or_else(|| i.active_call.clone().filter(|id| i.calls.contains_key(id)))
            .or_else(|| {
                i.calls.iter()
                    .find(|(_, c)| !c.service && c.established && !c.held)
                    .or_else(|| i.calls.iter().find(|(_, c)| !c.service && c.established))
                    .map(|(id, _)| id.clone())
            });
        let Some(id) = target_id else { return };
        let info_req = if let Some(c) = i.calls.get_mut(&id) {
            if let Some(m) = c.media.as_ref() { m.dtmf(d); }
            if c.established {
                c.cseq += 1;
                Some(OutReq {
                    method: "INFO".into(),
                    ruri: c.target.clone(),
                    from: Some(c.local_uri.clone()),
                    to: c.remote_uri.clone(),
                    to_tag: c.remote_tag.clone(),
                    call_id: c.call_id.clone(),
                    from_tag: c.local_tag.clone(),
                    cseq: c.cseq,
                    branch: Self::new_branch(),
                    extra: vec![],
                    body: format!("Signal={d}\r\nDuration=160\r\n"),
                    ctype: "application/dtmf-relay".into(),
                    tries: 0,
                })
            } else {
                None
            }
        } else {
            None
        };
        if let Some(r) = info_req {
            self.send_req(&mut i, r);
        }
    }

    /// Transfere uma chamada estabelecida via SIP REFER (direta ou com consulta via Replaces RFC 3891).
    pub fn transfer(&self, call_id: &str, target: &str, replace_call_id: Option<&str>) -> Result<(), String> {
        if queue_service_target(target) { return Err("Use os controles de pausa do Softphone.".into()); }
        let mut i = self.inner.lock().unwrap();
        if !i.registered { return Err("Ramal não registrado".into()); }
        let refer_to = if let Some(rep_id) = replace_call_id {
            let rep = i.calls.get(rep_id).ok_or("Segunda linha não encontrada")?;
            let r_tag = rep.remote_tag.as_deref().ok_or("A segunda linha ainda não foi atendida")?;
            let raw_replaces = format!("{};to-tag={};from-tag={}", rep.call_id, r_tag, rep.local_tag);
            let enc = raw_replaces
                .replace('%', "%25")
                .replace('@', "%40")
                .replace(';', "%3B")
                .replace('=', "%3D");
            format!("<{}?Replaces={enc}>", rep.remote_uri)
        } else {
            let clean = target.trim();
            if clean.is_empty() { return Err("Informe o ramal de destino".into()); }
            format!("<sip:{clean}@{}>", self.domain)
        };
        let c = i.calls.get_mut(call_id).ok_or("Chamada não encontrada")?;
        if !c.established { return Err("A chamada ainda não foi atendida".into()); }
        c.cseq += 1;
        let r = OutReq {
            method: "REFER".into(),
            ruri: c.target.clone(),
            from: Some(c.local_uri.clone()),
            to: c.remote_uri.clone(),
            to_tag: c.remote_tag.clone(),
            call_id: c.call_id.clone(),
            from_tag: c.local_tag.clone(),
            cseq: c.cseq,
            branch: Self::new_branch(),
            extra: vec![
                format!("Refer-To: {refer_to}"),
                format!("Referred-By: <{}>", self.aor()),
            ],
            body: String::new(),
            ctype: String::new(),
            tries: 0,
        };
        self.send_req(&mut i, r);
        Ok(())
    }

    /// Serviços ocultos; somente pausa/retorno reproduzem a gravação até BYE ou limite.
    pub fn service_code(self: &Arc<Self>, code: &str) -> Result<(), String> {
        let id = self.call(code, true)?;
        let mut deadline = Instant::now() + Duration::from_millis(6000);
        let audible = queue_service_target(code);
        let mut confirmed = false;
        let result = loop {
            let (outcome, exists) = {
                let i = self.inner.lock().unwrap();
                (i.service_outcomes.get(&id).copied(), i.calls.contains_key(&id))
            };
            if let Some(ok) = outcome {
                if !ok { break Err("O Issabel recusou a alteração".to_string()); }
                if !audible { break Ok(()); }
                if !confirmed { confirmed = true; deadline = Instant::now() + Duration::from_secs(8); }
            }
            if !exists { break if confirmed { Ok(()) } else { Err("O Issabel não confirmou a alteração".to_string()) }; }
            if Instant::now() >= deadline {
                break if confirmed { Ok(()) } else { Err("O Issabel não confirmou a alteração".to_string()) };
            }
            thread::sleep(Duration::from_millis(25));
        };
        self.hangup(Some(&id));
        self.inner.lock().unwrap().service_outcomes.remove(&id);
        result
    }

    pub fn set_dnd(&self, enabled: bool) {
        self.inner.lock().unwrap().dnd = enabled;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_headers_and_tags() {
        let m = Msg::parse("SIP/2.0 200 OK\r\nCSeq: 2 REGISTER\r\ni: abc\r\nTo: \"X\" <sip:2102@1.2.3.4>;tag=zz\r\n\r\n").unwrap();
        assert_eq!(m.status(), 200);
        assert_eq!(m.cseq(), (2, "REGISTER".into()));
        assert_eq!(m.call_id(), "abc");
        assert_eq!(tag_of(m.h("to").unwrap()).as_deref(), Some("zz"));
        assert_eq!(uri_of(m.h("to").unwrap()), "sip:2102@1.2.3.4");
    }
    #[test]
    fn digest_rfc2617_example() {
        // Exemplo clássico RFC 2617 adaptado (sem qop).
        let chal = r#"Digest realm="asterisk", nonce="abc123""#;
        let d = digest(chal, "REGISTER", "sip:192.168.200.11", "2102", "secret");
        let ha1 = format!("{:x}", md5::compute("2102:asterisk:secret"));
        let ha2 = format!("{:x}", md5::compute("REGISTER:sip:192.168.200.11"));
        let resp = format!("{:x}", md5::compute(format!("{ha1}:abc123:{ha2}")));
        assert!(d.contains(&format!("response=\"{resp}\"")));
    }
    #[test]
    fn parses_sdp() {
        let (a, pt, dtmf_pt) = parse_sdp("v=0\r\nc=IN IP4 192.168.200.11\r\nm=audio 12000 RTP/AVP 8 0 101\r\na=rtpmap:96 telephone-event/8000\r\n").unwrap();
        assert_eq!(a.to_string(), "192.168.200.11:12000");
        assert_eq!(pt, 8);
        assert_eq!(dtmf_pt, 96);
    }
    #[test]
    fn hold_and_resume_use_sdp_directions() {
        let held = sdp_session("192.168.1.20", 12000, &[8], "sendonly", 4242, 2);
        let resumed = sdp_session("192.168.1.20", 12000, &[8], "sendrecv", 4242, 3);
        assert!(held.contains("o=- 4242 2 IN IP4 192.168.1.20\r\n"));
        assert!(held.contains("a=sendonly\r\n"));
        assert!(resumed.contains("o=- 4242 3 IN IP4 192.168.1.20\r\n"));
        assert!(resumed.contains("a=sendrecv\r\n"));
    }

    fn test_engine() -> Engine {
        let sock = UdpSocket::bind("127.0.0.1:0").unwrap();
        let server = "127.0.0.1:5099".parse().unwrap();
        Engine {
            sock, server, domain: "192.168.200.11".into(),
            cfg: Config { server: "192.168.200.11".into(), user: "2102".into(), login: "2102".into(), password: "secret".into() },
            ip: "127.0.0.1".into(), port: 5060, emit: Box::new(|_, _| {}),
            inner: Mutex::new(Inner {
                pending: HashMap::new(), reg_call_id: "reg".into(), reg_tag: "tag".into(), reg_cseq: 0,
                next_reg: Instant::now(), registered: true, subs: HashMap::new(), calls: HashMap::new(), active_call: None, dnd: false, unregister_done: false, unregister_ok: false, service_outcomes: HashMap::new(),
            }),
            running: AtomicBool::new(false), ctl: Arc::new(MediaCtl::new()),
        }
    }

    fn establish_outgoing(e: &Engine, id: &str) {
        let req = e.inner.lock().unwrap().pending.get(&format!("{id} INVITE")).cloned().unwrap();
        let body = sdp("127.0.0.1", 14000, &[0]);
        let raw = format!("SIP/2.0 200 OK\r\nCall-ID: {id}\r\nCSeq: {} INVITE\r\nTo: <sip:2103@192.168.200.11>;tag=remote\r\nContact: <sip:2103@192.168.200.11>\r\n\r\n{body}", req.cseq);
        e.on_response(Msg::parse(&raw).unwrap());
    }

    #[test]
    fn second_call_holds_first_and_tab_resume_switches_audio() {
        let e = test_engine();
        let first = e.call("2103", false).unwrap();
        establish_outgoing(&e, &first);
        let second = e.call("2104", false).unwrap();
        establish_outgoing(&e, &second);
        {
            let i = e.inner.lock().unwrap();
            assert_eq!(i.calls.len(), 2);
            assert!(i.calls[&first].held);
            assert!(!i.calls[&second].held);
            assert_eq!(i.active_call.as_deref(), Some(second.as_str()));
        }
        e.resume(&first).unwrap();
        let i = e.inner.lock().unwrap();
        assert!(!i.calls[&first].held);
        assert!(i.calls[&second].held);
        assert_eq!(i.active_call.as_deref(), Some(first.as_str()));
    }

    #[test]
    fn failed_resume_preserves_established_call_on_hold() {
        let e = test_engine();
        let id = e.call("2103", false).unwrap();
        establish_outgoing(&e, &id);
        e.hold(&id).unwrap();
        e.resume(&id).unwrap();
        let req = e.inner.lock().unwrap().pending.get(&format!("{id} INVITE")).cloned().unwrap();
        let raw = format!("SIP/2.0 488 Not Acceptable Here\r\nCall-ID: {id}\r\nCSeq: {} INVITE\r\nTo: <sip:2103@192.168.200.11>;tag=remote\r\n\r\n", req.cseq);
        e.on_response(Msg::parse(&raw).unwrap());
        let i = e.inner.lock().unwrap();
        assert!(i.calls.contains_key(&id));
        assert!(i.calls[&id].held);
        assert!(i.calls[&id].established);
    }

    #[test]
    fn hold_and_resume_preserve_sdp_session_id_increment_version_and_keep_pcma() {
        let e = test_engine();
        let id = e.call("2103", false).unwrap();
        let req = e.inner.lock().unwrap().pending.get(&format!("{id} INVITE")).cloned().unwrap();
        let body = sdp("127.0.0.1", 14000, &[8]);
        let raw = format!("SIP/2.0 200 OK\r\nCall-ID: {id}\r\nCSeq: {} INVITE\r\nTo: <sip:2103@192.168.200.11>;tag=remote\r\nContact: <sip:2103@192.168.200.11>\r\n\r\n{body}", req.cseq);
        e.on_response(Msg::parse(&raw).unwrap());

        let sess_id = e.inner.lock().unwrap().calls[&id].sdp_id;
        e.hold(&id).unwrap();
        let hold_req = e.inner.lock().unwrap().pending.get(&format!("{id} INVITE")).cloned().unwrap();
        assert!(hold_req.body.contains(&format!("o=- {sess_id} 2 IN IP4")));
        assert!(hold_req.body.contains("a=sendonly\r\n"));
        assert!(hold_req.body.contains("a=rtpmap:8 PCMA/8000\r\n"));

        e.resume(&id).unwrap();
        let resume_req = e.inner.lock().unwrap().pending.get(&format!("{id} INVITE")).cloned().unwrap();
        assert!(resume_req.body.contains(&format!("o=- {sess_id} 3 IN IP4")));
        assert!(resume_req.body.contains("a=sendrecv\r\n"));
        assert!(resume_req.body.contains("a=rtpmap:8 PCMA/8000\r\n"));
    }

    #[test]
    fn resume_works_while_second_call_is_still_ringing() {
        let e = test_engine();
        let first = e.call("2103", false).unwrap();
        establish_outgoing(&e, &first);
        let _second = e.call("2104", false).unwrap();
        assert!(e.inner.lock().unwrap().calls[&first].held);
        e.resume(&first).unwrap();
        let i = e.inner.lock().unwrap();
        assert!(!i.calls[&first].held);
        assert_eq!(i.active_call.as_deref(), Some(first.as_str()));
    }

    #[test]
    fn unregister_accepts_digest_challenge_and_finishes_only_after_200_ok() {
        let e = test_engine();
        {
            let mut i = e.inner.lock().unwrap();
            e.send_register(&mut i, 0);
        }
        let first = e.inner.lock().unwrap().pending.get("reg REGISTER").cloned().unwrap();
        let challenge = format!("SIP/2.0 401 Unauthorized\r\nCall-ID: reg\r\nCSeq: {} REGISTER\r\nWWW-Authenticate: Digest realm=\"asterisk\", nonce=\"abc123\"\r\n\r\n", first.cseq);
        e.on_response(Msg::parse(&challenge).unwrap());
        let authenticated = e.inner.lock().unwrap().pending.get("reg REGISTER").cloned().unwrap();
        assert_eq!(authenticated.tries, 1);
        assert!(authenticated.extra.iter().any(|h| h == "Expires: 0"));
        assert!(!e.inner.lock().unwrap().unregister_done);
        let ok = format!("SIP/2.0 200 OK\r\nCall-ID: reg\r\nCSeq: {} REGISTER\r\n\r\n", authenticated.cseq);
        e.on_response(Msg::parse(&ok).unwrap());
        let i = e.inner.lock().unwrap();
        assert!(i.unregister_done);
        assert!(i.unregister_ok);
        assert!(!i.registered);
    }

    #[test]
    fn unregister_rejection_is_not_reported_as_success() {
        let e = test_engine();
        {
            let mut i = e.inner.lock().unwrap();
            e.send_register(&mut i, 0);
        }
        let req = e.inner.lock().unwrap().pending.get("reg REGISTER").cloned().unwrap();
        let rejected = format!("SIP/2.0 603 Decline\r\nCall-ID: reg\r\nCSeq: {} REGISTER\r\n\r\n", req.cseq);
        e.on_response(Msg::parse(&rejected).unwrap());
        let i = e.inner.lock().unwrap();
        assert!(i.unregister_done);
        assert!(!i.unregister_ok);
    }

    #[test]
    fn service_code_waits_for_issabel_confirmation() {
        let e = Arc::new(test_engine());
        let worker = e.clone();
        let handle = thread::spawn(move || worker.service_code("*78"));
        let id = loop {
            let found = e.inner.lock().unwrap().calls.values().find(|c| c.service).map(|c| c.call_id.clone());
            if let Some(id) = found { break id; }
            thread::sleep(Duration::from_millis(5));
        };
        assert!(!handle.is_finished());
        let ok = format!("SIP/2.0 200 OK\r\nCall-ID: {id}\r\nCSeq: 1 INVITE\r\nTo: <sip:*78@192.168.200.11>;tag=remote\r\nContact: <sip:*78@192.168.200.11>\r\n\r\n");
        e.on_response(Msg::parse(&ok).unwrap());
        assert!(handle.join().unwrap().is_ok());
    }

    #[test]
    fn service_code_dnd_works_during_active_call_without_holding_it() {
        let e = test_engine();
        let active = e.call("180402", false).unwrap();
        establish_outgoing(&e, &active);
        let svc = e.call("*78", true).unwrap();
        let i = e.inner.lock().unwrap();
        assert!(!i.calls[&active].held);
        assert_eq!(i.active_call.as_deref(), Some(active.as_str()));
        assert!(i.calls[&svc].service);
    }

    #[test]
    fn manual_queue_codes_are_blocked_but_service_calls_are_allowed() {
        let e = test_engine();
        for target in ["*461", "*462", "sip:*462@example.invalid", " *461# "] {
            assert!(e.call(target, false).is_err());
            assert!(e.transfer("any", target, None).is_err());
        }
        assert!(e.inner.lock().unwrap().calls.is_empty());
        assert!(e.call("*461", true).is_ok());
    }

    #[test]
    fn queue_announcement_waits_for_bye_and_preserves_the_active_call() {
        for code in ["*461", "*462"] {
            let e = Arc::new(test_engine());
            let active = e.call("180402", false).unwrap();
            establish_outgoing(&e, &active);
            let worker = e.clone();
            let handle = thread::spawn(move || worker.service_code(code));
            let id = loop {
                let found = e.inner.lock().unwrap().calls.values().find(|c| c.service).map(|c| c.call_id.clone());
                if let Some(id) = found { break id; }
                thread::sleep(Duration::from_millis(5));
            };
            let body = sdp("127.0.0.1", 14000, &[0]);
            let response = format!("SIP/2.0 200 OK\r\nCall-ID: {id}\r\nCSeq: 1 INVITE\r\nTo: <sip:{code}@192.168.200.11>;tag=remote\r\nContact: <sip:{code}@192.168.200.11>\r\n\r\n{body}");
            e.on_response(Msg::parse(&response).unwrap());
            {
                let i = e.inner.lock().unwrap();
                assert!(i.calls[&id].media.is_some());
                assert!(!i.calls[&active].held);
                assert_eq!(i.active_call.as_deref(), Some(active.as_str()));
            }
            assert!(!handle.is_finished());
            let bye = format!("BYE sip:2102@127.0.0.1 SIP/2.0\r\nCall-ID: {id}\r\nCSeq: 2 BYE\r\n\r\n");
            e.on_request(Msg::parse(&bye).unwrap(), e.server);
            assert!(handle.join().unwrap().is_ok());
            assert!(!e.inner.lock().unwrap().calls.contains_key(&id));
        }
    }

    #[test]
    fn blind_and_attended_transfer_build_valid_refer_headers() {
        let e = test_engine();
        let first = e.call("180402", false).unwrap();
        establish_outgoing(&e, &first);
        e.transfer(&first, "2102", None).unwrap();
        {
            let i = e.inner.lock().unwrap();
            let req = i.pending.get(&format!("{first} REFER")).unwrap();
            assert!(req.extra.iter().any(|h| h == "Refer-To: <sip:2102@192.168.200.11>"));
        }
        let second = e.call("2105", false).unwrap();
        establish_outgoing(&e, &second);
        e.transfer(&first, "2105", Some(&second)).unwrap();
        let i = e.inner.lock().unwrap();
        let req = i.pending.get(&format!("{first} REFER")).unwrap();
        let rt = req.extra.iter().find(|h| h.starts_with("Refer-To:")).unwrap();
        assert!(rt.contains("?Replaces="));
        assert!(rt.contains("%3Bto-tag%3D"));
        assert!(rt.contains("%3Bfrom-tag%3D"));
    }

    #[test]
    fn dtmf_sends_sip_info_relay_on_established_call() {
        let e = test_engine();
        let spy = e.call("555", false).unwrap();
        establish_outgoing(&e, &spy);
        e.dtmf('*', Some(&spy));
        let i = e.inner.lock().unwrap();
        let req = i.pending.get(&format!("{spy} INFO")).expect("SIP INFO deve ser enviado no diálogo");
        assert_eq!(req.ctype, "application/dtmf-relay");
        assert_eq!(req.body, "Signal=*\r\nDuration=160\r\n");
    }

    #[test]
    fn dnd_rejects_incoming_invite_silently_without_holding_active_call_or_blocking_outbound() {
        let events = Arc::new(Mutex::new(Vec::<(String, Value)>::new()));
        let sink = events.clone();
        let sock = UdpSocket::bind("127.0.0.1:0").unwrap();
        let server = "127.0.0.1:5099".parse().unwrap();
        let e = Engine {
            sock, server, domain: "192.168.200.11".into(),
            cfg: Config { server: "192.168.200.11".into(), user: "2102".into(), login: "2102".into(), password: "secret".into() },
            ip: "127.0.0.1".into(), port: 5060,
            emit: Box::new(move |ev, payload| { sink.lock().unwrap().push((ev.to_string(), payload)); }),
            inner: Mutex::new(Inner {
                pending: HashMap::new(), reg_call_id: "reg".into(), reg_tag: "tag".into(), reg_cseq: 0,
                next_reg: Instant::now(), registered: true, subs: HashMap::new(), calls: HashMap::new(), active_call: None, dnd: false, unregister_done: false, unregister_ok: false, service_outcomes: HashMap::new(),
            }),
            running: AtomicBool::new(false), ctl: Arc::new(MediaCtl::new()),
        };
        let active = e.call("16101", false).unwrap();
        establish_outgoing(&e, &active);
        e.set_dnd(true);
        events.lock().unwrap().clear();
        let invite = "INVITE sip:2102@127.0.0.1:5060 SIP/2.0\r\nVia: SIP/2.0/UDP 127.0.0.1:5099;branch=z9hG4bK-dnd\r\nFrom: \"Porta Externa\" <sip:16101@192.168.200.11>;tag=rem1\r\nTo: <sip:2102@192.168.200.11>\r\nCall-ID: incoming-dnd-1\r\nCSeq: 1 INVITE\r\nContact: <sip:16101@127.0.0.1:5099>\r\n\r\n";
        e.on_request(Msg::parse(invite).unwrap(), server);
        {
            let i = e.inner.lock().unwrap();
            assert!(!i.calls.contains_key("incoming-dnd-1"));
            assert!(!i.calls[&active].held);
            assert_eq!(i.active_call.as_deref(), Some(active.as_str()));
        }
        assert!(events.lock().unwrap().is_empty());
        let outbound = e.call("180402", false).unwrap();
        assert!(e.inner.lock().unwrap().calls.contains_key(&outbound));
    }
}
