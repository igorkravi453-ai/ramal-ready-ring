import { historyNumber } from "@/lib/softphone";

export type CallResult = { peer: string; label: string; failed: boolean };

/** Keep the last real destination until explicitly dismissed or another call starts. */
export function makeCallResult(peer: string, connected: boolean, failureLabel?: string): CallResult | null {
  const target = historyNumber(peer);
  if (!target || target.startsWith("*") || target === "555") return null;
  return { peer: target, label: failureLabel || (connected ? "Chamada encerrada" : "Chamada não atendida"), failed: !!failureLabel || !connected };
}

/** The main dialer edits numbers while call controls retain their own DTMF. */
export function shouldSendDialerDtmf(singleCallMode: boolean, dialing: boolean, spyActive: boolean, digit: string): boolean {
  return (spyActive && digit === "*") || (singleCallMode && !dialing);
}

/** Never surface "Ligar de novo" for calls auto-rejected during DND or untracked missed invites. */
export function shouldRecordEndedCallResult(opts: {
  wasTracked: boolean;
  dndRejected: boolean;
  reason?: number | string | null;
}): boolean {
  if (opts.dndRejected) return false;
  if (!opts.wasTracked && opts.reason === "missed") return false;
  return true;
}