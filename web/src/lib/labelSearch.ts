/** The Search screen's address for one label: `#name`, or `label:"…"` for a name the query can't take bare. */
export function labelSearchHref(name: string): string {
  const quote = name.includes('"') ? "'" : '"';
  const query = /^[\w-]+$/.test(name) ? `#${name}` : `label:${quote}${name}${quote}`;
  return `/search?q=${encodeURIComponent(query)}`;
}
