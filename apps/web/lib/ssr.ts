// Doar pe server: aduce datele unei pagini direct de la API, pentru HTML-ul randat pe server și pentru etichetele
// OpenGraph. Cheile din cache sunt calculate exact ca în urql, deci componentele găsesc datele la prima randare.

import { createRequest, formatDocument, stringifyDocument, type AnyVariables, type SSRData, type TypedDocumentNode } from "@urql/core";

const API = process.env.API_ORIGIN ?? "http://127.0.0.1:4000";
export const SITE_URL = (process.env.SITE_URL ?? "https://brandfit.algoritmus.ro").replace(/\/$/, "");

export async function serverQuery<D, V extends AnyVariables>(doc: TypedDocumentNode<D, V>, variables: V): Promise<D | null> {
  try {
    const res = await fetch(`${API}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: stringifyDocument(formatDocument(doc)), variables }),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const json = (await res.json()) as { data?: D; errors?: unknown[] };
    // un răspuns cu erori se lasă browserului, care le arată cum trebuie
    return json.errors?.length ? null : (json.data ?? null);
  } catch {
    return null;
  }
}

type Req = { doc: TypedDocumentNode<any, any>; variables: AnyVariables; data?: unknown }; // eslint-disable-line @typescript-eslint/no-explicit-any

export const req = <D, V extends AnyVariables>(doc: TypedDocumentNode<D, V>, variables: V, data?: D | null): Req => ({ doc, variables, data: data ?? undefined });

/** Aduce (sau primește deja aduse) răspunsurile și le întoarce în forma ssrExchange. */
export async function seedOf(reqs: Req[]): Promise<SSRData> {
  const out: SSRData = {};
  await Promise.all(
    reqs.map(async (r) => {
      const data = r.data ?? (await serverQuery(r.doc, r.variables));
      if (data) out[createRequest(r.doc, r.variables).key] = { data: JSON.stringify(data), hasNext: false };
    }),
  );
  return out;
}
