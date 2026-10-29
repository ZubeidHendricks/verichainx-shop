import { defineConfig } from "@playwright/test";

// Records the demo video: a production build against the local demo database, with the AI on.
// Run: npx playwright test -c demo   Output: demo/out/
const PORT = 3300;

export default defineConfig({
  testDir: ".",
  outputDir: "out/raw",
  timeout: 600_000,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 800 },
    video: { mode: "on", size: { width: 1280, height: 800 } },
    colorScheme: "light",
  },
  webServer: {
    command: `npx next build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 300_000,
    reuseExistingServer: true,
    cwd: "..",
    // Seed first: DATABASE_URL=<this db> APP_URL=http://localhost:3300 npx tsx scripts/seed.mts
    env: { NEXT_DIST_DIR: ".next-demo", APP_URL: `http://localhost:${PORT}`, DATABASE_URL: "postgres://postgres@localhost:54329/vcx_test" },
  },
});
