// Telemetria local P2P: socket e thread próprios, sem compartilhar estado com SIP/RTP.
// Apenas presença e motivo do DND circulam; não há credenciais, áudio ou controle de chamadas.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::net::{SocketAddr, ToSocketAddrs, UdpSocket};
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
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

fn valid_state(s: &str) -> bool {
    matches!(s, "unknown" | "offline" | "idle" | "ringing" | "busy" | "dnd")
}

pub struct Telemetry {
    sock: UdpSocket,
    instance: String,
    peers: Vec<SocketAddr>,
    emit: Emit,
    running: AtomicBool,
    packet: Mutex<StatePacket>,
}

impl Telemetry {
    pub fn start(ext: String, name: String, peers: Vec<String>, emit: Emit) -> Result<Arc<Telemetry>, String> {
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
            state: "offline".into(), reason: String::new(), since: 0, sent: now_ms(),
        };
        let telemetry = Arc::new(Telemetry {
            sock, instance, peers, emit, running: AtomicBool::new(true), packet: Mutex::new(packet),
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
        for peer in &self.peers { let _ = self.sock.send_to(&raw, peer); }
    }

    pub fn publish(&self, state: &str, reason: &str, since: u64) {
        if !valid_state(state) { return; }
        let mut p = self.packet.lock().unwrap();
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
            let Ok((n, _src)) = self.sock.recv_from(&mut buf) else { continue };
            let Ok(p) = serde_json::from_slice::<StatePacket>(&buf[..n]) else { continue };
            if p.v != 1 || p.instance == self.instance || p.instance.len() > 64 || p.ext.is_empty() || p.ext.len() > 64
                || p.name.len() > 80 || p.reason.len() > 80 || !valid_state(&p.state) { continue; }
            (self.emit)("telemetry-state", json!({
                "ext": p.ext, "name": p.name, "state": p.state,
                "reason": if p.state == "dnd" { p.reason } else { String::new() },
                "since": p.since, "receivedAt": now_ms(),
            }));
        }
    }

    pub fn stop(&self) {
        self.publish("offline", "", 0);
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
    fn packet_roundtrip_keeps_dnd_reason_without_credentials() {
        let p = StatePacket { v: 1, instance: "pc1".into(), ext: "2102".into(), name: "Igor".into(), state: "dnd".into(), reason: "Banheiro".into(), since: 123, sent: 456 };
        let raw = serde_json::to_string(&p).unwrap();
        let decoded: StatePacket = serde_json::from_str(&raw).unwrap();
        assert_eq!(decoded.ext, "2102");
        assert_eq!(decoded.reason, "Banheiro");
        assert!(!raw.contains("password"));
    }

    #[test]
    fn publish_reaches_a_manual_peer_without_touching_sip() {
        let peer = UdpSocket::bind("127.0.0.1:0").unwrap();
        peer.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let telemetry = Telemetry::start(
            "2102".into(), "Igor".into(), vec![peer.local_addr().unwrap().to_string()], Box::new(|_, _| {}),
        ).unwrap();
        telemetry.publish("dnd", "Banheiro", 123);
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
        telemetry.stop();
    }
}
