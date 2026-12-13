// Fișierele binare, pe lângă GraphQL: /media/avatar/<handle>, /media/cover/<id>, /media/frame/<id>/<detecție>, /media/video/<id>.
//
// Pe computebox se citesc direct din DATA_ROOT. Pe laptop vin de acolo prin ssh: câteva procese ssh rămân deschise și rulează
// un cititor mic (python, doar citire, trimis ca argument), deci nu se deschide niciun port și nu se instalează nimic pe server.
// Pozele se păstrează în .data/media/; clipurile se cer pe bucăți (Range), fără copie locală.
// Adresele primesc doar id-uri; căile se construiesc aici, din conturile și clipurile cunoscute.

import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { open, rename, stat, unlink } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { framePath } from "./clips";
import { DATA_DIR } from "./paths";
import { db, influencerById, videoById } from "./store";

const ROOT = process.env.BOX_ROOT ?? "/srv/brandfit";
const LOCAL = existsSync(join(ROOT, "videos"));
const HOST = process.env.BOX_HOST ?? "root@195.201.29.65";
const KEY = process.env.BOX_KEY;
const CACHE = join(DATA_DIR, "media");

/** O bucată dintr-un fișier; size = mărimea întregului fișier, -1 dacă lipsește. */
interface Chunk {
  size: number;
  body: Buffer;
}

/** Convertirea pentru browserele fără HEVC: mică, H.264, cu începutul la începutul fișierului. */
const H264 = ["-vf", "scale=480:-2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "27", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "64k"];

// Cerere: o linie JSON [cale, început, lungime] (lungime 0 = tot) sau [cale, "h264", 0].
// Răspuns: 16 octeți (mărimea fișierului, lungimea conținutului), apoi conținutul.
const READER = `
import sys, json, os, struct, subprocess, tempfile
out = sys.stdout.buffer
for line in sys.stdin:
    path, off, n = json.loads(line)
    try:
        if off == "h264":
            with tempfile.NamedTemporaryFile(suffix=".mp4") as t:
                r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", path] + ${JSON.stringify(H264)} + ["-movflags", "+faststart", t.name], stdin=subprocess.DEVNULL)
                with open(t.name, "rb") as f: body = f.read()
            size = len(body) if r.returncode == 0 and body else -1
            if size < 0: body = b""
        else:
            size = os.path.getsize(path)
            with open(path, "rb") as f:
                f.seek(off)
                body = f.read(n if n > 0 else -1)
    except OSError:
        size, body = -1, b""
    out.write(struct.pack(">qq", size, len(body)))
    out.write(body)
    out.flush()
`;

type ReadRequest = [path: string, offset: number | "h264", length: number];

/** Un proces ssh care răspunde la cereri pe rând. Pornește la prima cerere și repornește dacă legătura cade. */
class Reader {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private waiting: { resolve: (c: Chunk) => void; reject: (e: Error) => void }[] = [];
  private parts: Buffer[] = [];
  private have = 0;

  get load() {
    return this.waiting.length;
  }

  private start() {
    const code = Buffer.from(READER).toString("base64");
    const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=20", ...(KEY ? ["-i", KEY] : []), HOST];
    const p = spawn("ssh", [...args, `python3 -uc "import base64;exec(base64.b64decode('${code}'))"`], { windowsHide: true });
    let err = "";
    p.stdout.on("data", (d: Buffer) => {
      this.parts.push(d);
      this.have += d.length;
      this.drain();
    });
    p.stderr.on("data", (d: Buffer) => (err = (err + d.toString()).slice(-400)));
    p.stdin.on("error", () => {});
    const fail = (why: string) => {
      if (this.proc !== p) return;
      this.proc = null;
      this.parts = [];
      this.have = 0;
      for (const w of this.waiting.splice(0)) w.reject(new Error(`legătura cu ${HOST} a căzut: ${why}`));
    };
    p.on("error", (e) => fail(e.message));
    p.on("close", () => fail(err.trim() || "închisă"));
    this.proc = p;
  }

  private drain() {
    while (this.have >= 16) {
      // antetul poate fi împărțit între două bucăți
      if (this.parts[0].length < 16) this.parts = [Buffer.concat(this.parts)];
      const size = Number(this.parts[0].readBigInt64BE(0));
      const length = Number(this.parts[0].readBigInt64BE(8));
      if (this.have < 16 + length) return;
      const all = Buffer.concat(this.parts);
      this.parts = all.length > 16 + length ? [all.subarray(16 + length)] : [];
      this.have -= 16 + length;
      this.waiting.shift()?.resolve({ size, body: all.subarray(16, 16 + length) });
    }
  }

  read(req: ReadRequest): Promise<Chunk> {
    if (!this.proc) this.start();
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject });
      this.proc!.stdin.write(`${JSON.stringify(req)}\n`);
    });
  }
}

// clipurile au legăturile lor, ca un clip mare să nu țină în loc coperțile
const imageReaders = [new Reader(), new Reader(), new Reader()];
const videoReaders = [new Reader(), new Reader()];
const convertReader = [new Reader()];
const least = (pool: Reader[]) => pool.reduce((a, b) => (b.load < a.load ? b : a));

async function readLocal(path: string, offset: number, length: number): Promise<Chunk> {
  try {
    const { size } = await stat(path);
    const body = Buffer.alloc(Math.max(0, Math.min(length || size, size - offset)));
    const f = await open(path);
    await f.read(body, 0, body.length, offset).finally(() => f.close());
    return { size, body };
  } catch {
    return { size: -1, body: Buffer.alloc(0) };
  }
}

const read = (rel: string, pool: Reader[], offset = 0, length = 0) => (LOCAL ? readLocal(`${ROOT}/${rel}`, offset, length) : least(pool).read([`${ROOT}/${rel}`, offset, length]));

const inflight = new Map<string, Promise<Buffer | null>>();

/** Un fișier întreg, păstrat local după prima citire. */
function cached(name: string, load: () => Promise<Chunk>): Promise<Buffer | null> {
  const file = join(CACHE, name);
  if (existsSync(file)) return Promise.resolve(readFileSync(file));
  let p = inflight.get(name);
  if (!p) {
    p = load()
      .then(({ size, body }) => {
        if (size < 0) return null;
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(`${file}.part`, body);
        renameSync(`${file}.part`, file);
        return body;
      })
      .finally(() => inflight.delete(name));
    inflight.set(name, p);
  }
  return p;
}

// pe computebox fișierul e deja pe disc, nu are rost o copie
const image = (rel: string) => (LOCAL ? readLocal(`${ROOT}/${rel}`, 0, 0).then((c) => (c.size < 0 ? null : c.body)) : cached(rel, () => read(rel, imageReaders)));

/**
 * Varianta H.264, făcută pe computebox la prima cerere și păstrată în .data/media/h264. O singură conversie odată, cu
 * prioritate mică, și o coadă scurtă: site-ul public nu trebuie să ocupe mașina pe care rulează procesarea.
 */
const MAX_QUEUE = 12;
const converting = new Map<string, Promise<string | null>>();
let lastConversion: Promise<unknown> = Promise.resolve();
function convertLocal(rel: string, id: string): Promise<string | null> {
  const file = join(CACHE, "h264", `${id}.mp4`);
  if (existsSync(file)) return Promise.resolve(file);
  const running = converting.get(id);
  if (running) return running;
  if (converting.size >= MAX_QUEUE) return Promise.reject(new Error("prea multe conversii în așteptare"));
  const run = async () => {
    mkdirSync(dirname(file), { recursive: true });
    const part = `${file}.part.mp4`;
    const ok = await new Promise<boolean>((resolve) =>
      execFile("nice", ["-n", "15", "ffmpeg", "-v", "error", "-y", "-threads", "4", "-i", `${ROOT}/${rel}`, ...H264, "-movflags", "+faststart", part], { timeout: 180_000 }, (e) => resolve(!e)),
    );
    if (ok) await rename(part, file);
    else await unlink(part).catch(() => {});
    return ok ? file : null;
  };
  const p = lastConversion.then(run).finally(() => converting.delete(id));
  lastConversion = p.catch(() => {});
  converting.set(id, p);
  return p;
}

/** Cât trimitem odată dintr-un clip; browserul cere singur continuarea. */
const CHUNK = 2 * 1024 * 1024;

function parseRange(header: string | undefined): { from: number; length: number } {
  const m = /^bytes=(\d+)-(\d*)$/.exec(header ?? "");
  const from = m ? Number(m[1]) : 0;
  // minimum 1: pentru cititor, lungimea 0 înseamnă tot fișierul
  return { from, length: m?.[2] ? Math.max(1, Math.min(Number(m[2]) - from + 1, CHUNK)) : CHUNK };
}

/** Răspunde la /media/…; 404 pentru orice cont, clip sau cadru necunoscut. */
export async function serveMedia(url: URL, rangeHeader: string | undefined, res: ServerResponse, cors: Record<string, string>): Promise<void> {
  const end = (code: number, headers: Record<string, string | number> = {}, body?: Buffer) => void res.writeHead(code, { ...cors, ...headers }).end(body);
  const jpeg = (b: Buffer | null) => (b ? end(200, { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" }, b) : end(404));
  try {
    const [, , kind, id = "", sub = ""] = url.pathname.split("/").map(decodeURIComponent);
    if (kind === "avatar") {
      const i = db.influencers.find((x) => x.handle === id);
      if (i) return jpeg(await image(`avatars/${i.platform}/${i.handle}.jpg`));
      // conturi neurmărite care apar în graf: poza există doar dacă a fost descărcată (tools/media); numele e verificat strict
      return jpeg(/^[a-z0-9_][a-z0-9_.]{0,39}$/i.test(id) && !id.includes("..") ? await image(`avatars/tiktok/${id}.jpg`) : null);
    }
    const v = videoById(id);
    const i = v && influencerById(v.influencer_id);
    if (!v || !i) return end(404);
    const base = `${v.platform}/${i.handle}/${v.id}`;
    if (kind === "cover") return jpeg(await image(`covers/${base}.jpg`));
    if (kind === "frame") {
      const frame = framePath(v.id, sub);
      return jpeg(frame ? await image(frame) : null);
    }
    if (kind !== "video") return end(404);

    const { from, length } = parseRange(rangeHeader);
    let chunk: Chunk;
    if (url.searchParams.has("h264") && LOCAL) {
      const file = await convertLocal(`videos/${base}.mp4`, v.id);
      chunk = file ? await readLocal(file, from, length) : { size: -1, body: Buffer.alloc(0) };
    } else if (url.searchParams.has("h264")) {
      const all = await cached(`h264/${v.id}.mp4`, () => least(convertReader).read([`${ROOT}/videos/${base}.mp4`, "h264", 0]));
      chunk = all ? { size: all.length, body: all.subarray(from, from + length) } : { size: -1, body: Buffer.alloc(0) };
    } else chunk = await read(`videos/${base}.mp4`, videoReaders, from, length);
    if (chunk.size < 0) return end(404);
    if (from >= chunk.size) return end(416, { "content-range": `bytes */${chunk.size}` });
    end(
      206,
      {
        "content-type": "video/mp4",
        "accept-ranges": "bytes",
        "content-length": chunk.body.length,
        "content-range": `bytes ${from}-${from + chunk.body.length - 1}/${chunk.size}`,
        "cache-control": "private, max-age=3600",
      },
      chunk.body,
    );
  } catch (e) {
    console.error(`[media] ${url.pathname}: ${(e as Error).message}`);
    end(502);
  }
}
