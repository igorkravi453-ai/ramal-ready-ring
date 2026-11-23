// Telemetria local P2P: socket e thread próprios, sem compartilhar estado com SIP/RTP.
// Apenas presença e motivo do DND circulam; não há credenciais, áudio ou controle de chamadas.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const TELEMETRY_PORT: u16 = 50610;
const HEARTBEAT_MS: u64 = 5_000;
type Emit = Box<dyn Fn(&str, Value) + Send + Sync>;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StatePacket {
    pub v: u8,
    pub instance: String,
    pub ext: String,
    pub name: String,
    pub state: String,
    pub reason: String,
    pub since: u64,
    pub sent: u64,
    /// Atendimento automático ligado nesta estação.
    #[serde(default)]
    pub aa: bool,
    /// Estação com painel de supervisão: os operadores passam a enviar direto (unicast) para ela.
    #[serde(default)]
    pub sup: bool,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

fn valid_state(s: &str) -> bool {
    matches!(s, "unknown" | "offline" | "idle" | "ringing" | "busy" | "dnd")
}

/// IPv4 locais (via rotas do sistema, sem enviar pacotes) convertidos em broadcast /24.
fn subnet_broadcasts(server: &str) -> Vec<Ipv4Addr> {
    let mut out = Vec::new();
    // A placa que fala com o Issabel vem primeiro: é a rede real dos operadores.
    let server_probe = if server.is_empty() { String::new() } else if server.contains(':') { server.to_string() } else { format!("{server}:5060") };
    let probes = [server_probe.as_str(), "8.8.8.8:80", "192.168.0.1:80", "10.0.0.1:80", "172.16.0.1:80"];
    for probe in probes {
        if probe.is_empty() { continue; }
        let Ok(s) = UdpSocket::bind("0.0.0.0:0") else { continue };
        if s.connect(probe).is_err() { continue; }
        if let Ok(SocketAddr::V4(a)) = s.local_addr() {
            if let Some(b) = broadcast_24(IpAddr::V4(*a.ip())) { if !out.contains(&b) { out.push(b); } }
        }
    }
    out
}

fn broadcast_24(ip: IpAddr) -> Option<Ipv4Addr> {
    let IpAddr::V4(v4) = ip else { return None };
    if v4.is_loopback() || v4.is_unspecified() || v4.is_link_local() { return None; }
    let o = v4.octets();
    Some(Ipv4Addr::new(o[0], o[1], o[2], 255))
}

pub struct Telemetry {
    sock: UdpSocket,
    instance: String,
    peers: Vec<SocketAddr>,
    broadcasts: Vec<Ipv4Addr>,
    learned: Mutex<Vec<SocketAddr>>,
    emit: Emit,
    running: AtomicBool,
    packet: Mutex<StatePacket>,
}

impl Telemetry {
    pub fn start(ext: String, name: String, peers: Vec<String>, server: String, emit: Emit) -> Result<Arc<Telemetry>, String> {
        let ext = ext.trim().to_string();
        if ext.is_empty() || ext.len() > 64 { return Err("Ramal inválido para telemetria".into()); }
        let sock = UdpSocket::bind(("0.0.0.0", TELEMETRY_PORT)).map_err(|e| format!("Não foi possível abrir a telemetria UDP {TELEMETRY_PORT}: {e}"))?;
        sock.set_broadcast(true).map_err(|e| e.to_string())?;
        sock.set_read_timeout(Some(Duration::from_millis(250))).map_err(|e| e.to_string())?;
        let peers = peers.iter().take(32).filter_map(|p| {
            let value = p.trim();
            if value.is_empty() { return None; }
            let target = if value.contains(':') { value.to_string() } else { format!("{value}:{TELEMETRY_PORT}") };
            target.to_socket_addrs().ok()?.find(|a| a.is_ipv4())
        }).collect();
        let instance = format!("{:016x}", rand::random::<u64>());
        let packet = StatePacket {
            v: 1, instance: instance.clone(), ext, name: name.trim().chars().take(80).collect(),
            state: "offline".into(), reason: String::new(), since: 0, sent: now_ms(), aa: true, sup: false,
        };
        let broadcasts = subnet_broadcasts(server.trim().trim_start_matches("sip:"));
        let telemetry = Arc::new(Telemetry {
            sock, instance, peers, broadcasts, learned: Mutex::new(Vec::new()), emit, running: AtomicBool::new(true), packet: Mutex::new(packet),
        });
        let rx = telemetry.clone();
        thread::spawn(move || rx.recv_loop());
        let tx = telemetry.clone();
        thread::spawn(move || tx.heartbeat_loop());
        Ok(telemetry)
    }

    fn send_packet(&self, packet: &StatePacket) {
        let Ok(raw) = serde_json::to_vec(packet) else { return };
        let _ = self.sock.send_to(&raw, ("255.255.255.255", TELEMETRY_PORT));
        // Broadcast direcionado da sub-rede (ex.: 192.168.101.255): o Windows entrega melhor que 255.255.255.255.
        for b in &self.broadcasts { let _ = self.sock.send_to(&raw, (*b, TELEMETRY_PORT)); }
        for peer in &self.peers { let _ = self.sock.send_to(&raw, peer); }
        let learned = self.learned.lock().unwrap().clone();
        for peer in learned { let _ = self.sock.send_to(&raw, peer); }
    }

    pub fn publish(&self, state: &str, reason: &str, since: u64, aa: bool, sup: bool) {
        if !valid_state(state) { return; }
        let mut p = self.packet.lock().unwrap();
        p.aa = aa;
        p.sup = sup;
        p.state = state.to_string();
        p.reason = if state == "dnd" { reason.chars().take(80).collect() } else { String::new() };
        p.since = since;
        p.sent = now_ms();
        self.send_packet(&p);
    }

    fn heartbeat_loop(self: Arc<Self>) {
        while self.running.load(Ordering::Relaxed) {
            let p = {
                let mut p = self.packet.lock().unwrap();
                p.sent = now_ms();
                p.clone()
            };
            self.send_packet(&p);
            thread::sleep(Duration::from_millis(HEARTBEAT_MS));
        }
    }

    fn recv_loop(self: Arc<Self>) {
        let mut buf = [0u8; 2048];
        while self.running.load(Ordering::Relaxed) {
            let Ok((n, src)) = self.sock.recv_from(&mut buf) else { continue };
            let Ok(p) = serde_json::from_slice::<StatePacket>(&buf[..n]) else { continue };
            if p.v != 1 || p.instance == self.instance || p.instance.len() > 64 || p.ext.is_empty() || p.ext.len() > 64
                || p.name.len() > 80 || p.reason.len() > 80 || !valid_state(&p.state) { continue; }
            // Aprende quem está na rede para também responder direto (unicast), sem cadastro manual.
            if src.is_ipv4() {
                let peer = SocketAddr::new(src.ip(), TELEMETRY_PORT);
                let mut l = self.learned.lock().unwrap();
                let is_new = !l.contains(&peer) && l.len() < 64;
                if is_new { l.push(peer); }
                drop(l);
                // Supervisor novo na rede: responde na hora, direto para ele.
                if is_new && p.sup {
                    let mine = self.packet.lock().unwrap().clone();
                    if let Ok(raw) = serde_json::to_vec(&mine) { let _ = self.sock.send_to(&raw, peer); }
                }
            }
            (self.emit)("telemetry-state", json!({
                "ext": p.ext, "name": p.name, "state": p.state,
                "reason": if p.state == "dnd" { p.reason } else { String::new() },
                "since": p.since, "receivedAt": now_ms(), "aa": p.aa,
            }));
        }
    }

    pub fn publish_offline(&self) {
        let (aa, sup) = { let p = self.packet.lock().unwrap(); (p.aa, p.sup) };
        self.publish("offline", "", 0, aa, sup);
    }

    pub fn stop(&self) {
        let (aa, sup) = { let p = self.packet.lock().unwrap(); (p.aa, p.sup) };
        self.publish("offline", "", 0, aa, sup);
        self.running.store(false, Ordering::Relaxed);
    }
}

impl Drop for Telemetry {
    fn drop(&mut self) { self.running.store(false, Ordering::Relaxed); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn telemetry_is_on_50610_and_accepts_only_presence_states() {
        assert_eq!(TELEMETRY_PORT, 50610);
        assert!(valid_state("dnd"));
        assert!(valid_state("busy"));
        assert!(!valid_state("registered"));
        assert!(!valid_state("password"));
    }

    #[test]
    fn subnet_broadcast_uses_local_24() {
        assert_eq!(broadcast_24("192.168.101.43".parse().unwrap()), Some(Ipv4Addr::new(192, 168, 101, 255)));
        assert_eq!(broadcast_24("127.0.0.1".parse().unwrap()), None);
    }

    #[test]
    fn packet_roundtrip_keeps_dnd_reason_without_credentials() {
        let p = StatePacket { v: 1, instance: "pc1".into(), ext: "2102".into(), name: "Igor".into(), state: "dnd".into(), reason: "Banheiro".into(), since: 123, sent: 456, aa: false, sup: true };
        let raw = serde_json::to_string(&p).unwrap();
        let decoded: StatePacket = serde_json::from_str(&raw).unwrap();
        assert_eq!(decoded.ext, "2102");
        assert_eq!(decoded.reason, "Banheiro");
        assert!(!decoded.aa);
        assert!(decoded.sup);
        assert!(!raw.contains("password"));
        // Pacotes de versões anteriores (sem aa/sup) continuam aceitos.
        let old: StatePacket = serde_json::from_str(r#"{"v":1,"instance":"x","ext":"2106","name":"","state":"idle","reason":"","since":0,"sent":0}"#).unwrap();
        assert!(!old.aa && !old.sup);
    }

    #[test]
    fn publish_reaches_a_manual_peer_without_touching_sip() {
        let peer = UdpSocket::bind("127.0.0.1:0").unwrap();
        peer.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let telemetry = Telemetry::start(
            "2102".into(), "Igor".into(), vec![peer.local_addr().unwrap().to_string()], String::new(), Box::new(|_, _| {}),
        ).unwrap();
        telemetry.publish("dnd", "Banheiro", 123, false, false);
        let mut buf = [0u8; 2048];
        let packet = loop {
            let (n, _) = peer.recv_from(&mut buf).unwrap();
            let packet: StatePacket = serde_json::from_slice(&buf[..n]).unwrap();
            // O heartbeat inicial pode sair como offline antes da primeira publicação da interface.
            if packet.state == "dnd" { break packet; }
        };
        assert_eq!(packet.ext, "2102");
        assert_eq!(packet.state, "dnd");
        assert_eq!(packet.reason, "Banheiro");
        assert_eq!(packet.since, 123);
        assert!(!packet.aa);
        telemetry.stop();
    }
}
