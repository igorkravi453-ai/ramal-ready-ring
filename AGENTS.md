<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->
- Desktop build lives in src-tauri/ (Tauri v2); the native SIP engine (src-tauri/src/sip.rs UDP 5060 + media.rs RTP G.711) owns multiple call dialogs with hold/resume and is exposed as Tauri commands/events; the React UI switches via src/lib/native-sip.ts when running in Tauri, keeping the UI shared with the web (WebRTC) version.
- Desktop build: `TAURI_BUILD=1` switches TanStack Start to SPA mode and `scripts/tauri-prepare.mjs` copies `_shell.html` to `index.html`; the web build stays SSR. Why: Tauri needs static files, the web host needs the Worker.
- Live operator auditing (presence, DND reason, server-clock state duration, AA flag, active calls) syncs over HTTPS/Realtime via Lovable Cloud `public.operator_presence` (`src/lib/cloud-presence.ts`); softphones upsert on state change + 20s heartbeat and supervisors subscribe to Realtime + `list_operator_presence()` RPC. Why: corporate switches isolate PC-to-PC LAN traffic (blocking UDP/TCP between stations), whereas outbound HTTPS works everywhere with zero local server or IP setup and stays separate from SIP/RTP.
- Live supervisor-to-operator interactions (nudge, quick messages, reactions, remote DND clear with server-clock acknowledgment) sync over HTTPS/Realtime via Lovable Cloud `public.operator_interactions` (`src/lib/interactions.ts`, `src/components/interaction-ui.tsx`). Why: reuses the same firewall-safe HTTPS channel as presence auditing without modifying Issabel or opening LAN ports.
- Centralized team PIN, supervisor AA-disabled alerts, and per-peer last-contact lookup live in Lovable Cloud (`public.team_security` via SECURITY DEFINER RPCs, `public.supervisor_alerts` via Realtime, and `public.last_contacts` 1-row-per-peer PK lookup via `src/lib/cloud-extras.ts`). Why: rotating the PIN updates all stations immediately without exposing the hash, alerts arrive live on supervisor screens, and 1-row-per-peer upsert adds zero load to live presence.
- Floating call window (`/?view=call`, `src/components/call-window.tsx`) is opt-out via the default-checked `Modo chamada única` preference, syncing call controls over Tauri events on desktop (`call-state`/`call-action`) and as a draggable dialog in web preview. Why: lets operators choose MicroSIP-style separate call controls without altering the native SIP/RTP engine.
- Persist floating-call coordinates separately for web viewport and native physical monitor coordinates; clamp restoration to the available work area. Why: preserve operator placement without losing the window after monitor changes.
- Treat negative heartbeat age as zero without extending the expiry threshold. Why: Realtime can arrive after the last UI clock tick and must not briefly show offline.
- Compact the phone using height container queries and non-overflowing keypad tracks. Why: call controls must fit the native minimum size without scrolling or crushing digits.
- Sync shift ranking (`operator_presence.calls_answered` via backward-compatible `list_operator_presence_v2`), master operator-messaging toggle (`team_settings`), and management notice board with condo-ID prefix alerts (`team_notices`) over Lovable Cloud Realtime (`src/lib/team-board.ts`, `src/components/operator-panel.tsx`). Why: keeps older desktop stations working while giving every station instant ranking, room-absence tracking, condo call alerts, and centralized messaging control.
- Support blind and attended SIP `REFER` transfers (RFC 3515 / RFC 3891 `Replaces`) and allow DND service codes (`*78`/`*79`) during active calls in `src-tauri/src/sip.rs` without holding active media. Why: operators need call transfers and anti-interruption DND mid-call without dropping ongoing audio.
- Show Issabel SIP failure reasons (dual PT/MicroSIP banner + busy tone + history), internal-vs-condo ringtone differentiation, and general supervisor listening (`555` only) with dual DTMF signaling (RFC 4733 RTP with negotiated `telephone-event` PT + SIP `INFO` `application/dtmf-relay`) relayed from floating call window, inline phone, and monitor window. Why: ensures `*` reliably cycles ChanSpy calls across Asterisk `dtmfmode` settings with zero PBX edits.
- Send urgent operator call-help alerts (`kind: "sos_call"`) through `public.supervisor_alerts` Realtime (`src/lib/cloud-extras.ts`) with sound, pulsing card highlight, and 1-click `555` listening shortcut. Why: reuses the live supervisor alert channel without breaking older stations or adding extra tables.
- Render ranking/mural in a transparent, content-sized Tauri flyout centered left of the main window without resizing its owner; show condo alerts inline in the floating call window; reorder operator cards via Pointer Events (`dragDropEnabled: false`). Why: matches web card styling, avoids off-screen call alerts, and works in WebView2.
- Main-dialer digits edit the next destination in floating-call mode; call controls retain DTMF. Keep the last call result until retry/dismiss and exclude service codes. Why: operators need reliable next-call entry and immediate redial without history.
- Persist the floating call window size from innerSize (never outerSize). Why: outer size includes the undecorated window's shadow border, so every close/reopen grew the window.
- "Pedir apoio" in the floating call window is an isolated hold-to-send row (`HoldToSos`), separate from call controls. Why: prevents accidental SOS taps.
