import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);
// Segundo servidor del arnés, servido bajo la subruta /insta (BASE_PATH), para las pruebas de despliegue en subruta.
const SUB_PORT = Number(process.env.E2E_SUB_PORT ?? 3110);
const SUB_SIM_PORT = Number(process.env.E2E_SUB_SIM_PORT ?? 3111);
const SUB_PATH = '/insta';

export default defineConfig({
  testDir: './tests',
  // El servidor y el simulador son únicos y con estado: las pruebas se ejecutan en serie.
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  globalSetup: './global-setup.ts',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node harness/start.mjs',
      url: `http://127.0.0.1:${PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: 'node harness/start.mjs',
      url: `http://127.0.0.1:${SUB_PORT}${SUB_PATH}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        E2E_PORT: String(SUB_PORT),
        E2E_SIM_PORT: String(SUB_SIM_PORT),
        E2E_BASE_PATH: SUB_PATH,
      },
    },
  ],
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      testIgnore: [/auth\.setup\.ts/, /subruta\/.*\.spec\.ts/],
      use: { ...devices['Desktop Chrome'], storageState: '.auth/state.json' },
      dependencies: ['setup'],
    },
    {
      // La misma aplicación servida bajo /insta (la barra final del baseURL permite usar rutas relativas).
      name: 'subruta',
      testMatch: /subruta\/.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${SUB_PORT}${SUB_PATH}/` },
    },
  ],
});
