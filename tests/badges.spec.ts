import { expect, test } from '@playwright/test'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { openWorkspace, readConfig, serveStudio, type Workspace } from '../dist/index.js'

test('a real Git worktree changes the displayed badge without changing the checks API', async ({ page }) => {
  const scratch = await mkdtemp(join(tmpdir(), 'stackmixer-ui-'))
  const root = join(scratch, 'example')
  let app: Workspace | undefined
  let studio: Awaited<ReturnType<typeof serveStudio>> | undefined
  try {
    await promisify(execFile)(process.execPath, [resolve('recipes/badges/start.mjs'), '--prepare', root], {
      windowsHide: true,
      timeout: 25000
    })
    app = await openWorkspace(readConfig(join(root, 'stackmixer.json')), { root })
    studio = await serveStudio(app)
    await page.goto(studio.url)
    const candidate = page.getByTestId('mix-combined')
    await candidate.getByRole('button', { name: 'Load', exact: true }).click()
    const preview = page.frameLocator('iframe[title="Candidate"]')
    await expect(preview.locator('p')).toContainText('Overall failed')
    await expect(preview.locator('output')).toHaveText('Badge · passed')
    await page.getByRole('link', { name: 'Matrix', exact: true }).click()
    await page.getByRole('button', { name: 'Run matrix · 4' }).click()
    await expect(page.getByText('1/4 failed')).toBeVisible()
    await expect(page.getByText('checks=feat-details')).toBeVisible()
    await expect(page.getByText('dashboard=feat-badge')).toBeVisible()
    await page.getByRole('link', { name: 'Mix board', exact: true }).click()
    await candidate.getByRole('button', { name: /Dashboard · feat\/badge/ }).click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /fix\/overall/ })
      .click()
    await expect(candidate.getByRole('button', { name: /Dashboard · fix\/overall/ })).toBeVisible()
    await candidate.getByRole('button', { name: 'Load', exact: true }).click()
    await expect(preview.locator('output')).toHaveText('Badge · failed')
    await expect(preview.locator('p')).toContainText('Compile passed · Tests failed')
    await candidate.getByRole('button', { name: 'Run check' }).click()
    await expect(candidate).toContainText('Passed')
    expect(app.mix('combined').routes.checks).toBe('feat-details')
  } finally {
    await studio?.close()
    await app?.close()
    if (resolve(scratch).startsWith(resolve(tmpdir(), 'stackmixer-ui-'))) {
      await rm(scratch, { force: true, recursive: true, maxRetries: 6, retryDelay: 200 })
    }
  }
})
