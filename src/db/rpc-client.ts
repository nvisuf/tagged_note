export type AsyncMethod<F> = F extends (...args: infer A) => infer R
  ? (...args: A) => Promise<Awaited<R>>
  : F

export type AsyncRepo<T> = {
  [K in keyof T]: AsyncMethod<T[K]>
}

export type MaybeAsyncRepo<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => Awaited<R> | Promise<Awaited<R>>
    : T[K]
}

export async function callRpc<T = any>(target: string, method: string, args: any[] = []): Promise<T> {
  const res = await fetch('/api/rpc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target, method, args }),
  })
  const payload = await res.json().catch(() => null)
  if (!res.ok || !payload?.ok) {
    throw new Error(payload?.error || `RPC ${target}.${method} failed (${res.status})`)
  }
  return payload.result as T
}

export function createRpcRepo<T extends object>(targetName: string): AsyncRepo<T> {
  return new Proxy({} as AsyncRepo<T>, {
    get(_target, prop) {
      if (typeof prop !== 'string' || prop === 'then' || prop === 'toJSON') return undefined
      return (...args: any[]) => callRpc(targetName, prop, args)
    },
  })
}

export function wrapSyncRepoAsAsync<T extends object>(repo: T): AsyncRepo<T> {
  return new Proxy(repo, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function') return value
      return (...args: any[]) => Promise.resolve(value.apply(target, args))
    },
  }) as AsyncRepo<T>
}
