"use client";

// Cine e creatorul: poza, numele afișat pe platformă, linkurile și numele legal, pe care îl completează doar un om.

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useMutation } from "urql";
import { SetLegalNameDocument } from "@/gql/graphql";
import { ExternalIcon } from "@/components/icons";
import { Button, ErrorBox } from "@/components/ui";
import { Avatar } from "@/components/visual";
import { PLATFORM_LABEL } from "@/lib/format";
import type { TopInf } from "./data";

const PROFILE: Record<string, (h: string) => string> = {
  TIKTOK: (h) => `https://www.tiktok.com/@${h}`,
  INSTAGRAM: (h) => `https://www.instagram.com/${h}/`,
  YOUTUBE: (h) => `https://www.youtube.com/@${h}`,
};
const NETWORK: Record<string, string> = { instagram: "Instagram", youtube: "YouTube", twitch: "Twitch", facebook: "Facebook" };
const LINK = "inline-flex min-h-11 items-center gap-1 text-cobalt hover:underline md:min-h-0";

// literele „decorative” din Unicode (𝐧-𝐚𝐦) devin litere obișnuite, ca să poată fi citite și de un cititor de ecran
const plain = (s: string) => s.normalize("NFKC").replace(/[\u115f\u1160\u3164\u200b]/g, "").trim();

export function Identity({ inf, actions }: { inf: TopInf; actions?: ReactNode }) {
  const name = plain(inf.displayName || inf.handle);
  const avatar = { handle: inf.handle, name: inf.displayName, state: inf.tracked ? ("analyzed" as const) : ("external" as const) };
  return (
    <header className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 md:grid-cols-[auto_minmax(0,1fr)_auto] md:gap-x-7 md:gap-y-1">
      <div className="md:row-span-2">
        <Avatar {...avatar} size={88} className="md:hidden" />
        <Avatar {...avatar} size={144} className="max-md:hidden" />
      </div>
      <div className="min-w-0 self-center md:self-end">
        <h1 className="text-2xl leading-tight font-semibold break-words text-ink md:text-[32px]">{name}</h1>
        <p className="flex flex-wrap items-center gap-x-4 text-sm md:mt-1 md:gap-y-1">
          <a href={PROFILE[inf.platform]?.(inf.handle)} target="_blank" rel="noreferrer" className={`${LINK} max-w-full break-all`}>
            @{inf.handle} <span className="max-md:hidden">pe {PLATFORM_LABEL[inf.platform] ?? inf.platform}</span>
            <ExternalIcon width={14} height={14} className="shrink-0" />
          </a>
          {inf.verified && <span className="text-muted">cont verificat de {PLATFORM_LABEL[inf.platform] ?? "platformă"}</span>}
        </p>
      </div>
      <div className="col-span-2 min-w-0 space-y-1 text-sm md:col-span-1 md:col-start-2 md:row-start-2">
        {inf.socialHandles.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {inf.socialHandles.map((s) =>
              s.url ? (
                <a key={s.network} href={s.url} target="_blank" rel="noreferrer" className={LINK}>
                  {NETWORK[s.network] ?? s.network}: {s.value} <ExternalIcon width={14} height={14} className="shrink-0" />
                </a>
              ) : (
                <span key={s.network} className="text-ink">{NETWORK[s.network] ?? s.network}: {s.value}</span>
              ),
            )}
          </p>
        )}
        <LegalName key={inf.id} id={inf.id} value={inf.legalName ?? null} />
        {inf.bio && <Bio key={`b${inf.id}`} text={plain(inf.bio)} />}
      </div>
      {actions && <div className="col-span-2 empty:hidden md:col-span-1 md:col-start-3 md:row-span-2 md:row-start-1 md:max-w-sm">{actions}</div>}
    </header>
  );
}

function Bio({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 110;
  const line = text.split(/\n+/).map((l) => l.trim()).filter(Boolean).join(" / ");
  return (
    <div className="max-w-[72ch] text-muted">
      <p className={open ? "whitespace-pre-line" : long ? "line-clamp-2 md:line-clamp-1" : ""}>{open ? text.replace(/\n\s*\n+/g, "\n") : line}</p>
      {long && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-h-11 text-ink underline decoration-line underline-offset-4 hover:decoration-ink md:min-h-0">
          {open ? "Restrânge descrierea" : "Toată descrierea"}
        </button>
      )}
    </div>
  );
}

function LegalName({ id, value }: { id: string; value: string | null }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState("");
  const [state, save] = useMutation(SetLegalNameDocument);
  const field = useId();

  const send = async (legalName: string | null) => {
    const r = await save({ influencerId: id, legalName });
    if (!r.error) setEdit(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) void send(text.trim());
  };

  if (!edit)
    return (
      <p className="flex min-h-11 flex-wrap items-center gap-x-2 md:min-h-0">
        <span className="text-muted">Nume legal:</span>
        <span className="font-medium text-ink">{value ?? "neconfirmat"}</span>
        <button
          type="button"
          onClick={() => {
            setText(value ?? "");
            setEdit(true);
          }}
          className="min-h-11 px-1 text-cobalt hover:underline md:min-h-0"
        >
          {value ? "modifică" : "completează"}
        </button>
      </p>
    );

  return (
    <form onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && setEdit(false)} className="max-w-xl space-y-2 py-1">
      <label htmlFor={field} className="block text-muted">
        Nume legal, dintr-un act sau contract. Numele afișat pe platformă nu ajunge.
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={field}
          autoFocus
          autoComplete="off"
          maxLength={120}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Prenume și nume"
          className="h-11 w-full rounded-lg bg-wash px-3 text-base text-ink placeholder:text-muted md:h-9 md:w-60 md:text-sm"
        />
        <Button type="submit" loading={state.fetching} disabled={!text.trim()} className="min-h-11 md:min-h-9">
          Salvează
        </Button>
        {value && (
          <Button type="button" variant="secondary" disabled={state.fetching} onClick={() => void send(null)} className="min-h-11 md:min-h-9">
            Șterge numele
          </Button>
        )}
        <button type="button" onClick={() => setEdit(false)} className="min-h-11 px-2 text-muted hover:text-ink md:min-h-9">
          Renunță
        </button>
      </div>
      <ErrorBox error={state.error} />
    </form>
  );
}
