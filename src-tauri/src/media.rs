// Áudio RTP nativo: G.711 (PCMU/PCMA) + DTMF RFC 2833, captura/reprodução via cpal.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SizedSample};
use std::collections::VecDeque;
use std::net::{SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

pub struct MediaCtl {
    pub speaker: AtomicU32,
    pub mic: AtomicU32,
    pub muted: AtomicBool,
    speaker_level: AtomicU32,
    mic_level: AtomicU32,
}
impl MediaCtl {
    pub fn new() -> Self {
        Self {
            speaker: AtomicU32::new(80),
            mic: AtomicU32::new(100),
            muted: AtomicBool::new(false),
            speaker_level: AtomicU32::new(0),
            mic_level: AtomicU32::new(0),
        }
    }

    /// Níveis RMS de 0.0 a 1.0 para os medidores do painel principal.
    pub fn levels(&self) -> (f32, f32) {
        (
            self.speaker_level.load(Ordering::Relaxed) as f32 / 1000.0,
            self.mic_level.load(Ordering::Relaxed) as f32 / 1000.0,
        )
    }
}

pub struct Media {
    stop: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    dtmf: Arc<Mutex<VecDeque<u8>>>,
    remote: Arc<Mutex<SocketAddr>>,
    cap: Buf,
    play: Buf,
    ctl: Arc<MediaCtl>,
}

type Buf = Arc<Mutex<VecDeque<f32>>>;

impl Media {
    pub fn start(sock: UdpSocket, remote: SocketAddr, pt: u8, dtmf_pt: u8, ctl: Arc<MediaCtl>) -> Media {
        Self::start_mode(sock, remote, pt, dtmf_pt, ctl, false)
    }

    pub fn start_receive_only(sock: UdpSocket, remote: SocketAddr, pt: u8, dtmf_pt: u8, ctl: Arc<MediaCtl>) -> Media {
        Self::start_mode(sock, remote, pt, dtmf_pt, ctl, true)
    }

    fn start_mode(sock: UdpSocket, remote: SocketAddr, pt: u8, dtmf_pt: u8, ctl: Arc<MediaCtl>, receive_only: bool) -> Media {
        let stop = Arc::new(AtomicBool::new(false));
        let paused = Arc::new(AtomicBool::new(false));
        let dtmf: Arc<Mutex<VecDeque<u8>>> = Arc::new(Mutex::new(VecDeque::new()));
        let cap: Buf = Arc::new(Mutex::new(VecDeque::new()));
        let play: Buf = Arc::new(Mutex::new(VecDeque::new()));
        let in_rate = Arc::new(AtomicU32::new(48000));
        let out_rate = Arc::new(AtomicU32::new(48000));
        let remote = Arc::new(Mutex::new(remote));
        let _ = sock.set_read_timeout(Some(Duration::from_millis(100)));
        let sock = Arc::new(sock);

        // Thread de áudio (os streams do cpal não são Send, então vivem aqui).
        {
            let (stop, cap, play, in_rate, out_rate) = (stop.clone(), cap.clone(), play.clone(), in_rate.clone(), out_rate.clone());
            thread::spawn(move || {
                let host = cpal::default_host();
                let input = if receive_only { None } else { host.default_input_device().and_then(|d| build_input(&d, cap, in_rate)) };
                let output = host.default_output_device().and_then(|d| build_output(&d, play, out_rate));
                while !stop.load(Ordering::Relaxed) {
                    thread::sleep(Duration::from_millis(50));
                }
                drop(input);
                drop(output);
            });
        }

        // Envio: 20 ms por pacote.
        {
            let (stop, paused, cap, sock, remote, ctl, dtmf, in_rate) = (stop.clone(), paused.clone(), cap.clone(), sock.clone(), remote.clone(), ctl.clone(), dtmf.clone(), in_rate.clone());
            thread::spawn(move || {
                let ssrc: u32 = rand::random();
                let mut seq: u16 = rand::random();
                let mut ts: u32 = rand::random();
                let mut next = Instant::now();
                while !stop.load(Ordering::Relaxed) {
                    next += Duration::from_millis(20);
                    let digit = dtmf.lock().unwrap().pop_front();
                    let dest = *remote.lock().unwrap();
                    if let Some(d) = digit {
                        // RFC 4733: 10 pacotes (~160 ms), últimos 3 com bit End para detecção confiável no Issabel/Asterisk.
                        for i in 0..10u16 {
                            let end = i >= 7;
                            let dur: u16 = 160 * (i.min(7) + 1);
                            let mut p = rtp_header(dtmf_pt, seq, ts, ssrc, i == 0);
                            p.extend_from_slice(&[d, if end { 0x80 | 10 } else { 10 }, (dur >> 8) as u8, dur as u8]);
                            let _ = sock.send_to(&p, dest);
                            seq = seq.wrapping_add(1);
                            thread::sleep(Duration::from_millis(if end { 10 } else { 20 }));
                        }
                        ts = ts.wrapping_add(160 * 8);
                        cap.lock().unwrap().clear();
                        update_level(&ctl.mic_level, 0);
                        next = Instant::now();
                        continue;
                    }
                    let need = (in_rate.load(Ordering::Relaxed) / 50) as usize;
                    let chunk: Vec<f32> = {
                        let mut c = cap.lock().unwrap();
                        while c.len() > need * 10 { c.pop_front(); }
                        if c.len() >= need { c.drain(..need).collect() } else { vec![0.0; need] }
                    };
                    let gain = if receive_only || paused.load(Ordering::Relaxed) || ctl.muted.load(Ordering::Relaxed) { 0.0 } else { ctl.mic.load(Ordering::Relaxed) as f32 / 100.0 };
                    update_level(&ctl.mic_level, samples_level(&chunk, gain));
                    let pcm = resample(&chunk, 160);
                    let mut p = rtp_header(pt, seq, ts, ssrc, false);
                    for s in pcm {
                        let v = ((s * gain).clamp(-1.0, 1.0) * 32767.0) as i16;
                        p.push(if pt == 8 { alaw_enc(v) } else { ulaw_enc(v) });
                    }
                    let _ = sock.send_to(&p, dest);
                    seq = seq.wrapping_add(1);
                    ts = ts.wrapping_add(160);
                    let now = Instant::now();
                    if next > now { thread::sleep(next - now); } else { next = now; }
                }
            });
        }

        // Recepção.
        {
            let (stop, paused, play, sock, remote, ctl, out_rate) = (stop.clone(), paused.clone(), play.clone(), sock.clone(), remote.clone(), ctl.clone(), out_rate.clone());
            thread::spawn(move || {
                let mut buf = [0u8; 2048];
                while !stop.load(Ordering::Relaxed) {
                    let (n, src) = match sock.recv_from(&mut buf) {
                        Ok(received) => received,
                        Err(_) => { update_level(&ctl.speaker_level, 0); continue; }
                    };
                    if n < 12 || buf[0] >> 6 != 2 { continue; }
                    // Continua drenando os pacotes em espera, sem acumular áudio antigo.
                    if paused.load(Ordering::Relaxed) { update_level(&ctl.speaker_level, 0); continue; }
                    // RTP simétrico: acompanha a porta ativa do Issabel mesmo após hold/unhold ou re-INVITE.
                    if !src.ip().is_unspecified() && src.port() != 0 {
                        let mut rem = remote.lock().unwrap();
                        if *rem != src { *rem = src; }
                    }
                    let rpt = buf[1] & 0x7f;
                    if rpt != 0 && rpt != 8 { continue; }
                    let mut off = 12 + (buf[0] & 0x0f) as usize * 4;
                    if buf[0] & 0x10 != 0 && n >= off + 4 {
                        off += 4 + (u16::from_be_bytes([buf[off + 2], buf[off + 3]]) as usize) * 4;
                    }
                    if off >= n { continue; }
                    let gain = ctl.speaker.load(Ordering::Relaxed) as f32 / 100.0;
                    let pcm: Vec<f32> = buf[off..n].iter().map(|&b| {
                        let v = if rpt == 8 { alaw_dec(b) } else { ulaw_dec(b) };
                        v as f32 / 32768.0 * gain
                    }).collect();
                    update_level(&ctl.speaker_level, samples_level(&pcm, 1.0));
                    let rate = out_rate.load(Ordering::Relaxed) as usize;
                    let out = resample(&pcm, pcm.len() * rate / 8000);
                    let mut p = play.lock().unwrap();
                    p.extend(out);
                    let max = rate / 4; // no máximo 250 ms de atraso
                    while p.len() > max { p.pop_front(); }
                }
            });
        }

        Media { stop, paused, dtmf, remote, cap, play, ctl }
    }

    /// Pausa/retoma sem fechar os dispositivos de áudio nem trocar a porta RTP.
    pub fn pause(&self, on: bool) {
        self.paused.store(on, Ordering::Relaxed);
        self.cap.lock().unwrap().clear();
        self.play.lock().unwrap().clear();
    }

    pub fn update_remote(&self, addr: SocketAddr) {
        if addr.ip().is_unspecified() || addr.port() == 0 { return; }
        *self.remote.lock().unwrap() = addr;
    }

    pub fn dtmf(&self, d: char) {
        let code = match d {
            '0'..='9' => d as u8 - b'0',
            '*' => 10,
            '#' => 11,
            _ => return,
        };
        self.dtmf.lock().unwrap().push_back(code);
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
        self.ctl.speaker_level.store(0, Ordering::Relaxed);
        self.ctl.mic_level.store(0, Ordering::Relaxed);
    }
}

impl Drop for Media {
    fn drop(&mut self) { self.stop(); }
}

fn rtp_header(pt: u8, seq: u16, ts: u32, ssrc: u32, marker: bool) -> Vec<u8> {
    let mut p = Vec::with_capacity(12 + 160);
    p.push(0x80);
    p.push(pt | if marker { 0x80 } else { 0 });
    p.extend_from_slice(&seq.to_be_bytes());
    p.extend_from_slice(&ts.to_be_bytes());
    p.extend_from_slice(&ssrc.to_be_bytes());
    p
}

/// RMS com o mesmo ganho enviado/reproduzido; não altera o áudio da chamada.
fn samples_level(samples: &[f32], gain: f32) -> u32 {
    if samples.is_empty() || gain <= 0.0 { return 0; }
    let rms = (samples.iter().map(|sample| sample * sample).sum::<f32>() / samples.len() as f32).sqrt();
    (rms * gain * 2500.0).clamp(0.0, 1000.0).round() as u32
}

fn update_level(level: &AtomicU32, target: u32) {
    let previous = level.load(Ordering::Relaxed);
    let next = if target > previous {
        (previous + target * 4) / 5
    } else {
        (previous * 4 + target) / 5
    };
    level.store(next, Ordering::Relaxed);
}

fn resample(input: &[f32], out_len: usize) -> Vec<f32> {
    if input.is_empty() || out_len == 0 { return vec![0.0; out_len]; }
    if input.len() == out_len { return input.to_vec(); }
    let ratio = input.len() as f32 / out_len as f32;
    (0..out_len).map(|i| {
        let x = i as f32 * ratio;
        let j = x as usize;
        let f = x - j as f32;
        let a = input[j.min(input.len() - 1)];
        let b = input[(j + 1).min(input.len() - 1)];
        a + (b - a) * f
    }).collect()
}

fn build_input(dev: &cpal::Device, cap: Buf, rate: Arc<AtomicU32>) -> Option<cpal::Stream> {
    let cfg = dev.default_input_config().ok()?;
    rate.store(cfg.sample_rate().0, Ordering::Relaxed);
    let fmt = cfg.sample_format();
    let cfg: cpal::StreamConfig = cfg.into();
    let s = match fmt {
        cpal::SampleFormat::F32 => input_stream::<f32>(dev, &cfg, cap),
        cpal::SampleFormat::I16 => input_stream::<i16>(dev, &cfg, cap),
        cpal::SampleFormat::U16 => input_stream::<u16>(dev, &cfg, cap),
        cpal::SampleFormat::I32 => input_stream::<i32>(dev, &cfg, cap),
        _ => None,
    }?;
    s.play().ok()?;
    Some(s)
}

fn input_stream<T>(dev: &cpal::Device, cfg: &cpal::StreamConfig, cap: Buf) -> Option<cpal::Stream>
where T: SizedSample, f32: FromSample<T> {
    let ch = cfg.channels as usize;
    dev.build_input_stream(cfg, move |data: &[T], _: &cpal::InputCallbackInfo| {
        let mut c = cap.lock().unwrap();
        for frame in data.chunks(ch) {
            c.push_back(frame[0].to_sample::<f32>());
        }
    }, |e| eprintln!("entrada de áudio: {e}"), None).ok()
}

fn build_output(dev: &cpal::Device, play: Buf, rate: Arc<AtomicU32>) -> Option<cpal::Stream> {
    let cfg = dev.default_output_config().ok()?;
    rate.store(cfg.sample_rate().0, Ordering::Relaxed);
    let fmt = cfg.sample_format();
    let cfg: cpal::StreamConfig = cfg.into();
    let s = match fmt {
        cpal::SampleFormat::F32 => output_stream::<f32>(dev, &cfg, play),
        cpal::SampleFormat::I16 => output_stream::<i16>(dev, &cfg, play),
        cpal::SampleFormat::U16 => output_stream::<u16>(dev, &cfg, play),
        cpal::SampleFormat::I32 => output_stream::<i32>(dev, &cfg, play),
        _ => None,
    }?;
    s.play().ok()?;
    Some(s)
}

fn output_stream<T>(dev: &cpal::Device, cfg: &cpal::StreamConfig, play: Buf) -> Option<cpal::Stream>
where T: SizedSample + FromSample<f32> {
    let ch = cfg.channels as usize;
    dev.build_output_stream(cfg, move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
        let mut p = play.lock().unwrap();
        for frame in data.chunks_mut(ch) {
            let v = p.pop_front().unwrap_or(0.0);
            for s in frame.iter_mut() { *s = T::from_sample(v); }
        }
    }, |e| eprintln!("saída de áudio: {e}"), None).ok()
}

// ---- G.711 ----
pub fn ulaw_enc(pcm: i16) -> u8 {
    const BIAS: i32 = 0x84;
    let mut s = pcm as i32;
    let sign = if s < 0 { s = -s; 0x80 } else { 0 };
    if s > 32635 { s = 32635; }
    s += BIAS;
    let mut exp = 7;
    let mut mask = 0x4000;
    while exp > 0 && s & mask == 0 { exp -= 1; mask >>= 1; }
    let mant = (s >> (exp + 3)) & 0x0f;
    !(sign | (exp << 4) | mant) as u8
}
pub fn ulaw_dec(u: u8) -> i16 {
    let u = !u as i32;
    let sign = u & 0x80;
    let exp = (u >> 4) & 0x07;
    let mant = u & 0x0f;
    let s = (((mant << 3) + 0x84) << exp) - 0x84;
    (if sign != 0 { -s } else { s }) as i16
}
pub fn alaw_enc(pcm: i16) -> u8 {
    let mut s = pcm as i32;
    let sign = if s >= 0 { 0x80 } else { s = -s - 1; 0 };
    if s > 32767 { s = 32767; }
    let v = if s < 256 { s >> 4 } else {
        let mut exp = 7;
        while exp > 1 && s & (0x4000 >> (7 - exp)) == 0 { exp -= 1; }
        (exp << 4) | ((s >> (exp + 3)) & 0x0f)
    };
    ((sign | v) ^ 0x55) as u8
}
pub fn alaw_dec(a: u8) -> i16 {
    let a = (a ^ 0x55) as i32;
    let sign = a & 0x80;
    let exp = (a >> 4) & 0x07;
    let mant = a & 0x0f;
    let s = if exp == 0 { (mant << 4) + 8 } else { ((mant << 4) + 0x108) << (exp - 1) };
    (if sign != 0 { s } else { -s }) as i16
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn audio_meter_tracks_voice_and_decays_without_clipping() {
        assert_eq!(samples_level(&[0.0; 160], 1.0), 0);
        assert_eq!(samples_level(&[0.2; 160], 1.0), 500);
        assert_eq!(samples_level(&[1.0; 160], 2.0), 1000);
        let level = AtomicU32::new(0);
        update_level(&level, 500);
        assert_eq!(level.load(Ordering::Relaxed), 400);
        update_level(&level, 0);
        assert_eq!(level.load(Ordering::Relaxed), 320);
    }

    #[test]
    fn g711_roundtrip() {
        for v in [-30000i16, -1000, -10, 0, 10, 1000, 30000] {
            assert!((ulaw_dec(ulaw_enc(v)) as i32 - v as i32).abs() <= (v as i32).abs() / 16 + 8);
            assert!((alaw_dec(alaw_enc(v)) as i32 - v as i32).abs() <= (v as i32).abs() / 16 + 16);
        }
    }
}
