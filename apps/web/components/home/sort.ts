// Ordinea conturilor pe prima pagină, în parametrul „sort” din adresă.

import { signalsOf, type Row } from "./signals";

export type SortKey = "handle" | "followers" | "views" | "er" | "flags" | "alerts" | "updated";

/** De la cât încolo engagementul se arată „de verificat” (0–1). */
export const ANOMALY_MIN = 0.4;

export const lastUpdate = (r: Row) => r.dossier.reduce((m, d) => (d.updatedAt > m ? d.updatedAt : m), r.addedAt);

export const SORT_VALUE: Record<SortKey, (r: Row) => number | string> = {
  // numele pot începe cu un emoji; ordinea e după prima literă
  handle: (r) => (r.displayName || r.handle).replace(/^[^\p{L}\p{N}]+/u, "").toLowerCase(),
  followers: (r) => r.followers ?? -1,
  views: (r) => r.metrics?.medianViews ?? -1,
  er: (r) => r.metrics?.engagementRate ?? -1,
  // semnalele confirmate cântăresc mai mult decât orice număr de semnale de verificat
  flags: (r) => {
    const s = signalsOf(r);
    return s ? s.solid.length * 100 + s.check.length : -1;
  },
  alerts: (r) => r.alerts.length,
  updated: lastUpdate,
};

export const SORTS: { key: SortKey; label: string }[] = [
  { key: "alerts", label: "Alerte, apoi urmăritori" },
  { key: "followers", label: "Urmăritori" },
  { key: "flags", label: "Semnale găsite" },
  { key: "views", label: "Vizualizări" },
  { key: "er", label: "Engagement" },
  { key: "updated", label: "Actualizate recent" },
  { key: "handle", label: "Nume" },
];
