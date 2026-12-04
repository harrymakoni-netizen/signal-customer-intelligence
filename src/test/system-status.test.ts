// @vitest-environment node
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { selectedProvider } from "@/server/ai/routing";
import { mode } from "@/server/whatsapp";
import * as routes from "@/server/routes";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

beforeEach(async () => {
  testUsers();
  await freshStore();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(closeTestStores);

it("forces offline providers in demo mode and exposes clean status only to IT", async () => {
  vi.stubEnv("DEMO_MODE", "1");
  vi.stubEnv("SIGNAL_AI_PROVIDER", "gemini");
  vi.stubEnv("WHATSAPP_MODE", "live");
  expect(selectedProvider()).toBe("simulator");
  expect(mode()).toBe("simulator");
  expect((await routes.systemStatus(new Request("http://local/api/v1/admin/status"))).status).toBe(401);
  for (const role of ["rm", "viewer", "supervisor"])
    expect((await routes.systemStatus((await signedIn(role)).req("/api/v1/admin/status"))).status).toBe(403);
  const response = await routes.systemStatus((await signedIn("admin")).req("/api/v1/admin/status"));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    database: { status: "ready" },
    ai: { provider: "Simulator", enabled: true, configured: true },
    messaging: { mode: "simulator" },
    last_data_load: expect.any(String),
    last_error: null,
  });
});
