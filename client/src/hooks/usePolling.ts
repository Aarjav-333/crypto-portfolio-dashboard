import { useCallback, useEffect, useRef, useState } from 'react';

/** Fetches immediately, then every `intervalMs`. Returns data, error and a manual `refresh`. */
export function usePolling<T>(fetcher: () => Promise<T>, intervalMs: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const latestRequest = useRef(0);

  const refresh = useCallback(async () => {
    // A slow poll must not overwrite a newer manual refresh: only the latest request updates state.
    const requestId = ++latestRequest.current;
    try {
      const result = await fetcherRef.current();
      if (requestId === latestRequest.current) {
        setData(result);
        setError(null);
      }
    } catch (err) {
      if (requestId === latestRequest.current) setError((err as Error).message);
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void refresh();
    const id = setInterval(() => void refresh(), intervalMs);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, refresh, ...deps]);

  return { data, error, loading, refresh };
}
