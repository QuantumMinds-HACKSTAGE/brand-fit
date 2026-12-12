"use client";

// Un singur abonament la subscription-ul Activity pentru tot site-ul.
// Ține alertele (inițiale + live), progresul rulării și schimbările de scor, și anunță paginile să-și reîncarce datele.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useClient, useMutation, useQuery } from "urql";
import { ActivityDocument, MarkAlertReadDocument, RecentAlertsDocument, type ActivitySubscription } from "@/gql/graphql";

export interface AlertItem {
  id: string;
  type: string;
  severity: string;
  title: string;
  details: unknown;
  createdAt: string;
  readAt?: string | null;
  influencer: { id: string; handle: string };
  videos: { id: string; url: string }[];
}

export interface RunState {
  id: string;
  trigger?: string;
  total: number;
  checked: number;
  newVideos: number;
  alertsCreated: number;
  status: string;
}

export interface ScoreChangeState {
  before: number;
  after: number;
  at: number;
}

interface ActivityCtx {
  alerts: AlertItem[];
  liveIds: Set<string>;
  run: RunState | null;
  scoreChanges: Record<string, ScoreChangeState>;
  /** crește după evenimente care schimbă datele; paginile își refac query-urile */
  version: number;
  markRead: (id: string) => void;
}

const Ctx = createContext<ActivityCtx | null>(null);

export const scoreKey = (campaignId: string, influencerId: string) => `${campaignId}:${influencerId}`;

type MonitoringEvent = ActivitySubscription["monitoringEvents"];

export function ActivityProvider({ children }: { children: ReactNode }) {
  const client = useClient();
  const [{ data: recent }] = useQuery({ query: RecentAlertsDocument });
  const [, markAlertRead] = useMutation(MarkAlertReadDocument);

  const [live, setLive] = useState<AlertItem[]>([]);
  const [readOverrides, setReadOverrides] = useState<Record<string, string>>({});
  const [run, setRun] = useState<RunState | null>(null);
  const [scoreChanges, setScoreChanges] = useState<Record<string, ScoreChangeState>>({});
  const [version, setVersion] = useState(0);
  const bumpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const bump = useCallback(() => {
    if (bumpTimer.current) clearTimeout(bumpTimer.current);
    bumpTimer.current = setTimeout(() => setVersion((v) => v + 1), 350);
  }, []);

  const onEvent = useCallback(
    (ev: MonitoringEvent) => {
      switch (ev.__typename) {
        case "RunStarted":
          setRun({ id: ev.run.id, trigger: ev.run.trigger, total: ev.accountsTotal, checked: 0, newVideos: 0, alertsCreated: 0, status: "RUNNING" });
          break;
        case "RunProgress":
          setRun((r) => (r && r.id === ev.runId ? { ...r, checked: ev.accountsChecked, newVideos: ev.newVideos } : r));
          break;
        case "AlertCreated":
          setLive((xs) => [ev.alert, ...xs.filter((x) => x.id !== ev.alert.id)]);
          setRun((r) => (r ? { ...r, alertsCreated: r.alertsCreated + 1 } : r));
          bump();
          break;
        case "ScoreChange":
          setScoreChanges((m) => ({ ...m, [scoreKey(ev.campaignId, ev.influencerId)]: { before: ev.before, after: ev.after, at: Date.now() } }));
          bump();
          break;
        case "RunFinished":
          setRun((r) => ({
            id: ev.run.id,
            trigger: r?.trigger,
            total: r?.total ?? 0,
            checked: r?.total ?? 0,
            newVideos: ev.run.newVideos,
            alertsCreated: ev.run.alertsCreated,
            status: ev.run.status,
          }));
          bump();
          break;
      }
    },
    [bump],
  );

  useEffect(() => {
    const sub = client.subscription(ActivityDocument, {}).subscribe((result) => {
      if (result.data?.monitoringEvents) onEvent(result.data.monitoringEvents);
    });
    return () => sub.unsubscribe();
  }, [client, onEvent]);

  const markRead = useCallback(
    (id: string) => {
      setReadOverrides((m) => (m[id] ? m : { ...m, [id]: new Date().toISOString() }));
      void markAlertRead({ id }).then(() => bump());
    },
    [markAlertRead, bump],
  );

  const alerts = useMemo(() => {
    const seen = new Set<string>();
    return [...live, ...(recent?.alerts ?? [])]
      .filter((a) => (seen.has(a.id) ? false : (seen.add(a.id), true)))
      .map((a) => (readOverrides[a.id] && !a.readAt ? { ...a, readAt: readOverrides[a.id] } : a))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [live, recent, readOverrides]);

  const liveIds = useMemo(() => new Set(live.map((a) => a.id)), [live]);

  const value = useMemo(() => ({ alerts, liveIds, run, scoreChanges, version, markRead }), [alerts, liveIds, run, scoreChanges, version, markRead]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useActivity() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useActivity trebuie folosit în ActivityProvider");
  return ctx;
}

/** Reface un query când monitorizarea a schimbat datele. */
export function useRefetchOnActivity(refetch: (opts: { requestPolicy: "network-only" }) => void) {
  const { version } = useActivity();
  const first = useRef(true);
  const fn = useRef(refetch);
  fn.current = refetch;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    fn.current({ requestPolicy: "network-only" });
  }, [version]);
}
