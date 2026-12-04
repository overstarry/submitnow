export function localeSwitchHref(pathname: string, search: string): string {
  // Revisiting the unsubscribe page with a token repeats the unsubscribe action.
  return pathname === '/unsubscribe' ? pathname : pathname + search;
}
