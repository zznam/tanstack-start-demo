import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

const watermarks = '/workbench/event-time-watermarks'

test('learners can find a track from home, clear empty results and open an experiment', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Open the systems workbench' }).click()
  const main = page.getByRole('main')
  const search = main.getByRole('searchbox', { name: 'Search experiments' })
  const track = main.getByRole('combobox', { name: 'Track' })
  const entries = main.getByRole('listitem')
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Systems workbench')
  const initialCount = await entries.count()
  expect(initialCount).toBeGreaterThan(50)
  await track.selectOption('Stream processing')
  await expect(main.getByRole('heading', { name: 'Data systems' })).toHaveCount(0)
  await expect(main.getByRole('heading', { name: 'Stream processing' })).toBeVisible()
  await search.fill('watermarks')
  await expect(main.getByRole('status')).toHaveText('1 experiment found')
  await page.reload()
  await expect(track).toHaveValue('Stream processing')
  await expect(search).toHaveValue('watermarks')
  await search.fill('no matching experiment')
  await expect(main.getByRole('status')).toHaveText('0 experiments found')
  await main.getByRole('link', { name: 'Clear filters' }).click()
  await expect(search).toHaveValue('')
  await expect(track).toHaveValue('')
  await expect(entries).toHaveCount(initialCount)
  await main.getByRole('link', { name: 'Event-time watermarks' }).click()
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Event-time watermarks')
  await main.getByRole('link', { name: 'Stream processing experiments' }).click()
  await expect(track).toHaveValue('Stream processing')
})

test('pinned results, changed inputs and defaults survive reload and browser history', async ({ page }) => {
  await page.goto(watermarks)
  const control = page.getByRole('spinbutton', { name: /Out-of-order allowance/ })
  const outcomes = page.getByRole('region', { name: 'Run outcome' })
  // Filter against the candidate metric card, independent of its position in the list.
  const metric = outcomes.locator('dl > div').filter({ has: page.getByText('Accepted', { exact: true }) })
  await expect(metric.locator('dd')).toHaveText(['6'])
  await page.getByRole('button', { name: 'Pin as baseline' }).click()
  await expect(metric.locator('dd')).toHaveText(['6', 'Baseline: 6'])
  await control.fill('12')
  await page.getByRole('button', { name: 'Run experiment' }).click()
  await expect(metric.locator('dd')).toHaveText(['8', 'Baseline: 6'])
  await page.reload()
  await expect(control).toHaveValue('12')
  await expect(metric.locator('dd')).toHaveText(['8', 'Baseline: 6'])
  await page.getByText('Decision trace (8)', { exact: true }).click()
  await expect(page.locator('details ol li')).toHaveCount(8)
  await expect(page.locator('details ol li').last()).toContainText('Timestamp 16s')
  await page.goBack()
  await expect(control).toHaveValue('3')
  await expect(metric.locator('dd')).toHaveText(['6', 'Baseline: 6'])
  await page.goForward()
  await expect(control).toHaveValue('12')
  await page.getByRole('button', { name: 'Run defaults' }).click()
  await expect(control).toHaveValue('3')
  await expect(metric.locator('dd')).toHaveText(['6', 'Baseline: 6'])
  await page.getByRole('button', { name: 'Remove baseline' }).click()
  await expect(metric.locator('dd')).toHaveText(['6'])
})

test('invalid run settings recover to defaults and unknown experiment URLs return HTTP 404', async ({ page }) => {
  const search = new URLSearchParams({ inputs: JSON.stringify({ lateness: 100, unknown: -1 }), baseline: 'bad-record' })
  const response = await page.goto(watermarks + '?' + search)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('spinbutton', { name: /Out-of-order allowance/ })).toHaveValue('3')
  await expect(page.getByRole('button', { name: 'Pin as baseline' })).toBeVisible()
  const missing = await page.goto('/workbench/unknown-experiment-fixture')
  expect(missing?.status()).toBe(404)
  await expect(page.getByRole('heading', { name: /not found/i })).toBeVisible()
})

test('catalog and expanded comparison remain accessible on a narrow dark screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 750 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  for (const path of ['/workbench', watermarks]) {
    await page.goto(path)
    await expect(page.locator('html')).toHaveClass(/dark/)
    if (path === watermarks) {
      await page.getByRole('button', { name: 'Pin as baseline' }).click()
      await expect(page.getByRole('button', { name: 'Remove baseline' })).toBeVisible()
      await page.getByText('Decision trace (8)', { exact: true }).click()
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
    expect(violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) })), path).toEqual([])
  }
})

test('every catalog link serves its own experiment and default run in the initial HTML', async ({ page, request }) => {
  await page.goto('/workbench')
  const links = await page.locator('main li a').evaluateAll(items => items.map(item => ({
    path: item.getAttribute('href')!, title: item.textContent!.trim(),
  })))
  expect(new Set(links.map(link => link.path)).size).toBe(links.length)
  expect(links.length).toBeGreaterThan(50)
  for (let offset = 0; offset < links.length; offset += 6) {
    await Promise.all(links.slice(offset, offset + 6).map(async ({ path, title }) => {
      const response = await request.get(path)
      expect(response.status(), path).toBe(200)
      const html = await response.text()
      expect(html, path).toContain('<h1 class="demo-title">' + title.replaceAll('&', '&amp;') + '</h1>')
      expect(html, path).toContain('Run outcome')
      expect(html, path).toContain('Decision trace')
    }))
  }
})
