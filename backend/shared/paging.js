// Long lists, a page at a time.
//
// Every recruiter list - assessments, invites, results, interviews, offers -
// answers one page when asked for one, so the browser never receives the
// whole list. A request without ?page= or ?pageSize= gets the full array as
// before, for the callers that need every row (a dropdown, a check for
// repeats).

export const PAGE_SIZES = [10, 25, 50, 100];

/** Whether the caller asked for a page rather than the whole list. */
export const wantsPage = (query = {}) => query.page !== undefined || query.pageSize !== undefined;

/** One page of `list`, from ?page= and ?pageSize= (10, 25, 50 or 100). */
export function pageOf(list, query = {}) {
  const pageSize = PAGE_SIZES.includes(Number(query.pageSize)) ? Number(query.pageSize) : PAGE_SIZES[0];
  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(query.page)) || 1));
  return { items: list.slice((page - 1) * pageSize, page * pageSize), total, page, pageSize, pages };
}

/** A filter from ?q=: true when any of the given fields contains the text, any case. */
export function textFilter(q) {
  const needle = String(q || '').trim().toLowerCase().slice(0, 200);
  if (!needle) return () => true;
  return (...fields) => fields.map(f => f || '').join(' ').toLowerCase().includes(needle);
}
