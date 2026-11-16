import { describe, it, expect } from "vitest";
import { canDisableAutoAnswer, canEnableSupervisor, parsePresence, settlePresence, passwordChangeError, DND_NOTIFY_GRACE_MS } from "@/lib/softphone";
import { formatDuration } from "@/lib/softphone";
describe("auto-answer PIN", () => {
  it("accepts 1234", () => expect(canDisableAutoAnswer("1234")).toBe(true));
  it("rejects other PINs", () => expect(canDisableAutoAnswer("0000")).toBe(false));
});
describe("supervisor PIN", () => {
  it("accepts 1234", () => expect(canEnableSupervisor("1234")).toBe(true));
  it("rejects others", () => expect(canEnableSupervisor("9999")).toBe(false));
});
describe("presence parsing", () => {
  const d = (inner: string) => `<?xml version="1.0"?><dialog-info xmlns="urn:ietf:params:xml:ns:dialog-info">${inner}</dialog-info>`;
  it("idle", () => expect(parsePresence(d(`<dialog id="2102"><state>terminated</state></dialog>`))).toBe("idle"));
  it("idle with no dialogs", () => expect(parsePresence(d(""))).toBe("idle"));
  it("ringing", () => expect(parsePresence(d(`<dialog id="x" direction="recipient"><state>early</state></dialog>`))).toBe("ringing"));
  it("busy in call", () => expect(parsePresence(d(`<dialog id="x" direction="recipient"><state>confirmed</state><remote><identity>sip:100@x</identity></remote></dialog>`))).toBe("busy"));
  it("dnd when busy without call", () => expect(parsePresence(d(`<dialog id="2102"><state>confirmed</state></dialog>`))).toBe("dnd"));
  it("normal confirmed call after ringing is busy, not DND", () => expect(parsePresence(d(`<dialog id="2102"><state>confirmed</state></dialog>`), "ringing")).toBe("busy"));
  it("terminated subscription is offline", () => expect(parsePresence(`<?xml version="1.0"?><dialog-info state="terminated" xmlns="urn:ietf:params:xml:ns:dialog-info"></dialog-info>`)).toBe("offline"));
  it("offline pidf", () => expect(parsePresence(`<presence><tuple><status><basic>closed</basic></status></tuple></presence>`)).toBe("offline"));
  it("keeps recent DND through a delayed idle notification", () => expect(settlePresence("dnd", "idle", DND_NOTIFY_GRACE_MS - 1)).toBe("dnd"));
  it("allows DND exit after the delayed notification window", () => expect(settlePresence("dnd", "idle", DND_NOTIFY_GRACE_MS)).toBe("idle"));
});

describe("SIP password change", () => {
  it("requires the current password", () => expect(passwordChangeError("atual", "errada", "nova", "nova")).toBe("A senha atual está incorreta"));
  it("requires the new password twice", () => expect(passwordChangeError("atual", "atual", "nova", "outra")).toBe("As novas senhas não coincidem"));
  it("accepts current password and matching confirmation", () => expect(passwordChangeError("atual", "atual", "nova", "nova")).toBeNull());
  it("leaves the password unchanged when all fields are empty", () => expect(passwordChangeError("atual", "", "", "")).toBeNull());
});

describe("formatDuration", () => {
  it("minutos e segundos", () => expect(formatDuration(454_000)).toBe("07:34"));
  it("com horas", () => expect(formatDuration(3_725_000)).toBe("1:02:05"));
});
