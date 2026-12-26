/**
 * Recreate the animated README with live board and matrix screenshots.
 * Requires ffmpeg with GIF support. No mocked network or hardcoded DOM results.
 */
import { chromium } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { openWorkspace, readConfig, serveStudio } from '../dist/index.js'

const root = fileURLToPath(new URL('../examples/orbit/', import.meta.url))
const out = fileURLToPath(new URL('../docs/images/', import.meta.url))
const dir = fileURLToPath(new URL('../.tmp/record/', import.meta.url))
await mkdir(out, { recursive: true })
await mkdir(dir, { recursive: true })
const app = await openWorkspace(readConfig(join(root, 'stackmixer.json')), { root, demo: true })
let studio, browser
try {
  await app.sweep('baseline', 'checkout', [
    { service: 'catalog', variants: ['main', 'money'] },
    { service: 'checkout', variants: ['main', 'coupon'] }
  ])
  studio = await serveStudio(app)
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  const page = await browser.newPage({
    viewport: { width: 1327, height: 1110 },
    locale: 'en-US',
    colorScheme: 'light',
    reducedMotion: 'reduce'
  })
  await page.goto(studio.url)
  await page.getByText('Try fix/units').waitFor()
  await page.evaluate(async () => document.fonts.ready)
  const record = async (n, locator, padding = 16) => {
    const pos = await page.locator(locator).boundingBox()
    if (!pos) throw new Error('No live element to capture')
    await page.screenshot({
      path: join(dir, 'frame' + n + '.png'),
      animations: 'disabled',
      clip: { x: Math.round(pos.x) - 16, y: Math.round(pos.y) - padding, width: 1072, height: 626 }
    })
  }
  const price = page.frameLocator('iframe[title="Both branches"]').locator('output')
  await price.getByText('$1.03').waitFor()
  await page.frameLocator('iframe[title="Baseline"]').getByText('$103.20').waitFor()
  await record(1, '.mix-grid')
  await page.getByRole('link', { name: 'Matrix', exact: true }).click()
  await page.getByText('Minimal failing changes').waitFor()
  await page.addStyleTag({
    content:
      '.matrix-grid td button{height:130px}.matrix-grid td button small{font-size:15px}.matrix-grid td button span{font-size:16px}'
  })
  await record(2, '.section-title')
  await page.getByRole('link', { name: 'Mix board', exact: true }).click()
  await price.getByText('$1.03').waitFor()
  const fix = page.getByRole('button', { name: 'Try fix/units' })
  await page.keyboard.press('Tab')
  await fix.focus()
  await record(3, '.mix-grid')
  await fix.click()
  await price.getByText('$103.20').waitFor()
  await page.getByText('Every mix passed').waitFor()
  await record(4, '.mix-grid')
} finally {
  await browser?.close()
  await studio?.close()
  await app.close()
}

execFileSync(
  'ffmpeg',
  [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-framerate',
    '1/3',
    '-i',
    join(dir, 'frame%d.png'),
    '-filter_complex',
    'split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none',
    '-loop',
    '0',
    '-final_delay',
    '340',
    join(out, 'checkout.gif')
  ],
  { windowsHide: true }
)
