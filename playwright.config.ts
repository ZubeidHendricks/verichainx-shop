import { defineConfig, devices } from "@playwright/test";

// One real devnet purchase through the UI. The server runs a production build against the vcx_test
// database on its own port, so it can sit beside `next dev`.
const PORT = Number(process.env.E2E_PORT) || 3100;
const DATABASE_URL = "postgres://postgres@localhost:54329/vcx_test";

export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npx next build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: { NEXT_DIST_DIR: ".next-e2e", DATABASE_URL, APP_URL: `http://localhost:${PORT}` },
  },
});
