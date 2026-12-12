"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { CreatorPhoto } from "@/components/home/CreatorPhoto";
import { fmtScore } from "@/lib/format";
import { LiveScore, useCriteriaNames } from "../ui";
import { Avatar } from "../visual";
import { CANDIDATE_MIN, explain, isExcluded, riskReason, riskyLinks, type ScoreLike } from "./risk";
import { ScoreExplanation } from "./ScoreExplanation";

export interface RankingRow extends ScoreLike {
  influencer: { id: string; handle: string; displayName?: string | null; inRoster: boolean };
}

interface RankingProps {
  rows: RankingRow[];
  campaignId: string;
  lambda?: number;
  compact?: boolean;
  selectedId?: string | null;
  onSelect?: (influencerId: string) => void;
  teamIds?: Set<string>;
}

/**
 * Clasamentul unei campanii. `compact` = lista de lângă graf (click selectează nodul); altfel rânduri cu poze mari,
 * care se deschid cu explicația, în trei grupe: potriviți, sub prag și excluși de brief.
 */
export function Ranking(props: RankingProps) {
  if (!props.rows.length) return <p className="py-4 text-sm text-muted">Campania nu are încă scoruri. Apasă „Recalculează”.</p>;
  return props.compact ? <CompactList {...props} /> : <FullList {...props} />;
}

/** Ce trebuie știut despre un cont, sub nume: întâi ce îl scade, apoi ce lipsește. */
function Reasons({ r, short }: { r: RankingRow; short?: boolean }) {
  const name = useCriteriaNames();
  const risk = riskReason(r);
  const links = explain(r)?.penalties.length ?? 0;
  const missing = r.unverified.map((id) => name(id).toLowerCase());
  return (
    <>
      {risk ? <span className={`block ${risk.proven ? "text-flag" : "text-check"}`}>{risk.text}</span> : <span className="block text-muted">Nimic exclus găsit în clipuri</span>}
      {!short && (links > 0 || missing.length > 0) && (
        <span className="block text-muted">{[links > 0 && riskyLinks(links), missing.length > 0 && `${links ? "fără" : "Fără"} dovezi pentru ${missing.join(", ")}`].filter(Boolean).join("; ")}</span>
      )}
    </>
  );
}

function FullList({ rows, campaignId, lambda, teamIds }: RankingProps) {
  const [open, setOpen] = useState<string | null>(null);
  const handles = new Map(rows.map((r) => [r.influencer.id, r.influencer.handle]));
  const excluded = rows.filter(isExcluded);
  const ranked = rows.filter((r) => !isExcluded(r));
  const good = ranked.filter((r) => r.score >= CANDIDATE_MIN);
  const low = ranked.filter((r) => r.score < CANDIDATE_MIN);

  const list = (rs: RankingRow[], from: number | null) => (
    <ol className="divide-y divide-line border-y border-line">
      {rs.map((r, i) => (
        <Row
          key={r.influencer.id}
          r={r}
          rank={from === null ? null : from + i}
          campaignId={campaignId}
          lambda={lambda}
          handles={handles}
          inTeam={teamIds?.has(r.influencer.id)}
          open={open === r.influencer.id}
          onToggle={() => setOpen(open === r.influencer.id ? null : r.influencer.id)}
        />
      ))}
    </ol>
  );

  return (
    <div className="space-y-8">
      {good.length > 0 ? (
        <div>
          <div className="hidden grid-cols-[1.5rem_4.5rem_1fr_4.5rem_4.5rem_4.5rem_6rem] gap-x-4 pb-2 text-right text-xs text-muted md:grid" aria-hidden>
            <span className="col-start-4" title="Cât se potrivește cu ce cere brief-ul">
              Potrivire
            </span>
            <span title="Cea mai gravă condiție exclusă, găsită în clipurile lui">Risc</span>
            <span title="Risc venit de la conturile cu care apare des">Legături</span>
            <span>Scor</span>
          </div>
          {list(good, 1)}
        </div>
      ) : (
        <p className="text-sm text-muted">Niciun cont nu trece de scorul {fmtScore(CANDIDATE_MIN)}. Slăbește o condiție din brief sau verifică dovezile de mai jos.</p>
      )}

      {low.length > 0 && (
        <Group title="Potrivire slabă sau risc mare" n={low.length} note={`Scor sub ${fmtScore(CANDIDATE_MIN)}. Nu intră în echipa propusă.`} rows={low}>
          {list(low, good.length + 1)}
        </Group>
      )}
      {excluded.length > 0 && (
        <Group title="Excluși de brief" n={excluded.length} note="Au în clipuri ceva ce brief-ul interzice complet, deci nu primesc loc în clasament." rows={excluded} defaultOpen>
          {list(excluded, null)}
        </Group>
      )}
    </div>
  );
}

/** Grupă pliabilă; închisă, arată câteva fețe, ca să se vadă cine e înăuntru. */
function Group({ title, n, note, rows, defaultOpen, children }: { title: string; n: number; note: string; rows: RankingRow[]; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <section>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-end justify-between gap-4 pb-3 text-left">
        <span>
          <span className="block text-lg font-semibold text-ink">
            {title} <span className="font-normal text-muted tabular-nums">{n}</span>
          </span>
          <span className="block text-sm text-muted">{note}</span>
        </span>
        <span className="flex h-11 shrink-0 items-center text-sm font-medium text-cobalt">{open ? "Ascunde" : "Arată"}</span>
      </button>
      {open ? (
        children
      ) : (
        <button onClick={() => setOpen(true)} tabIndex={-1} aria-hidden className="grid w-full grid-cols-6 gap-1.5 md:grid-cols-12">
          {rows.slice(0, 12).map((r, i) => (
            <CreatorPhoto key={r.influencer.id} handle={r.influencer.handle} name={r.influencer.displayName} className={`rounded-md ${i >= 6 ? "max-md:hidden" : ""}`} />
          ))}
        </button>
      )}
    </section>
  );
}

function Row({
  r,
  rank,
  campaignId,
  lambda,
  handles,
  inTeam,
  open,
  onToggle,
}: {
  r: RankingRow;
  rank: number | null;
  campaignId: string;
  lambda?: number;
  handles: Map<string, string>;
  inTeam?: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const { id, handle, displayName, inRoster } = r.influencer;
  const out = rank === null;
  return (
    <li id={`cont-${id}`} className="scroll-mt-20">
      <button
        onClick={onToggle}
        aria-expanded={open}
        className="grid w-full grid-cols-[1.25rem_4rem_1fr_auto] items-center gap-x-3 py-3 text-left hover:bg-wash md:grid-cols-[1.5rem_4.5rem_1fr_4.5rem_4.5rem_4.5rem_6rem] md:gap-x-4"
      >
        <span className="text-right text-sm text-muted tabular-nums">{rank ?? ""}</span>
        <CreatorPhoto handle={handle} name={displayName} dim={out} className="w-full rounded-lg" />
        <span className="min-w-0 self-center">
          <span className="block truncate text-sm font-semibold text-ink md:text-base">{displayName || handle}</span>
          <span className="block truncate text-xs text-muted">
            @{handle}
            {inTeam && ", în echipa propusă"}
            {inRoster && ", în roster"}
          </span>
          <span className="mt-0.5 block text-xs leading-[1.45]">
            <Reasons r={r} />
          </span>
        </span>
        {[r.fit, r.risk, r.penalty].map((v, i) => (
          <span key={i} className={`hidden text-right text-sm tabular-nums md:block ${v === 0 ? "text-muted" : "text-ink"}`}>
            {fmtScore(v)}
          </span>
        ))}
        <span className="self-center text-right">
          {out ? (
            <span className="text-sm font-semibold text-ink">Exclus</span>
          ) : (
            <>
              <LiveScore campaignId={campaignId} influencerId={id} score={r.score} className="text-lg font-semibold text-ink" />
              <span className="mt-1 hidden h-1.5 rounded-sm bg-wash md:block" aria-hidden>
                <span className="block h-full rounded-sm bg-cobalt" style={{ width: `${Math.min(1, r.score) * 100}%` }} />
              </span>
            </>
          )}
          <span className="mt-1 block text-xs font-medium text-cobalt">{open ? "Ascunde" : "De ce?"}</span>
        </span>
      </button>
      {open && (
        <div className="pt-2 pb-8 md:pl-[8.5rem]">
          <ScoreExplanation result={r} lambda={lambda} handles={handles} />
          <Link href={`/influencer/${id}?campaign=${campaignId}`} className="mt-5 flex h-11 items-center justify-center rounded-full bg-wash text-sm font-medium text-ink hover:bg-line md:inline-flex md:px-5">
            Vezi pagina lui {displayName || `@${handle}`}
          </Link>
        </div>
      )}
    </li>
  );
}

/** Lista îngustă de lângă graf. */
function CompactList({ rows, campaignId, selectedId, onSelect, teamIds }: RankingProps) {
  return (
    <ol className="divide-y divide-line">
      {rows.map((r, i) => {
        const id = r.influencer.id;
        const out = isExcluded(r);
        return (
          <li key={id}>
            <button
              type="button"
              onClick={() => onSelect?.(id)}
              aria-pressed={selectedId === id}
              className={`grid min-h-11 w-full grid-cols-[1.25rem_auto_1fr_auto] items-center gap-x-2.5 px-3 py-2.5 text-left hover:bg-wash ${selectedId === id ? "bg-wash" : ""}`}
            >
              <span className="text-right text-xs text-muted tabular-nums">{out ? "" : i + 1}</span>
              <Avatar handle={r.influencer.handle} name={r.influencer.displayName} size={36} className={out ? "opacity-45 grayscale" : ""} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-ink">{r.influencer.displayName || r.influencer.handle}</span>
                {teamIds?.has(id) && <span className="block text-xs text-muted">În echipa propusă</span>}
                <span className="line-clamp-2 text-xs">
                  <Reasons r={r} short />
                </span>
                {r.penalty > 0 && <span className="block text-xs text-muted">{riskyLinks(explain(r)?.penalties.length || 1)}</span>}
              </span>
              <span className="text-right text-sm font-semibold text-ink">{out ? "Exclus" : <LiveScore campaignId={campaignId} influencerId={id} score={r.score} />}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
