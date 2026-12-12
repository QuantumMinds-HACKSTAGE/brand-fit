"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Provider } from "urql";
import { ActivityProvider } from "@/components/activity/ActivityContext";
import { makeClient } from "@/lib/urql";

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(makeClient);
  // Datele vin doar din browser (urql, WebSocket, localStorage), deci randăm după montare.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return <div className="flex h-screen items-center justify-center text-sm text-slate-400">brand-fit…</div>;

  return (
    <Provider value={client}>
      <ActivityProvider>{children}</ActivityProvider>
    </Provider>
  );
}
