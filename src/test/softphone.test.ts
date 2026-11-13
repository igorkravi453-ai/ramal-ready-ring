import { describe, it, expect } from "vitest";
import { canDisableAutoAnswer, canEnableSupervisor, parsePresence } from "@/lib/softphone";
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
  it("offline pidf", () => expect(parsePresence(`<presence><tuple><status><basic>closed</basic></status></tuple></presence>`)).toBe("offline"));
});

describe("formatDuration", () => {
  it("minutos e segundos", () => expect(formatDuration(454_000)).toBe("07:34"));
  it("com horas", () => expect(formatDuration(3_725_000)).toBe("1:02:05"));
});
