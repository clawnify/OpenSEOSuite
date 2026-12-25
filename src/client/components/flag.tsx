import { useEffect, useState, type ComponentType, type SVGProps } from "react";
import { cn } from "@/lib/utils";

type Flags = Record<string, ComponentType<SVGProps<SVGSVGElement>> | undefined>;

// The whole flag set is one separate chunk (about 53 KB gzipped), fetched the
// first time a flag is drawn and then cached, so it never weighs on first load.
let loading: Promise<Flags> | null = null;
let loaded: Flags | null = null;
const load = () => (loading ??= import("country-flag-icons/react/3x2").then((m) => (loaded = m as unknown as Flags)));

/** A country's flag at text size, from its two-letter ISO code. The slot is kept while the set loads. */
export function Flag({ iso, className }: { iso: string | null | undefined; className?: string }) {
  const code = iso?.toUpperCase() ?? "";
  const [flags, setFlags] = useState<Flags | null>(loaded);
  useEffect(() => {
    if (!code || flags) return;
    let live = true;
    void load().then((f) => live && setFlags(f));
    return () => {
      live = false;
    };
  }, [code, flags]);
  const Svg = flags?.[code];
  return (
    <span aria-hidden className={cn("inline-flex h-3 w-[1.125rem] shrink-0 overflow-hidden rounded-[2px] bg-secondary shadow-[0_0_0_1px_rgb(0_0_0/0.08)]", className)}>
      {Svg && <Svg className="size-full" />}
    </span>
  );
}
