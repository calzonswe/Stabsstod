import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// Throwaway credentials for the isolated e2e stack (see docker-compose.e2e.yml).
process.loadEnvFile(join(dirname(fileURLToPath(import.meta.url)), '.env.e2e'));

const COMPOSE =
  'docker compose -p stabsstod-e2e -f docker-compose.e2e.yml --env-file e2e/.env.e2e';

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:3101',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: /resilience\.test\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // Kills the api / db container, which would disturb every other test
      // sharing the stack: runs only after the main project has finished.
      name: 'resilience',
      testMatch: /resilience\.test\.ts/,
      dependencies: ['chromium'],
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    // Always start from a clean, separate project: fresh database every run.
    command: `cd .. && ${COMPOSE} down -v && ${COMPOSE} up -d --wait && tail -f /dev/null`, // stays alive so Playwright keeps the server "running"
    url: 'http://localhost:3101/api/health',
    reuseExistingServer: false,
    timeout: 120000,
  },
});
