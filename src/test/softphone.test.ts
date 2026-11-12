import { describe, it, expect } from "vitest";
import { canDisableAutoAnswer } from "@/lib/softphone";
describe("auto-answer PIN", () => {
  it("accepts 1234", () => expect(canDisableAutoAnswer("1234")).toBe(true));
  it("rejects other PINs", () => expect(canDisableAutoAnswer("0000")).toBe(false));
});
