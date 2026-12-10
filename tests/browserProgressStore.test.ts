import test from 'node:test'
import assert from 'node:assert/strict'
import { createBrowserProgressStore } from '../src/utils/browserProgressStore.ts'

type Listener = (event: Event) => void

function installBrowser() {
  const data = new Map<string, string>()
  const state = { failReads: false, failWrites: false }
  const localStorage = {
    getItem(key: string) {
      if (state.failReads) throw new Error('read blocked')
      return data.get(key) ?? null
    },
    setItem(key: string, value: string) {
      if (state.failWrites) throw new Error('quota exceeded')
      data.set(key, value)
    },
  }
  const listeners = new Map<string, Set<Listener>>()
  const window = {
    localStorage,
    addEventListener(type: string, listener: Listener) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(listener)
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.get(type)?.delete(listener)
    },
    dispatchEvent(event: Event) {
      for (const listener of listeners.get(event.type) ?? []) listener(event)
      return true
    },
  }
  Object.assign(globalThis, { localStorage, window })
  const storageEvent = (init: { key: string | null; storageArea: unknown }) =>
    Object.assign(new Event('storage'), init) as unknown as StorageEvent
  return { data, state, window, listeners, storageEvent }
}

test('reads stored progress and returns a stable snapshot between reads', () => {
  const browser = installBrowser()
  browser.data.set('progress', 'a')
  const store = createBrowserProgressStore('progress', 'progress-change')
  const first = store.getSnapshot()
  assert.deepEqual(first, { raw: 'a', temporary: false })
  assert.equal(store.getSnapshot(), first, 'unchanged storage must keep the same object for useSyncExternalStore')
  assert.deepEqual(store.getServerSnapshot(), { raw: '', temporary: false })
})

test('a failed read keeps the last known value and recovers on the next read', () => {
  const browser = installBrowser()
  browser.data.set('progress', 'saved')
  const store = createBrowserProgressStore('progress', 'progress-change')
  store.getSnapshot()
  browser.state.failReads = true
  assert.deepEqual(store.getSnapshot(), { raw: 'saved', temporary: true })
  browser.state.failReads = false
  assert.deepEqual(store.getSnapshot(), { raw: 'saved', temporary: false })
})

test('a failed write keeps unsaved work until a later save succeeds', () => {
  const browser = installBrowser()
  browser.data.set('progress', 'old')
  const store = createBrowserProgressStore('progress', 'progress-change')
  let changes = 0
  const unsubscribe = store.subscribe(() => changes++)

  browser.state.failWrites = true
  store.save((raw) => `${raw}+new`)
  assert.deepEqual(store.getSnapshot(), { raw: 'old+new', temporary: true })
  assert.equal(changes, 1)

  // Another tab writing an older value must not discard this tab's unsaved edit.
  browser.data.set('progress', 'other-tab')
  browser.window.dispatchEvent(browser.storageEvent({ key: 'progress', storageArea: browser.window.localStorage }))
  assert.equal(changes, 1)
  assert.deepEqual(store.getSnapshot(), { raw: 'old+new', temporary: true })

  browser.state.failWrites = false
  store.save((raw) => `${raw}!`)
  assert.equal(browser.data.get('progress'), 'old+new!')
  assert.deepEqual(store.getSnapshot(), { raw: 'old+new!', temporary: false })
  unsubscribe()
})

test('subscribe ignores unrelated keys and storage areas, and unsubscribes cleanly', () => {
  const browser = installBrowser()
  const store = createBrowserProgressStore('progress', 'progress-change')
  let changes = 0
  const unsubscribe = store.subscribe(() => changes++)
  const area = browser.window.localStorage

  browser.window.dispatchEvent(browser.storageEvent({ key: 'other', storageArea: area }))
  browser.window.dispatchEvent(browser.storageEvent({ key: 'progress', storageArea: {} }))
  assert.equal(changes, 0)

  browser.window.dispatchEvent(browser.storageEvent({ key: 'progress', storageArea: area }))
  browser.window.dispatchEvent(browser.storageEvent({ key: null, storageArea: area }))
  browser.window.dispatchEvent(new Event('progress-change'))
  assert.equal(changes, 3)

  unsubscribe()
  browser.window.dispatchEvent(new Event('progress-change'))
  assert.equal(changes, 3)
  assert.equal(browser.listeners.get('storage')?.size, 0)
})
