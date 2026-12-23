import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: mock.rows, error: null }) }) }) }) }),
  channel: () => { const ch = { on: () => ch, subscribe: () => ch }; return ch; }, removeChannel: vi.fn(),
} }));
import { useTeamNotices } from "@/lib/team-board";
import { matchCondoNotice } from "@/lib/softphone";
beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });
it("retira aviso e alerta por condomínio ao vencer, sem recarregar a estação", async () => {
  const now = Date.now();
  mock.rows = [{ id: "notice1", condo_id: "180", message: "Portão", author_name: "Igor", active: true, created_at: new Date(now).toISOString(), expires_at: new Date(now + 1000).toISOString() }];
  const { result } = renderHook(() => useTeamNotices());
  await act(async () => {});
  expect(result.current).toHaveLength(1);
  expect(matchCondoNotice("180402", result.current)?.id).toBe("notice1");
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(result.current).toHaveLength(0);
  expect(matchCondoNotice("180402", result.current)).toBeNull();
});
