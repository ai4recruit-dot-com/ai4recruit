import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * One page of a long list that the server hands over a page at a time.
 *
 * `fetchPage({ page, pageSize, q })` must resolve to
 * `{ items, total, page, pageSize, pages }`. The page, the page size and the
 * search live here; the search is sent a moment after typing stops, and any
 * change to it or to the page size goes back to page 1.
 */
export function usePagedList(fetchPage, { pageSize: initialSize = 10, deps = [] } = {}) {
  const [page, setPage] = useState(1);
  const [pageSize, setSize] = useState(initialSize);
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [data, setData] = useState({ items: [], total: 0, page: 1, pageSize: initialSize, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(query.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchRef.current({ page, pageSize, q })
      .then((next) => {
        if (!alive) return;
        setData(next);
        setError('');
        // The server keeps the page in range, e.g. after the list shrank.
        if (next.page && next.page !== page) setPage(next.page);
      })
      .catch((err) => {
        if (alive) setError(err.response?.data?.error || 'Could not load this list. Try again.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, q, tick, ...deps]);

  const setPageSize = useCallback((n) => {
    setSize(n);
    setPage(1);
  }, []);
  const reload = useCallback(() => setTick(t => t + 1), []);

  return { ...data, loading, error, query, setQuery, searching: !!q, setPage, setPageSize, reload };
}
