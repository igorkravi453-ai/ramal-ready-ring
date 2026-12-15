import { afterEach, describe, expect, it, vi } from "vitest";
import { startTraditionalRing } from "@/lib/sounds";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
describe("toque tradicional enquanto aguarda atendimento", () => {
  it("repete o toque duplo e interrompe todo o áudio e repetição ao parar", () => {
    vi.useFakeTimers();
    const nodes: { stop: ReturnType<typeof vi.fn> }[] = [];
    const disconnect = vi.fn();
    vi.stubGlobal("AudioContext", class {
      state = "running";
      currentTime = 0;
      destination = {};
      createGain() { return { connect: vi.fn(), disconnect, gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() } }; }
      createOscillator() {
        const node = { frequency: { value: 0 }, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null };
        nodes.push(node);
        return node;
      }
    });
    const stop = startTraditionalRing(80);
    expect(nodes).toHaveLength(4);
    vi.advanceTimersByTime(3000);
    expect(nodes).toHaveLength(8);
    stop();
    expect(disconnect).toHaveBeenCalledTimes(4);
    for (const node of nodes) expect(node.stop).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(6000);
    expect(nodes).toHaveLength(8);
  });
  it("volume zero não cria repetição", () => {
    vi.useFakeTimers();
    const stop = startTraditionalRing(0);
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });
});