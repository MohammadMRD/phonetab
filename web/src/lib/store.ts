import { useSyncExternalStore } from 'react'

export interface Store<T> {
  get(): T
  set(next: T | ((now: T) => T)): void
  patch(part: Partial<T>): void
  subscribe(heard: () => void): () => void
}

export function createStore<T>(first: T): Store<T> {
  let value = first
  const heard = new Set<() => void>()
  const set: Store<T>['set'] = next => {
    const v = typeof next === 'function' ? (next as (now: T) => T)(value) : next
    if (Object.is(v, value)) return
    value = v
    for (const h of heard) h()
  }
  return {
    get: () => value,
    set,
    patch: part => set({ ...value, ...part }),
    subscribe: h => (heard.add(h), () => heard.delete(h)),
  }
}

export function useStore<T>(store: Store<T>): T
export function useStore<T, S>(store: Store<T>, pick: (value: T) => S): S
export function useStore<T, S>(store: Store<T>, pick?: (value: T) => S) {
  return useSyncExternalStore(store.subscribe, () => (pick ? pick(store.get()) : store.get()))
}

/** A store that is kept in localStorage. What was saved by an older version is filled up with today's defaults. */
export function createSavedStore<T extends object>(key: string, defaults: T): Store<T> {
  let saved: Partial<T> = {}
  try {
    saved = JSON.parse(localStorage.getItem(key) ?? '{}')
  } catch {
    // unreadable or blocked storage: start from the defaults
  }
  const store = createStore<T>({ ...defaults, ...saved })
  store.subscribe(() => {
    try {
      localStorage.setItem(key, JSON.stringify(store.get()))
    } catch {
      // a private window may refuse; the setting then lasts until the tab closes
    }
  })
  return store
}
