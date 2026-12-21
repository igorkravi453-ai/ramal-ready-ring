import { isQueueServiceTarget } from "@/lib/queue-dnd";

type ServiceSession = {
  on: (event: string, handler: (event?: any) => void) => void;
  connection?: RTCPeerConnection;
  terminate: () => void;
  mute?: (options: { audio: boolean }) => void;
};
type ServiceUa = {
  call: (target: string, options: Record<string, unknown>) => ServiceSession;
};

// Separate from the visible call session: never bind it to history or call controls.
export function sendWebService(ua: ServiceUa, domain: string, code: string, volume: () => number): Promise<void> {
  return new Promise((resolve, reject) => {
    const audible = isQueueServiceTarget(code);
    let settled = false;
    let confirmed = false;
    let session: ServiceSession | undefined;
    let audio: HTMLAudioElement | undefined;
    let connection: RTCPeerConnection | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const missing = () => new Error("O Issabel não confirmou a alteração");
    const play = (stream: MediaStream) => {
      if (settled || !audible) return;
      audio ??= new Audio();
      audio.volume = Math.max(0, Math.min(1, volume() / 100));
      audio.srcObject = stream;
      void audio.play().catch(() => {});
    };
    const track = (event: RTCTrackEvent) => play(event.streams[0] ?? new MediaStream([event.track]));
    const attach = (pc?: RTCPeerConnection) => {
      if (!audible || !pc || pc === connection) return;
      connection = pc;
      pc.addEventListener("track", track);
      const tracks = pc.getReceivers().map((receiver) => receiver.track).filter((t) => t.kind === "audio");
      if (tracks.length) play(new MediaStream(tracks));
    };
    const finish = (error?: Error, terminate = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      connection?.removeEventListener("track", track);
      if (audio) { audio.pause(); audio.srcObject = null; }
      if (terminate) { try { session?.terminate(); } catch { /* Already ended. */ } }
      if (error) reject(error); else resolve();
    };
    timer = setTimeout(() => finish(missing(), true), 6500);
    try {
      session = ua.call(`sip:${code}@${domain}`, {
        mediaConstraints: { audio: true, video: false },
        // Do not transmit the operator's microphone during a service announcement.
        eventHandlers: { connecting: () => session?.mute?.({ audio: true }) },
      });
      session.on("peerconnection", (event) => attach(event?.peerconnection));
      attach(session.connection);
      session.on("confirmed", () => {
        if (settled) return;
        confirmed = true;
        if (!audible) { finish(undefined, true); return; }
        attach(session?.connection);
        clearTimeout(timer);
        // Wait for the PBX to finish the recording; bounded if it never hangs up.
        timer = setTimeout(() => finish(undefined, true), 8000);
      });
      session.on("ended", () => finish(confirmed ? undefined : missing()));
      session.on("failed", () => finish(confirmed ? undefined : missing(), true));
    } catch { finish(missing(), true); }
  });
}