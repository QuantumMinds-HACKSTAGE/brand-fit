// Puținele pictograme ale site-ului, desenate pe o grilă de 24, linie de 1.75.
import type { SVGProps } from "react";

const base = (p: SVGProps<SVGSVGElement>) => ({ width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, ...p }) as const;
type P = SVGProps<SVGSVGElement>;

export const PeopleIcon = (p: P) => <svg {...base(p)}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 19.5c.6-3.4 3.2-5 6.5-5s5.900 1.600 6.500 5M16 4.900a3.500 3.500 0 0 1 0 6.200M18 14.900c2 .6 3.200 2.200 3.500 4.600" /></svg>;
export const CampaignIcon = (p: P) => <svg {...base(p)}><path d="M4 10v4a1 1 0 0 0 1 1h2.500L18 19.500v-15L7.500 9H5a1 1 0 0 0-1 1ZM8 15l1.200 4.500h2.300L10.300 16M21 10.500v3" /></svg>;
export const PressIcon = (p: P) => <svg {...base(p)}><path d="M4 5h13v13a1.500 1.500 0 0 0 3 0V9h-3M4 5v13a1.500 1.500 0 0 0 1.500 1.500h13M7.500 9h6M7.500 12.500h6M7.500 16h3.500" /></svg>;
export const MonitorIcon = (p: P) => <svg {...base(p)}><path d="M3 12h4l2.500-6.500 5 13L17 12h4" /></svg>;
export const SearchIcon = (p: P) => <svg {...base(p)}><circle cx="11" cy="11" r="6.500" /><path d="m16 16 4.500 4.500" /></svg>;
export const BellIcon = (p: P) => <svg {...base(p)}><path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7ZM10 20h4" /></svg>;
export const CloseIcon = (p: P) => <svg {...base(p)}><path d="m6 6 12 12M18 6 6 18" /></svg>;
export const PlusIcon = (p: P) => <svg {...base(p)}><path d="M12 5v14M5 12h14" /></svg>;
export const PlayIcon = (p: P) => <svg {...base(p)}><path d="M8 5.500v13l10.500-6.500Z" fill="currentColor" /></svg>;
export const ArrowIcon = (p: P) => <svg {...base(p)}><path d="M9 6l6 6-6 6" /></svg>;
export const ExternalIcon = (p: P) => <svg {...base(p)}><path d="M14 5h5v5M19 5l-8 8M10 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-4" /></svg>;
