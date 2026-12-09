import { defineConfig, devices } from "@playwright/test";

/**
 * Public-route E2E smoke tests. These run against the Vite dev server with
 * placeholder Supabase env values (see .env.example), so no real account,
 * data, or production endpoint is ever touched. Authenticated journeys are
 * intentionally out of scope until a dedicated test account exists.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  reporter: "list",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: "http://localhost:8080",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "npm run dev -- --strictPort",
    url: "http://localhost:8080",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
