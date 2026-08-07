import { useCallback, useEffect, useRef, useState } from 'react'

interface LatestRequestState<TData, TQuery> {
  data: TData | null
  error: string | null
  loading: boolean
  loadedQuery: TQuery | null
  retry: () => void
}

export class LatestRequestGuard {
  private current = 0

  begin(): number {
    this.current += 1
    return this.current
  }

  invalidate(): void {
    this.current += 1
  }

  isCurrent(requestId: number): boolean {
    return requestId === this.current
  }
}

export function canExportLoadedResult(
  data: unknown,
  loadedQuery: unknown,
  loading: boolean,
  error: string | null
): boolean {
  return data !== null && loadedQuery !== null && !loading && error === null
}

/**
 * Runs a keyed request while preventing superseded responses from replacing current data.
 * Previous data is cleared immediately, so a changed filter can never be labelled as if it
 * produced an older response. The exact successful query is retained for safe exports.
 */
export function useLatestRequest<TData, TQuery>(
  queryKey: string | null,
  query: TQuery | null,
  load: (query: TQuery) => Promise<TData>,
  fallbackError: string
): LatestRequestState<TData, TQuery> {
  const [data, setData] = useState<TData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(query !== null)
  const [loadedQuery, setLoadedQuery] = useState<TQuery | null>(null)
  const [requestKey, setRequestKey] = useState<string | null>(queryKey)
  const [retryToken, setRetryToken] = useState(0)
  const guardRef = useRef<LatestRequestGuard | null>(null)
  if (guardRef.current === null) guardRef.current = new LatestRequestGuard()
  const loadRef = useRef(load)
  const queryRef = useRef(query)
  loadRef.current = load
  queryRef.current = query

  useEffect(() => {
    const guard = guardRef.current as LatestRequestGuard
    const requestId = guard.begin()
    const currentQuery = queryRef.current
    setRequestKey(queryKey)
    setData(null)
    setLoadedQuery(null)
    setError(null)

    if (queryKey === null || currentQuery === null) {
      setLoading(false)
      return
    }

    setLoading(true)
    Promise.resolve()
      .then(() => loadRef.current(currentQuery))
      .then((result) => {
        if (!guard.isCurrent(requestId)) return
        setData(result)
        setLoadedQuery(currentQuery)
      })
      .catch((reason: unknown) => {
        if (!guard.isCurrent(requestId)) return
        setError(reason instanceof Error ? reason.message : fallbackError)
      })
      .finally(() => {
        if (guard.isCurrent(requestId)) setLoading(false)
      })

    return () => {
      guard.invalidate()
    }
  }, [fallbackError, queryKey, retryToken])

  const retry = useCallback(() => {
    setData(null)
    setLoadedQuery(null)
    setError(null)
    setLoading(queryRef.current !== null)
    setRetryToken((value) => value + 1)
  }, [])
  const belongsToCurrentQuery = requestKey === queryKey
  return {
    data: belongsToCurrentQuery ? data : null,
    error: belongsToCurrentQuery ? error : null,
    loading: queryKey !== null && (!belongsToCurrentQuery || loading),
    loadedQuery: belongsToCurrentQuery ? loadedQuery : null,
    retry
  }
}
