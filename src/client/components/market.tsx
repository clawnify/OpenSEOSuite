import { useMemo } from "react";
import { useApp } from "@/context";
import { useLoad } from "@/hooks/use-load";
import type { Market } from "@/types";
import { Flag } from "./flag";
import { Select } from "./ui/select";

/**
 * The search market a report is for: a country and its language, from the
 * markets DataForSEO's keyword database covers. Defaults to the setting.
 */
export function MarketPicker({ loc, lang, onChange }: { loc?: number; lang?: string; onChange: (loc: number, lang: string) => void }) {
  const { status } = useApp();
  const { data } = useLoad<{ markets: Market[] }>("/api/markets?limit=100");
  const location = loc ?? status?.settings.location_code ?? 2840;
  const language = lang ?? status?.settings.language_code ?? "en";
  const options = useMemo(
    () =>
      (data?.markets ?? []).flatMap((m) =>
        m.languages.map((l) => ({ value: `${m.location_code}:${l.code}`, label: m.languages.length > 1 ? `${m.name} · ${l.name}` : m.name, hint: m.languages.length > 1 ? undefined : l.name, icon: <Flag iso={m.iso} /> })),
      ),
    [data],
  );
  const value = `${location}:${language}`;
  if (!options.length) return null;
  return (
    <Select
      label="Market"
      options={options.some((o) => o.value === value) ? options : [{ value, label: `${location} · ${language}` }, ...options]}
      value={value}
      onChange={(v) => {
        const [l, g] = v.split(":");
        onChange(Number(l), g);
      }}
      className="max-w-[14rem]"
    />
  );
}
