import { chromium } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { openWorkspace, readConfig } from '../dist/index.js'
import { serveStudio } from '../dist/server/studio.js'

const root = fileURLToPath(new URL('../examples/orbit/', import.meta.url))
const app = await openWorkspace(readConfig(root + 'stackmixer.json'), { root, demo: true })
const output = process.env.SCREEN_DIR ?? '.tmp/screens'
await mkdir(output, { recursive: true })
let studio
let browser
const issues = []
try {
  await app.sweep('baseline', 'checkout', [
    { service: 'catalog', variants: ['main', 'money'] },
    { service: 'checkout', variants: ['main', 'coupon'] }
  ])
  studio = await serveStudio(app)
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    colorScheme: 'light',
    locale: 'en-US'
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      issues.push(msg.text())
      console.warn(msg.text())
    }
  })
  page.on('pageerror', (err) => {
    issues.push(err.message)
    console.warn(err.message)
  })
  page.setDefaultTimeout(9000)
  await page.goto(studio.url)
  const shot = async (name) => {
    await page.evaluate(async () => document.fonts.ready)
    await page.screenshot({ path: output + '/' + name + '.png', animations: 'disabled' })
  }
  await page.getByText('Try fix/units').waitFor()
  await page.frameLocator('iframe[title="Baseline"]').getByText('$103.20').waitFor()
  await page.frameLocator('iframe[title="Both branches"]').getByText('$1.03').waitFor()
  await shot('board')
  await page.getByRole('link', { name: 'Matrix', exact: true }).click()
  await page.getByText('Minimal failing changes').waitFor()
  await shot('matrix')
  await page.getByRole('button', { name: 'Dark mode' }).click()
  await page.getByRole('link', { name: 'Mix board', exact: true }).click()
  await page.frameLocator('iframe[title="Both branches"]').getByText('$1.03').waitFor()
  await shot('dark')
  await page.getByRole('button', { name: 'Light mode' }).click()
  await page.getByRole('button', { name: '中文' }).click()
  await page.getByText('试用 fix/units').waitFor()
  await page.frameLocator('iframe[title="Baseline"]').getByText('合计').waitFor()
  await page.frameLocator('iframe[title="Both branches"]').getByText('$1.03').waitFor()
  await shot('board-zh')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('mobile')
  if (issues.length) throw new Error('Console errors in studio')
} finally {
  await browser?.close()
  await studio?.close()
  await app.close()
}
