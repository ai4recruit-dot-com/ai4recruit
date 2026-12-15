import { useEffect, useState } from 'react';

/**
 * A page of a list the browser already holds - an upload preview, a pipeline
 * column. The page stays in range as rows are removed, and goes back to 1
 * when `resetKey` changes (a new filter or sort).
 *
 * Spread `pager` into <Pagination>; it hides itself for 10 rows or fewer.
 */
export function useLocalPage(list, resetKey = '') {
  const [page, setPage] = useState(1);
  const [pageSize, setSize] = useState(10);
  useEffect(() => { setPage(1); }, [resetKey]);

  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages);
  const start = (current - 1) * pageSize;

  return {
    items: list.slice(start, start + pageSize),
    start,
    pager: {
      page: current,
      pages,
      total,
      pageSize,
      onPage: setPage,
      onPageSize: (n) => { setSize(n); setPage(1); },
    },
  };
}
