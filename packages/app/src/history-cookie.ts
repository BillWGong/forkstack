// Remembers whether the user left the dashboard's history open, so the server renders it the same way next time.
export const HISTORY_COOKIE = 'dashboard-history'

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60

export function rememberHistoryOpen(open: boolean): void {
  document.cookie = `${HISTORY_COOKIE}=${open ? 'open' : 'closed'}; path=/dashboard; max-age=${ONE_YEAR_SECONDS}; samesite=lax`
}
