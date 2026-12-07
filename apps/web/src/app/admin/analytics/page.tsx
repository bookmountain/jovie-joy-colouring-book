"use client";

import { useEffect, useState } from "react";
import { adminTraffic, type AdminTrafficReport, type TrafficCount } from "@/lib/adminApi";
import { formatCents } from "@/lib/format";
import { AdminFilterChip, AdminPageHeader, AdminPanel } from "@/components/admin/ui";

const RANGES = [7, 30, 90] as const;
const BAR = "#5b3aa8";

const SOURCE_NAMES: Array<[RegExp, string]> = [
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)facebook\.com$/, "Facebook"],
  [/(^|\.)pinterest\.[a-z.]+$/, "Pinterest"],
  [/(^|\.)google\.[a-z.]+$/, "Google"],
  [/(^|\.)bing\.com$/, "Bing"],
  [/(^|\.)reddit\.com$/, "Reddit"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
  [/(^|\.)youtube\.com$/, "YouTube"],
  [/^t\.co$|(^|\.)(x|twitter)\.com$/, "X / Twitter"],
];

function sourceName(host: string): string {
  if (!host) return "Direct / unknown";
  const match = SOURCE_NAMES.find(([re]) => re.test(host));
  return match ? match[1] : host.replace(/^www\./, "");
}

/** Several hosts can map to one name (l.facebook.com, m.facebook.com); add them up. */
function groupSources(sources: TrafficCount[]): TrafficCount[] {
  const totals = new Map<string, number>();
  for (const s of sources) totals.set(sourceName(s.label), (totals.get(sourceName(s.label)) ?? 0) + s.count);
  return [...totals].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
function countryName(code: string): string {
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code || "Unknown";
  }
}

const dayLabel = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtDay = (iso: string) => dayLabel.format(new Date(`${iso}T00:00:00Z`));

export default function AdminAnalyticsPage() {
  const [days, setDays] = useState<number>(7);
  const [data, setData] = useState<AdminTrafficReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    adminTraffic(days)
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [days]);

  return (
    <div>
      <AdminPageHeader
        title="Analytics"
        subtitle="Real visitors only. Bots, scanners and your own admin visits are left out."
        actions={
          <div className="flex gap-2">
            {RANGES.map((r) => (
              <AdminFilterChip key={r} active={days === r} onClick={() => setDays(r)}>
                {r} days
              </AdminFilterChip>
            ))}
          </div>
        }
      />
      {error ? <p className="mt-4 text-cocoa-coral">{error}</p> : null}
      {!data ? (
        error ? null : <p className="mt-6">Loading…</p>
      ) : (
        <div className="mt-6 space-y-6">
          {!data.configured ? (
            <AdminPanel variant="dashed">
              <p className="text-sm">
                Visitor numbers need a Cloudflare token on the server. Set <code>CloudflareAnalytics__ApiToken</code>,{" "}
                <code>CloudflareAnalytics__AccountId</code> and <code>CloudflareAnalytics__SiteTag</code> in{" "}
                <code>apps/api/.env</code>. Signups and orders below still work.
              </p>
            </AdminPanel>
          ) : null}
          {data.error ? (
            <AdminPanel variant="danger">
              <p className="text-sm">{data.error}</p>
            </AdminPanel>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {data.configured ? (
              <>
                <Stat label="Visits" value={String(data.visits)} hint="People arriving on the site" />
                <Stat label="Page views" value={String(data.pageViews)} hint="Pages they looked at" />
              </>
            ) : null}
            <Stat label="Freebie signups" value={String(data.freebieSignups)} />
            <Stat label="New subscribers" value={String(data.newSubscribers)} />
            <Stat label="Paid orders" value={String(data.paidOrders)} hint={formatCents(data.revenueCents)} />
          </div>

          {data.configured && !data.error ? (
            <>
              <AdminPanel>
                <h2 className="mb-1 text-lg font-bold">Visits per day</h2>
                <p className="mb-4 text-xs text-cocoa-muted">
                  Counted only in browsers that load the page like a person does, so bots and scanners don&apos;t
                  show up here. Ad blockers hide a few real visitors too, so treat this as a slight undercount.
                </p>
                <DailyBars daily={data.daily} />
              </AdminPanel>

              <div className="grid gap-6 lg:grid-cols-2">
                <RankedList
                  title="Where visitors come from"
                  hint="The site they clicked a link on. Direct means typed in, bookmarked, or the app hid it."
                  rows={groupSources(data.sources)}
                />
                <RankedList title="Most viewed pages" rows={data.topPages} mono />
                <RankedList
                  title="Countries"
                  rows={data.countries.map((c) => ({ label: countryName(c.label), count: c.count }))}
                />
                <RankedList
                  title="Devices"
                  rows={data.devices.map((d) => ({
                    label: d.label ? d.label[0].toUpperCase() + d.label.slice(1) : "Unknown",
                    count: d.count,
                  }))}
                />
              </div>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <AdminPanel className="p-5">
      <div className="text-sm text-cocoa-text">{label}</div>
      <div className="mt-1 text-2xl font-extrabold text-cocoa-ink">{value}</div>
      {hint ? <div className="mt-1 text-xs text-cocoa-muted">{hint}</div> : null}
    </AdminPanel>
  );
}

function DailyBars({ daily }: { daily: AdminTrafficReport["daily"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const max = Math.max(1, ...daily.map((d) => d.visits));
  const active = hover === null ? null : daily[hover];

  if (asTable) {
    return (
      <div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-cocoa-text">
              <th className="py-1">Day</th>
              <th className="py-1 text-right">Visits</th>
              <th className="py-1 text-right">Page views</th>
            </tr>
          </thead>
          <tbody>
            {daily.map((d) => (
              <tr key={d.date} className="border-t border-cocoa-line">
                <td className="py-1">{fmtDay(d.date)}</td>
                <td className="py-1 text-right">{d.visits}</td>
                <td className="py-1 text-right">{d.pageViews}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <button className="mt-3 text-xs text-cocoa-purple underline" onClick={() => setAsTable(false)} type="button">
          Show chart
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-2 h-5 text-sm text-cocoa-ink">
        {active ? (
          <>
            <span className="font-bold">{fmtDay(active.date)}</span>: {active.visits} visits · {active.pageViews} page views
          </>
        ) : (
          <span className="text-cocoa-muted">Hover a bar for that day</span>
        )}
      </div>
      <div className="flex h-40 items-end gap-[2px] border-b border-cocoa-line" onMouseLeave={() => setHover(null)}>
        {daily.map((d, i) => (
          <div
            key={d.date}
            className="flex h-full flex-1 cursor-default items-end"
            onMouseEnter={() => setHover(i)}
            aria-label={`${fmtDay(d.date)}: ${d.visits} visits`}
            role="img"
          >
            <div
              className="w-full rounded-t-[4px]"
              style={{
                height: d.visits ? `${Math.max(3, (d.visits / max) * 100)}%` : 0,
                background: BAR,
                opacity: hover === null || hover === i ? 1 : 0.45,
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-cocoa-muted">
        <span>{daily.length ? fmtDay(daily[0].date) : ""}</span>
        <span>peak {max} visits/day</span>
        <span>{daily.length ? fmtDay(daily[daily.length - 1].date) : ""}</span>
      </div>
      <button className="mt-3 text-xs text-cocoa-purple underline" onClick={() => setAsTable(true)} type="button">
        Show as table
      </button>
    </div>
  );
}

function RankedList({ title, hint, rows, mono }: { title: string; hint?: string; rows: TrafficCount[]; mono?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <AdminPanel>
      <h2 className="mb-1 text-lg font-bold">{title}</h2>
      {hint ? <p className="mb-3 text-xs text-cocoa-muted">{hint}</p> : null}
      {rows.length === 0 ? (
        <p className="text-sm text-cocoa-text">No data in this range.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.label} className="text-sm">
              <div className="flex justify-between gap-3">
                <span className={mono ? "truncate font-mono text-xs" : "truncate"}>{r.label}</span>
                <span className="tabular-nums text-cocoa-text">{r.count}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-cocoa-line/50">
                <div className="h-1.5 rounded-full" style={{ width: `${(r.count / max) * 100}%`, background: BAR }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </AdminPanel>
  );
}
