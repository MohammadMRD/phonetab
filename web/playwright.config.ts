import { defineConfig, devices } from '@playwright/test'

// The tests drive the workspace against the stand-in runtime, so they need neither the bundle nor Android.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: 'http://localhost:5198', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } }, grepInvert: /@phone/ },
    { name: 'phone', use: { ...devices['Pixel 7'] }, grep: /@phone/ },
  ],
  webServer: {
    command: 'npx vite --port 5198 --strictPort --bypass-lock',
    url: 'http://localhost:5198',
    env: { PHONETAB_RUNTIME: 'demo' },
    reuseExistingServer: !process.env.CI,
  },
})
