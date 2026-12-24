import { expect, test } from '@playwright/test'
import { emptyGameProgress } from '../../src/utils/gamification'

const backup = {
  app: 'tanstack-start-learning-lab', version: 1,
  learning: { version: 1, completed: ['execution-modes'] },
  game: { ...emptyGameProgress(), mastered: ['url-state'] },
}

function file(data: unknown) {
  return { name: 'progress.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) }
}

test('preview protects local progress, merges once and requires confirmation to replace', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Mark complete: Type-safe routing' }).click()
  const count = page.getByRole('progressbar', { name: 'Learning progress' })
  const input = page.getByLabel('Restore progress from a backup file')
  await input.setInputFiles(file({ ...backup, game: null }))
  await expect(page.getByRole('alert')).toContainText('incomplete')
  await input.setInputFiles(file(backup))
  await expect(page.getByRole('region', { name: 'Backup preview' })).toContainText('1 completed')
  await expect(count).toHaveAttribute('value', '1')
  await page.getByRole('button', { name: 'Merge progress' }).click()
  await expect(count).toHaveAttribute('value', '2')
  await page.reload()
  await expect(count).toHaveAttribute('value', '2')
  await input.setInputFiles(file(backup))
  const replace = page.getByRole('button', { name: 'Replace all' })
  page.once('dialog', dialog => dialog.dismiss())
  await replace.click()
  await expect(count).toHaveAttribute('value', '2')
  page.once('dialog', dialog => dialog.accept())
  await replace.click()
  await expect(count).toHaveAttribute('value', '1')
  await page.getByRole('link', { name: 'View XP & achievements' }).click()
  await expect(page.getByTestId('total-xp')).toHaveText('150 XP')
})

test('restore warns if only one store can persist', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'tanstack-learning-game-v1') throw new Error('quota')
      set.call(this, key, value)
    }
  })
  await page.getByLabel('Restore progress from a backup file').setInputFiles(file(backup))
  await page.getByRole('button', { name: 'Merge progress' }).click()
  await expect(page.getByRole('alert')).toContainText('saved for this visit only')
})
