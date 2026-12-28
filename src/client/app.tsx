import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppNav, reportLocation, useChatCommands, useHostChanges, useHostNavigate, type AppNavItem } from "@clawnify/app/client";
import { api } from "./api";
import { AppContext, type AppState } from "./context";
import { useRouter, type Route } from "./hooks/use-router";
import { usd } from "./lib/format";
import { ErrorBanner } from "./components/error-banner";
import { TooltipProvider } from "./components/ui/tooltip";
import { Button } from "./components/ui/button";
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/dialog";
import { DashboardPage } from "./pages/dashboard";
import { SiteExplorerPage } from "./pages/site-explorer";
import { KeywordsPage } from "./pages/keywords";
import { BatchPage } from "./pages/batch";
import { ListsPage } from "./pages/lists";
import { RanksPage } from "./pages/ranks";
import { AuditPage } from "./pages/audit";
import { SettingsPage } from "./pages/settings";
import type { Status } from "./types";

// One definition of the navigation: <AppNav> paints it as this app's own
// sidebar when opened directly, and hands it to the Clawnify dashboard's
// sidebar when embedded there.
const HOME: AppNavItem = { id: "home", label: "Dashboard", href: "/", home: true };
const RESEARCH: AppNavItem[] = [
  { id: "site", label: "Site explorer", href: "/site", icon: "globe", color: "blue" },
  { id: "keywords", label: "Keywords explorer", href: "/keywords", icon: "search", color: "violet" },
  { id: "batch", label: "Batch analysis", href: "/batch", icon: "layers", color: "sky" },
  { id: "lists", label: "Keyword lists", href: "/lists", icon: "list", color: "pink" },
];
const SITES: AppNavItem[] = [
  { id: "ranks", label: "Rank tracker", href: "/ranks", icon: "target", color: "green" },
  { id: "audit", label: "Site audit", href: "/audit", icon: "list-checks", color: "orange" },
];
const SETTINGS: AppNavItem[] = [{ id: "settings", label: "Settings", href: "/settings", icon: "settings" }];

const activeFor = (route: Route) => (route.name === "not-found" ? "" : route.name);

// The chat's "/" menu while the app is open.
const COMMANDS = [
  { id: "competitor", label: "Size up a competitor", prompt: "In SEO research, open the site explorer for a competitor I name: tell me where their search traffic comes from, the keywords they win that I don't, and the sites that link to them but not to me. Show me the cost before you fetch anything." },
  { id: "keywords", label: "Find keywords to write for", prompt: "In SEO research, find keyword ideas around a topic I give you, grouped by cluster, and pick the five with real volume and low difficulty that fit my site. Show me the cost before you fetch anything." },
  { id: "week", label: "What changed this week", prompt: "In SEO research, read my sites' rankings, traffic and latest audit, and tell me in plain words what moved this week and the one thing to fix first." },
];

interface Ask {
  what: string;
  estimate: number;
  detail?: string;
  resolve: (ok: boolean) => void;
}

export function App() {
  const { path, route, navigate } = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const askRef = useRef<Ask | null>(null);
  askRef.current = ask;

  const refresh = useCallback(async () => {
    try {
      setStatus(await api<Status>("GET", "/api/status"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    reportLocation(path);
  }, [path]);

  useHostNavigate((to) => navigate(to));
  useHostChanges(() => void refresh());
  useChatCommands(COMMANDS);

  const confirmSpend = useCallback(
    (what: string, estimate: number, detail?: string) =>
      new Promise<boolean>((resolve) => {
        askRef.current?.resolve(false);
        setAsk({ what, estimate, detail, resolve });
      }),
    [],
  );
  const answer = (ok: boolean) => {
    ask?.resolve(ok);
    setAsk(null);
  };

  const state = useMemo<AppState>(() => ({ status, refresh, error, setError, confirmSpend }), [status, refresh, error, confirmSpend]);
  const groups = [
    { items: [HOME] },
    { label: "Research", items: RESEARCH },
    { label: "Your sites", items: SITES },
    { label: "Settings", items: SETTINGS },
  ];
  const balance = status?.dataforseo.balance ?? null;
  const short = ask && balance !== null && ask.estimate > balance;

  return (
    <AppContext.Provider value={state}>
      <TooltipProvider delayDuration={200}>
        <div className="flex h-screen min-h-0 flex-col overflow-hidden bg-background text-foreground md:flex-row">
          <div className="relative flex shrink-0">
            <AppNav title="SEO research" icon="search" groups={groups} active={activeFor(route)} onNavigate={(item) => navigate(item.href ?? "/")} />
          </div>
          <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
            {route.name === "home" && <DashboardPage navigate={navigate} />}
            {route.name === "site" && <SiteExplorerPage route={route} navigate={navigate} />}
            {route.name === "keywords" && <KeywordsPage route={route} navigate={navigate} />}
            {route.name === "batch" && <BatchPage route={route} navigate={navigate} />}
            {route.name === "lists" && <ListsPage route={route} navigate={navigate} />}
            {route.name === "ranks" && <RanksPage route={route} navigate={navigate} />}
            {route.name === "audit" && <AuditPage route={route} navigate={navigate} />}
            {route.name === "settings" && <SettingsPage />}
            {route.name === "not-found" && (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-12 text-center">
                <h1 className="text-lg font-semibold">Not found</h1>
                <button type="button" className="text-sm text-primary hover:underline" onClick={() => navigate("/")}>
                  Back to the dashboard
                </button>
              </div>
            )}
          </main>
          <ErrorBanner />
        </div>
        <Dialog open={!!ask} onOpenChange={(open) => !open && answer(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogBody>
              <form
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  answer(true);
                }}
              >
                <DialogHeader>
                  <DialogTitle>
                    {ask?.what} for about {usd(ask?.estimate ?? 0)}?
                  </DialogTitle>
                  <DialogDescription>
                    {ask?.detail ?? "DataForSEO charges your account for this. The result is saved, so opening it again costs nothing."}
                    {balance !== null && ` Your balance is ${usd(balance)}.`}
                  </DialogDescription>
                </DialogHeader>
                {short && <p className="rounded-sm bg-destructive-tint px-3 py-2 text-[0.8125rem] text-destructive">That is more than your DataForSEO balance. Top up at app.dataforseo.com first.</p>}
                <DialogFooter>
                  <DialogClose asChild>
                    <Button type="button" variant="ghost">
                      Cancel
                    </Button>
                  </DialogClose>
                  <Button type="submit" disabled={!!short} autoFocus>
                    Spend {usd(ask?.estimate ?? 0)}
                  </Button>
                </DialogFooter>
              </form>
            </DialogBody>
          </DialogContent>
        </Dialog>
      </TooltipProvider>
    </AppContext.Provider>
  );
}
