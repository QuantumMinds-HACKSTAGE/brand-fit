/**
 * Stage 05 - extract.
 *
 * Three sources of truth, in descending order of trust:
 *   1. JSON-LD NewsArticle   - what the publisher tells machines
 *   2. article-extractor     - readability-style body detection
 *   3. OpenGraph / meta tags - the floor
 *
 * Records a CONFIDENCE SCORE rather than pretending extraction is binary.
 * A tier-1 page yielding under ~120 words is a paywall, not a failure:
 * keep the headline, dek and timestamp and mark it 'partial'. A headline
 * plus a timestamp from a wire is already a usable risk signal.
 */
import { extractFromHtml } from '@extractus/article-extractor';

export interface Extracted {
  title: string;
  dek: string | null;
  bodyText: string;
  authors: string[];
  publishedAt: string | null;
  modifiedAt: string | null;
  lang: string | null;
  confidence: number;
  isPaywalled: boolean;
  isOpinion: boolean;
  images: { url: string; role: 'lead' | 'inline'; alt: string | null }[];
}

const PAYWALL_WORD_FLOOR = 120;

/** Decoded, tag-free text. The risk engine reads this field and only this field. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|iframe|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|blockquote|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/[ \t ]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
}

const metaContent = (html: string, keys: string[]): string | null => {
  for (const key of keys) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name|itemprop)=["']${key}["'][^>]+content=["']([^"']*)["']`,
      'i',
    );
    const alt = new RegExp(
      `<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name|itemprop)=["']${key}["']`,
      'i',
    );
    const m = re.exec(html) ?? alt.exec(html);
    if (m?.[1]?.trim()) return m[1].trim();
  }
  return null;
};

/** Every JSON-LD block that describes an article. */
function jsonLd(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const raw = m[1];
    if (!raw) continue;
    try {
      const parsed: unknown = JSON.parse(raw.trim());
      const nodes = Array.isArray(parsed)
        ? parsed
        : (parsed as { '@graph'?: unknown[] })['@graph'] ?? [parsed];
      for (const node of nodes as Record<string, unknown>[]) {
        const type = String(node?.['@type'] ?? '');
        if (/article|newsarticle|reportage|opinion|blogposting/i.test(type)) out.push(node);
      }
    } catch {
      continue; // malformed JSON-LD is common; it is not an error
    }
  }
  return out;
}

const asIso = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

function namesFrom(value: unknown): string[] {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return list
    .map((item) =>
      typeof item === 'string' ? item : String((item as { name?: unknown })?.name ?? ''),
    )
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function extract(html: string, url: string): Promise<Extracted> {
  const ld = jsonLd(html);
  const primary = ld[0] ?? {};

  let extractorTitle: string | null = null;
  let extractorBody = '';
  let extractorAuthor: string | null = null;
  let extractorPublished: string | null = null;
  let extractorImage: string | null = null;
  let extractorDek: string | null = null;

  try {
    const result = await extractFromHtml(html, url);
    if (result) {
      extractorTitle = result.title ?? null;
      extractorBody = result.content ? htmlToText(result.content) : '';
      extractorAuthor = result.author ?? null;
      extractorPublished = asIso(result.published);
      extractorImage = result.image ?? null;
      extractorDek = result.description ?? null;
    }
  } catch {
    // article-extractor throws on some malformed pages; the meta/LD path
    // below is the fallback, which is exactly why it exists.
  }

  const title =
    (typeof primary['headline'] === 'string' ? primary['headline'] : null) ??
    extractorTitle ??
    metaContent(html, ['og:title', 'twitter:title']) ??
    /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ??
    '';

  const dek =
    extractorDek ??
    (typeof primary['description'] === 'string' ? primary['description'] : null) ??
    metaContent(html, ['og:description', 'description']);

  // Prefer the extractor's body; fall back to JSON-LD articleBody.
  const ldBody = typeof primary['articleBody'] === 'string' ? htmlToText(primary['articleBody']) : '';
  const bodyText = extractorBody.length >= ldBody.length ? extractorBody : ldBody;

  const authors = namesFrom(primary['author']).length
    ? namesFrom(primary['author'])
    : extractorAuthor
      ? [extractorAuthor]
      : namesFrom(metaContent(html, ['article:author', 'author']));

  const publishedAt =
    asIso(primary['datePublished']) ??
    extractorPublished ??
    asIso(metaContent(html, ['article:published_time', 'datePublished', 'pubdate']));

  const modifiedAt =
    asIso(primary['dateModified']) ??
    asIso(metaContent(html, ['article:modified_time', 'dateModified']));

  const lang =
    /<html[^>]+lang=["']([a-zA-Z]{2})/i.exec(html)?.[1]?.toLowerCase() ??
    (typeof primary['inLanguage'] === 'string' ? primary['inLanguage'].slice(0, 2).toLowerCase() : null);

  const leadImage = extractorImage ?? metaContent(html, ['og:image', 'twitter:image']);
  const images: Extracted['images'] = leadImage
    ? [{ url: new URL(leadImage, url).toString(), role: 'lead', alt: metaContent(html, ['og:image:alt']) }]
    : [];

  const wordCount = bodyText.split(/\s+/).filter(Boolean).length;

  /**
   * A paywall is a SHORT body plus evidence of a wall - not merely a short
   * body. Plenty of legitimate wire briefs run under 120 words, and marking
   * those 'partial' would tell Data Processing to discount real reporting.
   *
   * Two ways to qualify:
   *   - short body AND paywall markup on the page, or
   *   - a body so short it cannot be the whole article (truncation).
   */
  const hasPaywallMarkup =
    /paywall|piano-|tp-modal|subscriber-only|regwall|metered/i.test(html) ||
    /(subscribe to continue|abonează-te pentru a citi|articol pentru abonați)/i.test(html);
  const isPaywalled =
    (wordCount < PAYWALL_WORD_FLOOR && hasPaywallMarkup) || (wordCount > 0 && wordCount < 40);

  const isOpinion =
    /\/(opinion|opinie|editorial|comment|columns?)\//i.test(url) ||
    /opinion/i.test(String(primary['@type'] ?? '')) ||
    /^(opinion|opinie|editorial)[:|\s-]/i.test(title);

  // Confidence is a blunt instrument on purpose: it exists so a consumer can
  // filter, and so a bad extractor run is visible in the data rather than
  // silently producing an empty body_text.
  let confidence = 0;
  if (title) confidence += 0.25;
  if (publishedAt) confidence += 0.25;
  if (wordCount >= PAYWALL_WORD_FLOOR) confidence += 0.35;
  else if (wordCount > 0) confidence += 0.1;
  if (ld.length > 0) confidence += 0.1;
  if (authors.length > 0) confidence += 0.05;

  return {
    title,
    dek,
    bodyText,
    authors,
    publishedAt,
    modifiedAt,
    lang,
    confidence: Math.min(1, Number(confidence.toFixed(2))),
    isPaywalled,
    isOpinion,
    images,
  };
}
