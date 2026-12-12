/**
 * Stage 07 - entity matching.
 *
 * Emits character OFFSETS into body_text, not a boolean. That is what lets
 * the risk engine score the sentence around a name instead of the whole
 * document: an article mentioning the artist in paragraph 14 is not a story
 * about the artist, and scoring it as one is how a vetting tool produces a
 * false accusation about a real person.
 *
 * Romanian-specific care, which is the whole reason this is not a regex:
 *   - diacritics are routinely dropped in copy ("muzica" / "muzică"), so
 *     matching folds them on both sides
 *   - short aliases need `requires_context` or they match constantly
 *     ("Pavel" is a common surname; "Mira" is also a word)
 */
import type { Entity, Mention } from '../schema.js';

/** NFD-strip diacritics and lowercase, preserving length 1:1 where possible. */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/**
 * Folding must not shift offsets, or every span we emit is wrong.
 *
 * NFD decomposition changes string length, so we fold character by character
 * and keep a map from folded index back to the original index.
 */
function foldWithMap(text: string): { folded: string; map: number[] } {
  let folded = '';
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const foldedChar = fold(text[i] ?? '');
    for (const char of foldedChar) {
      folded += char;
      map.push(i);
    }
  }
  return { folded, map };
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Word-boundary-ish test that treats letters/digits as word characters. */
const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && /[a-z0-9]/.test(char);

const ALIAS_CONTEXT_FLOOR = 6; // aliases shorter than this always need context

export function matchEntities(
  bodyText: string,
  title: string,
  entities: Iterable<Entity>,
): Mention[] {
  const { folded, map } = foldWithMap(bodyText);
  const foldedTitle = fold(title);
  // First ~2 sentences, for the in_headline signal.
  const lede = folded.split(/(?<=\.)\s+/).slice(0, 2).join(' ');

  const mentions: Mention[] = [];

  for (const entity of entities) {
    // Aliases longest-first so "Dorin Pavel" wins over "Pavel" and we do not
    // double-count the same text under two surfaces.
    const aliases = [...entity.aliases].sort((a, b) => b.length - a.length);

    const claimed: [number, number][] = [];
    const perAlias = new Map<string, [number, number][]>();

    for (const alias of aliases) {
      const needle = fold(alias);
      if (!needle) continue;

      const requiresContext =
        needle.replace(/\s/g, '').length < ALIAS_CONTEXT_FLOOR ||
        !needle.includes(' '); // single-token aliases are the risky ones

      if (requiresContext && entity.requires_context.length > 0) {
        const hasContext = entity.requires_context.some((term) =>
          new RegExp(`\\b${escapeRe(fold(term))}`, 'i').test(folded),
        );
        if (!hasContext) continue; // ambiguous alias with no supporting context
      }

      const found: [number, number][] = [];
      let from = 0;
      for (;;) {
        const at = folded.indexOf(needle, from);
        if (at === -1) break;
        from = at + 1;

        const before = folded[at - 1];
        const after = folded[at + needle.length];
        if (isWordChar(before) || isWordChar(after)) continue; // mid-word hit

        // Skip if a longer alias already covered this span.
        if (claimed.some(([s, e]) => at < e && at + needle.length > s)) continue;

        const start = map[at];
        const endIndex = map[at + needle.length - 1];
        if (start === undefined || endIndex === undefined) continue;

        claimed.push([at, at + needle.length]);
        found.push([start, endIndex + 1]);
      }

      if (found.length > 0) perAlias.set(alias, found);
    }

    if (perAlias.size === 0) continue;

    // One mention per surface form, so the risk engine can tell "named in
    // full" from "referred to by first name".
    for (const [alias, offsets] of perAlias) {
      const needle = fold(alias);
      mentions.push({
        entity_id: entity.id,
        surface: alias,
        offsets,
        count: offsets.length,
        in_headline: foldedTitle.includes(needle) || lede.includes(needle),
      });
    }
  }

  return mentions;
}

/** The entity ids an article is about, derived from its mentions. */
export const entityIdsOf = (mentions: Mention[]): string[] => [
  ...new Set(mentions.map((m) => m.entity_id)),
];
