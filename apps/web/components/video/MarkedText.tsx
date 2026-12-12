// Textul cu semnalele colorate: roșu plin = cuvântul confirmat sau citat, roșu mai deschis = restul propoziției citate,
// galben cu linie punctată = de verificat. Linia ține diferența și pentru cine nu distinge culorile.

import type { Piece } from "./lib";

const CLASS = {
  solid: ["text-[#e0707b]", "text-flag"],
  check: ["text-[#a97a2c] underline decoration-check-fill decoration-dotted decoration-2 underline-offset-4", "text-check underline decoration-check-fill decoration-dotted decoration-2 underline-offset-4"],
} as const;

export function MarkedText({ parts }: { parts: Piece[] }) {
  return parts.map((p, i) =>
    p.tone && p.tone !== "info" ? (
      <mark key={i} className={`bg-transparent ${CLASS[p.tone][p.strong ? 1 : 0]}`}>
        {p.text}
      </mark>
    ) : (
      <span key={i}>{p.text}</span>
    ),
  );
}
