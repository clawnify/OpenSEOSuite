import { useState } from "react";
import { api } from "@/api";
import { useApp } from "@/context";
import { useLoad } from "@/hooks/use-load";
import { full, usd, when } from "@/lib/format";
import { MarketPicker } from "@/components/market";
import { PageBody, PageHeader, Pager, SectionTitle, Skeleton, Table, Tile, Tiles } from "@/components/shared";
import { Segmented, Select } from "@/components/ui/select";
import type { Settings } from "@/types";

const KIND_LABEL: Record<string, string> = {
  overview: "Site overview", history: "Traffic history", "organic-keywords": "Organic keywords", "top-pages": "Top pages", competitors: "Competitors",
  "content-gap": "Content gap", backlinks: "Backlinks", "referring-domains": "Referring domains", anchors: "Anchors", "link-intersect": "Link intersect",
  keyword: "Keyword overview", "keyword-ideas": "Keyword ideas", batch: "Batch analysis", "rank-check": "Rank check",
  audit: "Site audit",
};

/** One setting: what it is on the left, its control on the right. */
function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-b border-rule py-3 last:border-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <div className="text-[0.875rem] font-medium">{label}</div>
        {hint && <p className="text-[0.8125rem] text-muted-foreground">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsPage() {
  const { status, refresh, setError } = useApp();
  const [page, setPage] = useState(1);
  const { data: spend } = useLoad<{ items: { kind: string; endpoint: string; cost: number; created_at: string }[]; total: number; page: number; limit: number }>(`/api/spend?page=${page}&limit=25`);
  if (!status) return <><PageHeader title="Settings" /><PageBody><Skeleton rows={8} /></PageBody></>;
  const s = status.settings;
  const save = async (patch: Partial<Settings>) => {
    try {
      await api("PATCH", "/api/settings", patch);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const d = status.dataforseo;
  return (
    <>
      <PageHeader title="Settings" />
      <PageBody className="max-w-3xl">
        <section className="flex flex-col gap-3">
          <SectionTitle hint="Reports are paid from your own DataForSEO account, per request.">DataForSEO</SectionTitle>
          {d.connected ? (
            <Tiles className="md:grid-cols-4">
              <Tile label="Balance" value={usd(d.balance)} tone={d.balance !== null && d.balance < 1 ? "danger" : undefined} hint="Top up at app.dataforseo.com" />
              <Tile label="Spent today" value={usd(status.spend.today)} />
              <Tile label="Spent this month" value={usd(status.spend.month)} />
              <Tile label="Spent in all" value={usd(status.spend.all)} />
            </Tiles>
          ) : (
            <p className="text-[0.875rem] text-muted-foreground">
              Not connected{d.problem ? `: ${d.problem}` : ""}. In Clawnify, open Integrations and add DataForSEO with the API login and password from app.dataforseo.com/api-access.
            </p>
          )}
          {d.login && <p className="text-[0.8125rem] text-muted-foreground">Signed in as {d.login}.</p>}
          {status.last_error && <p className="rounded-sm bg-destructive-tint px-3 py-2 text-[0.8125rem] text-destructive">The last background run stopped: {status.last_error}</p>}
        </section>

        <section className="flex flex-col">
          <SectionTitle>Defaults</SectionTitle>
          <Row label="Market" hint="The country and language reports use unless you pick another.">
            <MarketPicker loc={s.location_code} lang={s.language_code} onChange={(location_code, language_code) => void save({ location_code, language_code })} />
          </Row>
          <Row label="Ask before spending more than" hint="Reports under this cost load as soon as you open them. Anything over it asks first.">
            <Select label="Ask before spending more than" value={String(s.confirm_over)} onChange={(v) => void save({ confirm_over: Number(v) })}
              options={[{ value: "0", label: "Always ask" }, { value: "0.1", label: "$0.10" }, { value: "0.5", label: "$0.50" }, { value: "1", label: "$1" }, { value: "5", label: "$5" }]} />
          </Row>
        </section>

        <section className="flex flex-col">
          <SectionTitle>Rank tracking</SectionTitle>
          <Row label="Check positions" hint="Each check of a keyword costs $0.0006 per 10 results looked at.">
            <Segmented label="Check positions" value={s.rank_cadence} onChange={(v) => void save({ rank_cadence: v as Settings["rank_cadence"] })}
              options={[{ value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }, { value: "off", label: "Paused" }]} />
          </Row>
          <Row label="Results to look through" hint="How deep to look for your site. Each extra 10 costs the same again.">
            <Select label="Results to look through" value={String(s.rank_depth)} onChange={(v) => void save({ rank_depth: Number(v) })}
              options={[{ value: "10", label: "Top 10" }, { value: "20", label: "Top 20" }, { value: "50", label: "Top 50" }, { value: "100", label: "Top 100" }]} />
          </Row>
          <Row label="Weekly site snapshot" hint="Refreshes each site's traffic, keywords and backlinks once a week for the dashboard trend, about $0.04 a site.">
            <Segmented label="Weekly site snapshot" value={s.snapshot_cadence} onChange={(v) => void save({ snapshot_cadence: v as Settings["snapshot_cadence"] })}
              options={[{ value: "weekly", label: "Weekly" }, { value: "off", label: "Off" }]} />
          </Row>
        </section>

        <section className="flex flex-col">
          <SectionTitle>Site audits</SectionTitle>
          <Row label="Pages per audit" hint="The default when you run an audit; you can change it each time.">
            <Select label="Pages per audit" value={String(s.audit_max_pages)} onChange={(v) => void save({ audit_max_pages: Number(v) })}
              options={[100, 500, 1000, 5000, 25000].map((n) => ({ value: String(n), label: `${full(n)} pages`, hint: `up to ${usd(n * 0.00015)}` }))} />
          </Row>
          <Row label="Render JavaScript" hint="Only for sites that build their pages in the browser. Ten times the price per page.">
            <Segmented label="Render JavaScript" value={s.audit_javascript ? "on" : "off"} onChange={(v) => void save({ audit_javascript: v === "on" })}
              options={[{ value: "off", label: "Off" }, { value: "on", label: "On" }]} />
          </Row>
        </section>

        <section className="flex flex-col gap-3">
          <SectionTitle hint="Every request this app paid DataForSEO for, newest first.">Spend</SectionTitle>
          {!spend ? (
            <Skeleton rows={5} />
          ) : (
            <>
              <Table
                columns={[
                  { key: "created_at", label: "When", render: (r) => when(r.created_at) },
                  { key: "kind", label: "For", render: (r) => KIND_LABEL[r.kind] ?? r.kind },
                  { key: "endpoint", label: "Request", className: "max-w-[18rem] text-muted-foreground", render: (r) => r.endpoint.replace(/^\/v3\//, "") },
                  { key: "cost", label: "Cost", numeric: true, render: (r) => usd(r.cost) },
                ]}
                rows={spend.items}
                rowKey={(r, i) => `${r.created_at}|${i}`}
                empty={<p className="text-[0.8125rem] text-muted-foreground">Nothing spent yet.</p>}
              />
              <Pager page={spend.page} limit={spend.limit} total={spend.total} onPage={setPage} />
            </>
          )}
        </section>
      </PageBody>
    </>
  );
}
