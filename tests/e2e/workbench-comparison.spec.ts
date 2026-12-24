import { expect, test } from '@playwright/test'

test('compare trace events and swap runs without losing the sweep or browser history', async ({ page }) => {
  await page.goto('/workbench/event-time-watermarks?sweep=lateness')
  const outcome = page.getByRole('region', { name: 'Run outcome' })
  const accepted = outcome.locator('dl > div').filter({ hasText: 'Accepted' })
  await outcome.getByRole('button', { name: 'Pin as baseline' }).click()
  await expect(outcome).toContainText('Both runs have identical traces')
  await page.getByRole('spinbutton').fill('12')
  await page.getByRole('button', { name: 'Run experiment' }).click()
  await expect(accepted).toContainText('+2')
  await expect(outcome).toContainText('First trace difference at step 1')
  await outcome.getByRole('button', { name: 'Swap runs' }).click()
  await expect(accepted).toContainText('-2')
  await expect(accepted.locator('dd')).toHaveText(['6', 'Baseline: 8'])
  // Unsubmitted edits must not override the shared run on a reload.
  await page.getByRole('spinbutton').fill('8')
  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Input to vary' })).toHaveValue('lateness')
  await expect(page.getByRole('spinbutton')).toHaveValue('3')
  await page.goBack()
  await expect(accepted.locator('dd')).toHaveText(['8', 'Baseline: 6'])
})
