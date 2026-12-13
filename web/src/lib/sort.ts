import type { NodeRow } from './status';

export const NODE_SORTS = {
  name: 'Display name (A–Z)',
  hostname: 'Hostname (A–Z)',
  oldest: 'Date added (oldest first)',
  newest: 'Date added (newest first)',
} as const;
export type NodeSort = keyof typeof NODE_SORTS;
export const NODE_SORT_COOKIE = 'node_sort';
export const parseNodeSort = (v: string | null | undefined): NodeSort => (v && Object.hasOwn(NODE_SORTS, v) ? (v as NodeSort) : 'name');

type Sortable = Pick<NodeRow, 'display_name' | 'hostname' | 'created_at'>;
// numeric: h2 sorts before h10
const text = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function sortNodes<T extends Sortable>(nodes: T[], sort: NodeSort): T[] {
  const byName = (a: T, b: T) => text.compare(a.display_name, b.display_name);
  const added = (a: T, b: T) => Date.parse(a.created_at) - Date.parse(b.created_at);
  const compare: Record<NodeSort, (a: T, b: T) => number> = {
    name: (a, b) => byName(a, b) || added(a, b),
    hostname: (a, b) => text.compare(a.hostname, b.hostname) || byName(a, b),
    oldest: (a, b) => added(a, b) || byName(a, b),
    newest: (a, b) => added(b, a) || byName(a, b),
  };
  return [...nodes].sort(compare[sort]);
}
