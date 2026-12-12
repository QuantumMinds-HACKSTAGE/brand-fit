"use client";

// Dovezile unei legături și lista tuturor legăturilor (aceleași date ca graful, în cuvinte).

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowIcon, CloseIcon, ExternalIcon } from "@/components/icons";
import { LINK_STYLE } from "@/lib/flags";
import { fmtAgo, fmtCount, fmtDate } from "@/lib/format";
import { mediaUrl } from "@/lib/media";
import { LineKey, NodeMark } from "./NodeMark";
import type { Selection } from "./GraphCanvas";
import { clipAuthor, linkKey, linkWords, plural, profileUrl, type Contact, type NetLink, type NetNode, type Network } from "./model";

type ClipData = NetLink["videos"][number];

function Clip({ clip }: { clip: ClipData }) {
  const [failed, setFailed] = useState(false);
  const src = failed ? null : mediaUrl(clip.coverUrl);
  const author = clipAuthor(clip.url);
  return (
    <a href={`/video/${clip.id}`} target="_blank" rel="noreferrer" className="group block min-w-0" aria-label={`Clipul din ${fmtDate(clip.postedAt)}${author ? `, postat de @${author}` : ""}, se deschide într-o filă nouă`}>
      <span className="flex aspect-[9/14] items-center justify-center overflow-hidden rounded-lg bg-wash text-xs text-muted">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover transition-opacity group-hover:opacity-85" />
        ) : (
          "fără copertă"
        )}
      </span>
      <span className="mt-1.5 block text-xs text-ink tabular-nums">{fmtDate(clip.postedAt)}</span>
      {author && <span className="block truncate text-xs text-muted">@{author}</span>}
      {clip.caption && <span className="mt-0.5 line-clamp-2 text-xs break-words text-muted">{clip.caption}</span>}
    </a>
  );
}

function Kinds({ link }: { link: NetLink }) {
  const rows = [
    { kind: "COLLABORATION", n: link.collaborations, text: plural(link.collaborations, "colaborare directă", "colaborări directe"), hint: "apar împreună în clip, duet sau stitch" },
    { kind: "MENTION", n: link.mentions, text: plural(link.mentions, "mențiune", "mențiuni"), hint: "unul îl etichetează sau îl numește pe celălalt" },
    { kind: "SOUND", n: link.sharedSounds, text: plural(link.sharedSounds, "sunet comun", "sunete comune"), hint: "același sunet folosit, nu înseamnă că se cunosc" },
  ] as const;
  return (
    <ul className="space-y-2">
      {rows
        .filter((r) => r.n > 0)
        .map((r) => (
          <li key={r.kind} className="grid grid-cols-[18px_1fr] gap-x-2.5 text-sm">
            <span className="flex h-5 items-center">
              <LineKey kind={r.kind} />
            </span>
            <span>
              <span className="font-medium text-ink">{r.text}</span>
              <span className="block text-xs text-muted">{r.hint}</span>
            </span>
          </li>
        ))}
    </ul>
  );
}

function AccountLink({ node, campaignId }: { node: NetNode; campaignId: string | null }) {
  const cls = "inline-flex min-h-11 items-center gap-1 text-sm font-medium text-cobalt hover:underline md:min-h-0";
  return node.monitored ? (
    <Link href={`/influencer/${node.id}${campaignId ? `?campaign=${campaignId}` : ""}`} className={cls}>
      Pagina influencerului <ArrowIcon width={16} height={16} />
    </Link>
  ) : (
    <a href={profileUrl(node.handle)} target="_blank" rel="noreferrer" className={cls}>
      Profilul de pe TikTok <ExternalIcon width={16} height={16} />
    </a>
  );
}

/** Panoul unui nod sau al unei muchii alese. */
export function Evidence({
  net,
  selection,
  campaignId,
  onSelect,
  onBack,
  backLabel,
}: {
  net: Network;
  selection: Selection;
  campaignId: string | null;
  onSelect: (s: Selection) => void;
  onBack: () => void;
  backLabel: string;
}) {
  const back = useRef<HTMLButtonElement>(null);
  const key = selection.type === "node" ? selection.id : selection.key;
  useEffect(() => {
    // rândul apăsat din listă a dispărut: focusul nu are voie să rămână pe pagina de dedesubt
    if (!document.activeElement || document.activeElement === document.body) back.current?.focus({ preventScroll: true });
  }, [key]);

  const contact = selection.type === "node" ? net.contacts.find((c) => c.node.id === selection.id) : undefined;
  const link = contact?.link ?? net.among.find((l) => linkKey(l) === key);
  if (!link) return null;
  const pair = contact ? [contact.node] : ([net.byId.get(link.source), net.byId.get(link.target)].filter(Boolean) as NetNode[]);
  const others = contact ? net.among.filter((l) => l.source === contact.node.id || l.target === contact.node.id) : [];
  const total = link.collaborations + link.mentions + link.sharedSounds;

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <div className="flex shrink-0 -space-x-3">
          {pair.map((n) => (
            <span key={n.id} className="rounded-full ring-2 ring-white">
              <NodeMark node={n} size={56} />
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1 pt-1">
          <h3 className="text-base leading-5 font-semibold break-words text-ink">{pair.map((n) => `@${n.handle}`).join(" și ")}</h3>
          {contact && (
            <p className="mt-0.5 text-sm text-muted">
              {contact.node.monitored ? `${contact.node.followers != null ? `${fmtCount(contact.node.followers)} urmăritori` : "cont urmărit de noi"}` : "Cont neurmărit de noi, neanalizat"}
            </p>
          )}
        </div>
        <button ref={back} type="button" onClick={onBack} aria-label={backLabel} title={backLabel} className="-mt-1 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-wash hover:text-ink">
          <CloseIcon />
        </button>
      </div>

      {contact && <AccountLink node={contact.node} campaignId={campaignId} />}

      <Kinds link={link} />
      <p className="text-sm text-muted">
        Ultima legătură: <span className="text-ink">{fmtDate(link.lastAt)}</span>
        {link.lastAt && `, ${fmtAgo(link.lastAt)}`}
      </p>
      {link.penalizing && (
        <p className="flex items-start gap-2.5 text-sm text-ink">
          <span className="flex h-5 items-center">
            <LineKey penalizing />
          </span>
          Legătura scade scorul pentru campania selectată.
        </p>
      )}
      {contact && !contact.node.monitored && <p className="text-sm text-muted">Nu i-am citit clipurile, deci nu știm dacă prezintă riscuri pentru brand.</p>}

      {link.videos.length > 0 && (
        <div>
          <h4 className="mb-2 text-sm font-medium text-ink">{link.videos.length < total ? `Cele mai noi ${plural(link.videos.length, "clip", "clipuri")}` : "Clipurile"}</h4>
          <div className="grid grid-cols-3 gap-x-2 gap-y-4">
            {link.videos.map((v) => (
              <Clip key={v.id} clip={v} />
            ))}
          </div>
        </div>
      )}

      {others.length > 0 && (
        <div>
          <h4 className="mb-1 text-sm font-medium text-ink">Legat și de</h4>
          <ul>
            {others.map((l) => {
              const n = net.byId.get(l.source === contact!.node.id ? l.target : l.source);
              return n && <Row key={linkKey(l)} node={n} link={l} onClick={() => onSelect({ type: "link", key: linkKey(l) })} />;
            })}
          </ul>
        </div>
      )}
      {!contact && (
        <div className="flex flex-wrap gap-x-5">
          {pair.map((n) => (
            <Link key={n.id} href={`/influencer/${n.id}${campaignId ? `?campaign=${campaignId}` : ""}`} className="inline-flex min-h-11 items-center text-sm font-medium text-cobalt hover:underline md:min-h-8">
              Pagina lui @{n.handle}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/** Un cont, cu poza lui și legătura în cuvinte. */
export function Row({ node, link, onClick }: { node: NetNode; link: NetLink; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="-mx-2 flex min-h-13 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-wash">
        <NodeMark node={node} size={40} />
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm font-medium ${node.monitored ? "text-ink" : "text-muted"}`}>@{node.handle}</span>
          <span className="flex items-center gap-2 text-xs text-muted">
            <LineKey kind={link.kind} penalizing={link.penalizing} width={14} />
            <span className="truncate">{linkWords(link)}</span>
          </span>
        </span>
        <ArrowIcon width={16} height={16} className="shrink-0 text-muted" />
      </button>
    </li>
  );
}

export function LinkList({ net, contacts, onSelect }: { net: Network; contacts: Contact[]; onSelect: (s: Selection) => void }) {
  const groups = (["COLLABORATION", "MENTION", "SOUND"] as const).map((k) => ({ kind: k, rows: contacts.filter((c) => c.link.kind === k) })).filter((g) => g.rows.length);
  const title = { COLLABORATION: "Colaborări directe", MENTION: "Mențiuni", SOUND: LINK_STYLE.SOUND.label[0].toUpperCase() + LINK_STYLE.SOUND.label.slice(1) };
  return (
    <div className="space-y-5">
      {groups.map((g) => (
        <section key={g.kind}>
          <h3 className="mb-1 text-sm font-medium text-ink">{title[g.kind]}</h3>
          <ul>
            {g.rows.map((c) => (
              <Row key={c.node.id} node={c.node} link={c.link} onClick={() => onSelect({ type: "node", id: c.node.id })} />
            ))}
          </ul>
          {g.kind === "MENTION" && net.hidden > 0 && <p className="pt-2 text-sm text-muted">{hiddenNote(net.hidden)}</p>}
        </section>
      ))}
    </div>
  );
}

export const hiddenNote = (n: number) => `Încă ${plural(n, "cont neurmărit", "conturi neurmărite")} nu apar aici: am păstrat conturile menționate cel mai des.`;
