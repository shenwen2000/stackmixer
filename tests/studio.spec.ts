import { test as base, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { openWorkspace, readConfig, serveStudio, type Workspace } from '../dist/index.js'

type Fixture = { workspace: { app: Workspace; url: string } }

const test = base.extend<Fixture>({
  workspace: async ({}, use) => {
    const root = resolve('examples/orbit')
    const app = await openWorkspace(readConfig(resolve(root, 'stackmixer.json')), { root, demo: true })
    const studio = await serveStudio(app)
    try {
      await app.sweep('baseline', 'checkout', [
        { service: 'catalog', variants: ['main', 'money'] },
        { service: 'checkout', variants: ['main', 'coupon'] }
      ])
      await use({ app, url: studio.url })
    } finally {
      await studio.close()
      await app.close()
    }
  }
})

test.beforeEach(async ({ page, workspace }) => {
  await page.goto(workspace.url)
  await expect(page.getByRole('button', { name: 'Try fix/units' })).toBeVisible()
})

test('side by side checkout failure, fix and live route rollback', async ({ page, workspace }) => {
  const main = page.frameLocator('iframe[title="Baseline"]')
  const candidate = page.frameLocator('iframe[title="Both branches"]')
  await expect(main.locator('output')).toHaveText('$103.20')
  await expect(candidate.locator('output')).toHaveText('$1.03')
  await page.getByRole('button', { name: 'Try fix/units' }).click()
  await expect(page.getByText('Every mix passed')).toBeVisible()
  await expect(candidate.locator('output')).toHaveText('$103.20')
  expect(workspace.app.mix('combined').routes.checkout).toBe('compat')
  await page.getByRole('button', { name: 'History Both branches' }).click()
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(candidate.locator('output')).toHaveText('$1.03')
  await expect(page.getByRole('button', { name: 'Try fix/units' })).toBeVisible()
  expect(workspace.app.mix('combined').revision).toBe(3)
})

test('matrix runs all six cells, opens the failure and creates a reproducing mix', async ({
  page,
  workspace
}) => {
  await page.getByRole('link', { name: 'Matrix', exact: true }).click()
  await page.getByRole('button', { name: 'fix/units', exact: true }).click()
  await page.getByRole('button', { name: 'Run matrix · 6' }).click()
  await expect(page.getByText('1/6 failed')).toBeVisible()
  await page.getByRole('button', { name: /^Fail / }).click()
  await expect(page.getByRole('dialog')).toContainText('$.totalCents 10320')
  await expect(page.getByRole('dialog')).toContainText('"totalCents": 103')
  await page.getByRole('button', { name: 'Create mix from run' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Regression')
  await page.getByRole('button', { name: 'Create mix', exact: true }).click()
  await expect(page.getByTestId('mix-regression')).toBeVisible()
  expect(workspace.app.mix('regression').routes.checkout).toBe('coupon')
  await expect(page.frameLocator('iframe[title="Regression"]').locator('output')).toHaveText('$1.03')
})

test('branch selection changes only one mix and can inject and clear a real HTTP failure', async ({
  page,
  workspace
}) => {
  const board = page.getByTestId('mix-combined')
  await board.getByRole('button', { name: /Catalog · feat\/money/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: /main/ }).click()
  await expect(page.getByText('Every mix passed')).toBeVisible()
  await board.getByRole('button', { name: /Checkout · feat\/coupon/ }).click()
  await page.getByRole('button', { name: 'Fault injection' }).click()
  await page.getByLabel('Force status').fill('503')
  await page.getByRole('button', { name: 'Apply fault' }).click()
  await expect(page.frameLocator('iframe[title="Both branches"]').getByRole('alert')).toHaveText(
    'Injected response'
  )
  await expect(page.frameLocator('iframe[title="Baseline"]').locator('output')).toHaveText('$103.20')
  expect(workspace.app.mix('combined').faults?.checkout.status).toBe(503)
  await board.getByRole('button', { name: /Checkout · feat\/coupon/ }).click()
  await page.getByRole('button', { name: 'Clear fault' }).click()
  await expect(page.frameLocator('iframe[title="Both branches"]').locator('output')).toHaveText('$103.20')
})

test('duplicate, reject stale edits, rename and delete a local mix', async ({ page, workspace }) => {
  await page.getByRole('button', { name: 'Duplicate Baseline' }).click()
  await page.getByLabel('Name', { exact: true }).fill('QA trial')
  await page.getByRole('button', { name: 'Create mix' }).click()
  const card = page.getByTestId('mix-qa-trial')
  await expect(card).toBeVisible()
  await page.getByRole('button', { name: 'Settings QA trial' }).click()
  workspace.app.update({ id: 'qa-trial', name: 'Changed', routes: workspace.app.mix('baseline').routes }, 1)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('dialog')).toContainText('changed in another tab')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Settings Changed' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Tests')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await page.getByRole('button', { name: 'Settings Tests' }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('button', { name: 'Confirm deletion' }).click()
  await expect(card).toHaveCount(0)
})

test('scenario editor adds, runs and deletes a custom scenario', async ({ page }) => {
  await page.getByRole('link', { name: 'Scenarios' }).click()
  await page.getByRole('button', { name: 'New scenario' }).click()
  await page.getByLabel('Name', { exact: true }).fill('New smoke')
  await page.getByLabel('GET', { exact: true }).fill('/api/catalog/orbit-01')
  await page.getByRole('button', { name: 'Save scenario' }).click()
  const row = page.locator('.recipe').filter({ hasText: 'New smoke' })
  await row.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Passed')
  await page.getByText('1. New smoke').click()
  await page.getByText('View gateway request').click()
  await expect(page.getByRole('dialog')).toContainText('/api/catalog/orbit-01')
  await page.keyboard.press('Escape')
  await row.getByRole('button', { name: 'Delete' }).click()
  await row.locator('.notice').getByRole('button', { name: 'Delete' }).click()
  await expect(row).toHaveCount(0)
})

test('pause live traffic, search a new request, inspect its route and export JSON', async ({
  page,
  workspace
}) => {
  await page.getByRole('link', { name: 'Traffic', exact: true }).click()
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.getByPlaceholder('Search requests…').fill('unique-sku')
  await fetch(workspace.app.mix('combined').url + '/api/catalog/unique-sku?omitted=123')
  await expect(page.getByText('No matching requests')).toBeVisible()
  await page.getByRole('button', { name: 'Resume' }).click()
  await page.getByText('/api/catalog/unique-sku').first().click()
  await expect(page.getByRole('dialog')).toContainText('money')
  await expect(page.getByRole('dialog')).not.toContainText('omitted')
  await page.keyboard.press('Escape')
  await page.getByPlaceholder('Search requests…').fill('catalog@money')
  await expect(page.getByText('/api/catalog/unique-sku')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export filtered data' }).click()
  expect((await download).suggestedFilename()).toBe('traffic.json')
})

test('compare shows two independent live forms on separately addressable origins', async ({ page }) => {
  await page.getByRole('link', { name: 'Compare', exact: true }).click()
  const left = page.frameLocator('iframe[title="Baseline"]')
  const right = page.frameLocator('iframe[title="Both branches"]')
  await right.getByLabel('Coupon').fill('BAD')
  await right.getByRole('button', { name: 'Apply' }).click()
  await expect(right.getByRole('alert')).toHaveText('Unknown coupon')
  await expect(left.locator('output')).toHaveText('$103.20')
  await page.getByRole('button', { name: 'Reload both' }).click()
  await expect(right.locator('output')).toHaveText('$1.03')
})

test('service controls stop a variant, show its logs and bring it back', async ({ page }) => {
  await page.getByRole('link', { name: /^Services/ }).click()
  const line = page.locator('.service-line').filter({ hasText: 'feat/money' })
  await line.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(line).toContainText('Stopped')
  await line.getByRole('button', { name: 'Start', exact: true }).click()
  await expect(line).toContainText('Ready')
  await line.getByRole('button', { name: 'Details' }).click()
  await expect(page.getByRole('dialog')).toContainText('Recent logs')
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: 'Logs', exact: true }).click()
  await page.getByPlaceholder('Filter output…').fill('catalog@money')
  await expect(page.locator('.terminal')).toContainText('stopped')
})

test('command palette, persistent theme, language and compact navigation', async ({ page }) => {
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog').getByRole('searchbox').fill('worktrees')
  await page.keyboard.press('Enter')
  await expect(page.getByText('The demo uses labeled variants')).toBeVisible()
  await page.getByRole('button', { name: '中文' }).click()
  await page.getByRole('button', { name: '深色模式' }).click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('link', { name: '组合面板' }).click()
  await expect(page.getByRole('button', { name: '试用 fix/units' })).toBeVisible()
})

test('every page fits narrow and tablet viewports with internal table scrolling', async ({ page }) => {
  const pages = [
    'board',
    'compare',
    'services',
    'trees',
    'matrix',
    'scenarios',
    'runs',
    'traffic',
    'logs',
    'guide'
  ]
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 844 })
    for (const view of pages) {
      await page.evaluate((hash) => {
        location.hash = hash
      }, view)
      await page.waitForFunction(
        (hash) => document.querySelector('aside a[aria-current]')?.getAttribute('href') === '#' + hash,
        view
      )
      const size = await page.evaluate(() => document.documentElement.scrollWidth)
      expect.soft(size, view + ' at ' + width).toBeLessThanOrEqual(width + 1)
    }
  }
})
