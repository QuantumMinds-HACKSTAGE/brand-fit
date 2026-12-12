import { DATA_MODE, GRAPHQL_URL } from "./urql";

const ORIGIN = GRAPHQL_URL.replace(/\/graphql\/?$/, "");

/** Adresa completă a unei imagini sau a unui clip servit de API (câmpurile *Url din 02); null fără API. */
export const mediaUrl = (path: string | null | undefined) => (path && DATA_MODE === "api" ? `${ORIGIN}${path}` : null);

export const avatarUrl = (handle: string) => mediaUrl(`/media/avatar/${encodeURIComponent(handle)}`);
