/**
 * Stage 08 - media.
 *
 * Content-addressed by sha256 of the bytes, so the same promo photo across
 * 30 syndicated copies is stored once and a backfill re-run downloads
 * nothing new.
 *
 * Skips what is not an article image: SVGs, and anything under ~10KB, which
 * at news-site dimensions is a tracking pixel, a logo or a share icon.
 */
import sharp from 'sharp';

import { writeMedia } from '../store.js';
import type { ArticleImage } from '../schema.js';

const MIN_BYTES = 10 * 1024;
const MAX_EDGE = 1600; // cap dimensions; nobody needs a 6000px press photo
const MAX_PER_ARTICLE = 4;

const EXT_BY_FORMAT: Record<string, string> = {
  jpeg: '.jpg', jpg: '.jpg', png: '.png', webp: '.webp', avif: '.avif', gif: '.gif',
};

export async function downloadImages(
  candidates: { url: string; role: 'lead' | 'inline'; alt: string | null }[],
  sourceName: string,
): Promise<ArticleImage[]> {
  const out: ArticleImage[] = [];

  for (const candidate of candidates.slice(0, MAX_PER_ARTICLE)) {
    if (/\.svg($|\?)/i.test(candidate.url)) continue;

    try {
      const res = await fetch(candidate.url, {
        headers: { 'user-agent': process.env.FETCH_USER_AGENT ?? 'BrandFitBot/0.1' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) continue;

      const original = Buffer.from(await res.arrayBuffer());
      if (original.byteLength < MIN_BYTES) continue; // tracking pixel or logo

      const probe = sharp(original);
      const meta = await probe.metadata();
      if (!meta.format || !meta.width || !meta.height) continue;
      if (meta.format === 'svg') continue;

      const needsResize = Math.max(meta.width, meta.height) > MAX_EDGE;
      const bytes = needsResize
        ? await probe.resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside' }).toBuffer()
        : original;

      const final = await sharp(bytes).metadata();
      const ext = EXT_BY_FORMAT[final.format ?? meta.format] ?? '.bin';

      const written = await writeMedia(bytes, ext, {
        mime: `image/${final.format ?? meta.format}`,
        width: final.width ?? meta.width,
        height: final.height ?? meta.height,
        source_url: candidate.url,
        credit: sourceName,
        alt: candidate.alt,
      });

      out.push({
        media_id: written.mediaId,
        role: candidate.role,
        path: written.path,
        mime: `image/${final.format ?? meta.format}`,
        width: final.width ?? meta.width,
        height: final.height ?? meta.height,
        bytes: bytes.byteLength,
        alt: candidate.alt,
        credit: sourceName,
        source_url: candidate.url,
      });
    } catch {
      // A missing image must never fail an article. The text is the signal.
      continue;
    }
  }

  return out;
}
