"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { Provider } from "urql";
import { ActivityProvider } from "@/components/activity/ActivityContext";
import { makeClient, type SSRData } from "@/lib/urql";

const SeedContext = createContext<(data: SSRData) => void>(() => {});

export function Providers({ children }: { children: ReactNode }) {
  // pagina se randează și pe server: datele aduse acolo (Seed) ajung în cache înainte de primul useQuery
  const [{ client, ssr }] = useState(makeClient);
  return (
    <SeedContext.Provider value={ssr.restoreData}>
      <Provider value={client}>
        <ActivityProvider>{children}</ActivityProvider>
      </Provider>
    </SeedContext.Provider>
  );
}

/** Pune în cache răspunsurile aduse de server pentru pagina curentă, înaintea componentelor de sub el. */
export function Seed({ data, children }: { data: SSRData; children: ReactNode }) {
  const restore = useContext(SeedContext);
  useState(() => restore(data));
  return children;
}
