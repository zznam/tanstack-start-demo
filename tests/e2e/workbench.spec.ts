import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { tracks } from '../../src/utils/workbench/search'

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
  expect(initialCount).toBeGreaterThanOrEqual(158)
  const paths = await entries.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href')))
  expect(new Set(paths).size).toBe(initialCount)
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

test('catalog, expanded comparison and parameter sweep remain accessible on a narrow dark screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 750 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  for (const path of ['/workbench', watermarks]) {
    await page.goto(path)
    await expect(page.locator('html')).toHaveClass(/dark/)
    if (path === watermarks) {
      await page.getByRole('button', { name: 'Pin as baseline' }).click()
      await expect(page.getByRole('button', { name: 'Remove baseline' })).toBeVisible()
      await page.getByText('Decision trace (8)', { exact: true }).click()
      const sweep = page.getByRole('region', { name: 'Parameter sweep' })
      await sweep.getByRole('combobox', { name: 'Input to vary' }).selectOption('lateness')
      await sweep.getByRole('combobox', { name: 'Metric to compare' }).selectOption('Late drops')
      const table = sweep.getByRole('table', { name: 'Late drops by Out-of-order allowance' })
      await expect(table).toBeVisible()
      await expect(table.getByText('Current run', { exact: true })).toBeVisible()
      await expect.poll(() => table.evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true)
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
    expect(violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) })), path).toEqual([])
  }
})

test('a learner compares direct-mapped and four-way caches for the same access pattern', async ({ page }) => {
  await page.goto('/workbench')
  const main = page.getByRole('main')
  await main.getByRole('combobox', { name: 'Track' }).selectOption('Memory management')
  await main.getByRole('region', { name: 'Memory management' }).getByRole('link', { name: 'Set-associative cache conflicts' }).click()
  const stride = main.getByRole('spinbutton', { name: /Stride in cache lines/ })
  const ways = main.getByRole('spinbutton', { name: /Ways per set/ })
  const hits = main.locator('dl > div').filter({ has: page.getByText('Hits', { exact: true }) }).locator('dd')
  await stride.fill('12')
  await main.getByRole('button', { name: 'Run experiment' }).click()
  await expect(hits).toHaveText(['0'])
  await main.getByRole('button', { name: 'Pin as baseline' }).click()
  await expect(hits).toHaveText(['0', 'Baseline: 0'])
  await ways.fill('4')
  await main.getByRole('button', { name: 'Run experiment' }).click()
  await expect(hits).toHaveText(['8', 'Baseline: 0'])
  await expect(stride).toHaveValue('12')
  await main.getByText('Decision trace (12)', { exact: true }).click()
  await expect(main.locator('details ol li').nth(4)).toContainText('Cache hit')
})

test('inspect a density sweep while preserving its metric, pinned image choice and shareable run URL', async ({ page }) => {
  await page.goto('/workbench/responsive-image-selection')
  const outcome = page.getByRole('region', { name: 'Run outcome' })
  const choice = outcome.locator('dl > div').filter({ has: page.getByText('Chosen source width', { exact: true }) }).locator('dd')
  await expect(choice).toHaveText(['1280'])
  await outcome.getByRole('button', { name: 'Pin as baseline' }).click()
  await expect(choice).toHaveText(['1280', 'Baseline: 1280'])

  const sweep = page.getByRole('region', { name: 'Parameter sweep' })
  const input = sweep.getByRole('combobox', { name: 'Input to vary' })
  const metric = sweep.getByRole('combobox', { name: 'Metric to compare' })
  const density = page.getByRole('spinbutton', { name: /Device pixels per CSS pixel/ })
  await input.selectOption('density')
  await metric.selectOption('Chosen source width')
  const table = sweep.getByRole('table', { name: 'Chosen source width by Device pixels per CSS pixel' })
  const row = (n: number) => table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: String(n), exact: true }) })
  await expect(row(1).getByRole('cell').first()).toHaveText('640')
  await expect(row(2).getByRole('cell')).toHaveText(['1280', 'Current run'])
  await expect(row(3).getByRole('cell').first()).toHaveText('1600')
  await row(3).getByRole('link', { name: 'Inspect run with Device pixels per CSS pixel set to 3' }).click()
  await expect(density).toHaveValue('3')
  await expect(row(3).getByRole('cell')).toHaveText(['1600', 'Current run'])
  await expect(choice).toHaveText(['1600', 'Baseline: 1280'])
  await expect(page).toHaveURL(url => url.searchParams.get('sweep') === 'density' && url.searchParams.get('measure') === 'Chosen source width')
  await page.reload()
  await expect(input).toHaveValue('density')
  await expect(metric).toHaveValue('Chosen source width')
  await expect(density).toHaveValue('3')
  await expect(page.getByRole('spinbutton', { name: /Viewport width/ })).toHaveValue('640')
  await expect(row(3).getByRole('cell')).toHaveText(['1600', 'Current run'])
  await expect(choice).toHaveText(['1600', 'Baseline: 1280'])

  await input.selectOption('')
  await expect(sweep.getByRole('table')).toHaveCount(0)
  await expect(metric).toHaveCount(0)
  await expect(page).toHaveURL(url => !url.searchParams.has('sweep') && !url.searchParams.has('measure'))
  await expect(choice).toHaveText(['1600', 'Baseline: 1280'])
})

for (const track of tracks) {
  test(`every ${track} link serves its experiment and a populated default run in the initial HTML`, async ({ page, request }) => {
    await page.goto('/workbench?' + new URLSearchParams({ track }))
    const region = page.getByRole('region', { name: track, exact: true })
    const links = await region.getByRole('link').evaluateAll(items => items.map(item => ({
      path: item.getAttribute('href')!, title: item.textContent!.trim(),
    })))
    expect(links.length).toBeGreaterThan(0)
    expect(new Set(links.map(link => link.path)).size).toBe(links.length)
    for (let offset = 0; offset < links.length; offset += 6) {
      const documents = await Promise.all(links.slice(offset, offset + 6).map(async ({ path, title }) => {
        const response = await request.get(path)
        expect(response.status(), path).toBe(200)
        return { path, title, html: await response.text() }
      }))
      const runs = await page.evaluate(docs => docs.map(({ path, title, html }) => {
        const main = new DOMParser().parseFromString(html, 'text/html').querySelector('main')
        const metrics = Array.from(main?.querySelectorAll('dl > div') ?? []).map(card => ({
          label: card.querySelector('dt')?.textContent?.trim(),
          value: card.querySelector('dd')?.textContent?.trim(),
        }))
        const steps = Array.from(main?.querySelectorAll('details ol li') ?? []).map(item => ({
          action: item.querySelector('strong')?.textContent?.trim(),
          detail: item.querySelector('p')?.textContent?.trim(),
        }))
        return {
          path, title, heading: main?.querySelector('h1')?.textContent, trackLink: main?.querySelector('header a')?.textContent?.trim(),
          outcome: main?.querySelector('#outcome-heading')?.textContent, metrics, steps,
          summary: main?.querySelector('details summary')?.textContent,
        }
      }), documents)
      for (const run of runs) {
        expect(run.heading, run.path).toBe(run.title)
        expect(run.trackLink, run.path).toBe(track + ' experiments')
        expect(run.outcome, run.path).toBe('Run outcome')
        expect(run.metrics.length, run.path).toBeGreaterThan(0)
        expect(run.metrics.every(metric => metric.label && metric.value), run.path).toBe(true)
        expect(run.steps.length, run.path).toBeGreaterThan(0)
        expect(run.steps.every(step => step.action && step.detail), run.path).toBe(true)
        expect(run.summary, run.path).toBe(`Decision trace (${run.steps.length})`)
      }
    }
  })
}
