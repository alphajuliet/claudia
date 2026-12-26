import type { Age, Staleness } from "@claudia/shared";
import { Link } from "wouter";
import { useStaleness } from "../data/queries";

const STATUS: Record<Staleness["statuses"][number]["status"], string> = { next: "Next", wip: "In progress", waitingOn: "Waiting" };
const AGE: Record<Age, string> = { fresh: "under 1 week", ageing: "1–4 weeks", stale: "over 4 weeks" };

/**
 * A bar for each live status, its length the number of tasks, split by how long since they were last changed (darker
 * in light mode, brighter in dark, is older). Each part links to the search that lists its tasks. Nothing to count,
 * nothing shown.
 */
export function StalenessStrip() {
  const statuses = useStaleness().data?.statuses ?? [];
  const rows = statuses.map((s) => ({ ...s, total: s.ages.reduce((n, a) => n + a.count, 0) }));
  const most = Math.max(0, ...rows.map((r) => r.total));
  if (most === 0) return null;
  return (
    <section className="staleness" aria-labelledby="staleness-title">
      <h2 id="staleness-title" className="section-title">Since last change</h2>
      <ul className="staleness-rows">
        {rows.map((r) => (
          <li key={r.status}>
            <span className="staleness-status">{STATUS[r.status]}</span>
            <span className="staleness-track">
              <span className="staleness-bar" style={{ width: `${(r.total / most) * 100}%` }}>
                {r.ages.filter((a) => a.count > 0).map((a) => {
                  const text = `${STATUS[r.status]}, ${AGE[a.age]}: ${a.count} ${a.count === 1 ? "task" : "tasks"}`;
                  return (
                    <Link key={a.age} href={`/search?q=${encodeURIComponent(a.query)}`} className="staleness-part"
                      data-age={a.age} style={{ flexGrow: a.count }} aria-label={text} title={text}>
                      {a.count}
                    </Link>
                  );
                })}
              </span>
            </span>
            <span className="staleness-total muted">{r.total}</span>
          </li>
        ))}
      </ul>
      <ul className="staleness-legend muted" aria-label="Legend">
        {(Object.keys(AGE) as Age[]).map((age) => <li key={age}><span className="staleness-key" data-age={age} aria-hidden="true" />{AGE[age]}</li>)}
      </ul>
    </section>
  );
}
