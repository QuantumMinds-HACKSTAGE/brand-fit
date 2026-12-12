"use client";

// Bara de sus: navigarea, căutarea unui influencer și panoul „Activitate”. Înlocuiește bara laterală (06-frontend.md).

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "urql";
import { CreatorSearchDocument } from "@/gql/graphql";
import { fmtCount } from "@/lib/format";
import { DATA_MODE } from "@/lib/urql";
import { useActivity } from "./activity/ActivityContext";
import { ActivityPanel } from "./activity/ActivityPanel";
import { BellIcon, CampaignIcon, CloseIcon, MonitorIcon, PeopleIcon, PlusIcon, PressIcon, SearchIcon } from "./icons";
import { Avatar } from "./visual";

const NAV = [
  { href: "/", label: "Influenceri", match: (p: string) => p === "/" || p.startsWith("/influencer") || p.startsWith("/video"), Icon: PeopleIcon },
  { href: "/campaigns", label: "Campanii", match: (p: string) => p.startsWith("/campaigns"), Icon: CampaignIcon },
  { href: "/presa", label: "Presă", match: (p: string) => p.startsWith("/presa"), Icon: PressIcon },
  { href: "/monitoring", label: "Monitorizare", match: (p: string) => p.startsWith("/monitoring"), Icon: MonitorIcon },
];

const MODE_LABEL = { mocks: "date fictive", demo_cache: "răspunsuri salvate", api: null } as const;

/** Închide un meniu la click în afara lui sau la Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  });
  return ref;
}

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Căutarea: pe desktop un câmp cu listă sub el, pe telefon o foaie pe tot ecranul, deschisă din pictogramă. */
function CreatorSearch() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const ref = useDismiss(open, () => setOpen(false));
  const [{ data }] = useQuery({ query: CreatorSearchDocument, pause: !open, requestPolicy: "cache-first" });
  const hits = useMemo(() => {
    const q = plain(text.replace(/^@/, "").trim());
    return [...(data?.influencers ?? [])]
      .filter((i) => !q || plain(i.handle).includes(q) || plain(i.displayName ?? "").includes(q))
      .sort((a, b) => (b.followers ?? 0) - (a.followers ?? 0))
      .slice(0, 12);
  }, [data, text]);

  const close = () => {
    setOpen(false);
    setText("");
  };
  const go = (id: string) => {
    close();
    router.push(`/influencer/${id}`);
  };

  return (
    <div ref={ref}>
      <button onClick={() => { setOpen(true); requestAnimationFrame(() => input.current?.focus()); }} aria-label="Caută un influencer" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-wash lg:hidden">
        <SearchIcon />
      </button>
      <div className={open ? "fixed inset-0 z-50 flex flex-col bg-white lg:relative lg:inset-auto lg:z-auto lg:block lg:w-72" : "hidden lg:relative lg:block lg:w-72"}>
        <div className="flex items-center gap-2 border-b border-line p-3 lg:border-0 lg:p-0">
          <input
            ref={input}
            value={text}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setText(e.target.value);
              setActive(0);
              setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") setActive((a) => Math.min(hits.length - 1, a + 1));
              else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
              else if (e.key === "Enter" && hits[active]) go(hits[active].id);
              else return;
              e.preventDefault();
            }}
            placeholder="Caută un influencer"
            aria-label="Caută un influencer"
            // 16px pe telefon: sub atât, Safari mărește pagina la focus
            className="h-11 w-full rounded-full bg-wash px-4 text-base text-ink placeholder:text-muted lg:h-10 lg:text-sm"
          />
          <button onClick={close} aria-label="Închide căutarea" className="flex h-11 w-11 shrink-0 items-center justify-center lg:hidden">
            <CloseIcon />
          </button>
        </div>
        {open && hits.length > 0 && (
          <ul className="min-h-0 flex-1 overflow-y-auto p-2 lg:absolute lg:inset-x-0 lg:top-12 lg:z-50 lg:max-h-[60vh] lg:rounded-2xl lg:border lg:border-line lg:bg-white lg:p-1.5 lg:shadow-pop">
            {hits.map((i, n) => (
              <li key={i.id}>
                <button onClick={() => go(i.id)} onPointerEnter={() => setActive(n)} className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left lg:py-1.5 ${n === active ? "lg:bg-wash" : ""}`}>
                  <Avatar handle={i.handle} name={i.displayName} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{i.displayName || i.handle}</span>
                    <span className="block truncate text-xs text-muted">@{i.handle}</span>
                  </span>
                  <span className="text-xs tabular-nums text-muted">{fmtCount(i.followers)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function ActivityMenu() {
  const { alerts, run } = useActivity();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  useEffect(() => setOpen(false), [pathname]);
  const unread = alerts.filter((a) => !a.readAt).length;
  const running = run?.status === "RUNNING";
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`Activitate${unread ? `, ${unread} necitite` : ""}`} title={running ? "Monitorizare în curs" : "Activitate"} className="relative flex h-11 w-11 items-center justify-center rounded-full hover:bg-wash">
        <BellIcon className={running ? "animate-pulse text-cobalt" : ""} />
        {unread > 0 && <span className="absolute top-1 right-0.5 min-w-4.5 rounded-full bg-flag px-1 text-center text-[11px] leading-4.5 font-semibold text-white">{unread}</span>}
      </button>
      {open && (
        <div className="fixed inset-x-0 top-14 bottom-0 z-50 flex flex-col overflow-hidden bg-white md:absolute md:inset-auto md:top-12 md:right-0 md:max-h-[70vh] md:w-96 md:rounded-2xl md:border md:border-line md:shadow-pop">
          <ActivityPanel />
        </div>
      )}
    </div>
  );
}

export function TopBar() {
  const pathname = usePathname();
  const mode = MODE_LABEL[DATA_MODE];
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-line bg-white">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-5 px-4 md:h-16 md:px-6">
          <Link href="/" className="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-ink">
            {/* varianta pe fundal închis: textul din logo.png e alb și nu se vede pe bara deschisă */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.png" alt="" width={32} height={32} className="h-8 w-8 rounded-lg" />
            Brand-Fit
          </Link>
          <nav className="hidden items-center gap-1 md:flex">
            {NAV.map((n) => {
              const on = n.match(pathname);
              return (
                <Link key={n.href} href={n.href} aria-current={on ? "page" : undefined} className={`rounded-full px-3 py-2 text-sm font-medium lg:px-3.5 ${on ? "bg-wash text-ink" : "text-muted hover:text-ink"}`}>
                  {n.label}
                </Link>
              );
            })}
          </nav>
          {mode && <span className="text-xs text-check">{mode}</span>}
          <div className="ml-auto flex items-center gap-1 md:gap-2">
            <CreatorSearch />
            <ActivityMenu />
            <Link href="/influencer/nou" aria-label="Adaugă influencer" className="flex h-11 w-11 items-center justify-center rounded-full text-ink hover:bg-wash lg:h-10 lg:w-auto lg:bg-ink lg:px-4 lg:text-sm lg:font-medium lg:text-white lg:hover:bg-ink/85">
              <PlusIcon className="lg:hidden" />
              <span className="hidden lg:inline">Adaugă influencer</span>
            </Link>
          </div>
        </div>
      </header>

      {/* pe telefon, navigarea stă jos, la îndemâna degetului mare */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        <div className="grid h-16 grid-cols-4">
          {NAV.map(({ href, label, match, Icon }) => {
            const on = match(pathname);
            return (
              <Link key={href} href={href} aria-current={on ? "page" : undefined} className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium ${on ? "text-ink" : "text-muted"}`}>
                <Icon strokeWidth={on ? 2.25 : 1.75} />
                {label}
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
