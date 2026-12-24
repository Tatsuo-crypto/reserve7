import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e', testMatch: 'calendar-height.spec.ts', workers: 1,
  timeout: 60000, use: { baseURL: 'http://localhost:3024', timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }, { name: 'webkit', use: { browserName: 'webkit', isMobile: true, hasTouch: true } }],
  webServer: { command: 'npm run dev -- --hostname 127.0.0.1 --port 3024', url: 'http://localhost:3024/login', timeout: 180000,
    env: { NEXT_DIST_DIR: '.next-calendar-tests', NEXT_TELEMETRY_DISABLED: '1', NEXTAUTH_URL: 'http://localhost:3024', NEXTAUTH_SECRET: 'local-calendar-test-only', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'local-test-only', SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_SERVICE_ROLE_KEY: 'local-test-only' } },
})
