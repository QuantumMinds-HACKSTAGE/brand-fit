<p align="center">
  <img src="banner.png" alt="brand-fit" width="100%">
</p>

<h3 align="center">Know what the brand will find, before the brand finds it.</h3>

<p align="center">
  Influencer vetting and campaign matching, built on what creators actually say and show in their clips.<br>
  Every claim links to the clip it came from.
</p>

<p align="center">
  <a href="https://brandfit.algoritmus.ro"><img alt="Live demo" src="https://img.shields.io/badge/Live%20demo-brandfit.algoritmus.ro-2F5BFF?style=for-the-badge"></a>
  <a href="docs/media/brand-fit.mp4"><img alt="Video" src="https://img.shields.io/badge/Video-60%20s-8B4DFF?style=for-the-badge"></a>
  <img alt="HACKSTAGE 2026" src="https://img.shields.io/badge/HACKSTAGE-Bucharest%202026-14213D?style=for-the-badge">
</p>

---

## Watch it

<p align="center">
  <a href="brand-fit.mp4">
    <img src="preview.gif" alt="brand-fit in 60 seconds: click to play the full video" width="85%">
  </a>
  <br>
  <sub>Click the preview to play the full 60-second video.</sub>
</p>

## In one minute

**The problem.** Influencer campaigns are still chosen on follower counts, gut feeling and screenshots. A creator posts dozens of clips a month and nobody watches them all. One clip with alcohol, betting or a competitor, or a recent collaboration with a controversial creator, can sink a campaign, and the brand usually finds out after the contract is signed.

**The solution.** brand-fit reads every clip: speech, what appears on screen, captions, comments, ad labels. It builds a profile for each creator in which every sentence links to its source clip, checks each creator against a brand's own exclusions, and looks at who they appear with. Each brief gets a ranking with an explanation you can open down to the clip.

**Who it is for.** The internal brand partnerships team at Global Records, which proposes creators from its roster to brands:

1. **Pre-vetted proposals.** Know before the brand what the brand will find.
2. **A protected roster.** Get alerted when a creator enters a risky association.
3. **The right match.** The right creator for the right brand, so fewer campaigns fail.

> **Pe scurt (RO).** brand-fit citește clipurile TikTok ale influencerilor, construiește un profil în care fiecare afirmație are clipul-sursă, verifică fiecare creator după ce exclude brandul și după cu cine apare, și dă un clasament explicat pentru fiecare campanie. Construit în 24 de ore la HACKSTAGE, pentru echipa de partnerships a Global Records.

## For the jury: a 2-minute tour

Everything below runs on real data at **[brandfit.algoritmus.ro](https://brandfit.algoritmus.ro)**.

| # | Open | What to look at |
| --- | --- | --- |
| 1 | [Influencers](https://brandfit.algoritmus.ro/) | 100 tracked creators. Filter by what was found in their clips |
| 2 | [A creator's page](https://brandfit.algoritmus.ro/influencer/31) | Numbers against the other 99 creators, every clip with its signals, background check, profile, dossier |
| 3 | [Ask a question](https://brandfit.algoritmus.ro/influencer/31) | At the bottom of the page, try „Are tente politice?”: the question is reframed to content, never to the person |
| 4 | [A single clip](https://brandfit.algoritmus.ro/video/7698374203489242390) | The exact quote and second behind a signal, the transcript with the passage highlighted |
| 5 | [A campaign](https://brandfit.algoritmus.ro/campaigns/12) | A real brief, the proposed team, the ranking. Click „De ce?” on any row |
| 6 | [The campaign graph](https://brandfit.algoritmus.ro/campaigns/12/graf?team=1&candidati=1) | Who appears with whom, and which links cost points |
| 7 | [Press](https://brandfit.algoritmus.ro/presa) | Tone of press coverage, with every article linked |

---

## Features

### 1. Influencer gallery
All tracked creators at a glance, with filters by signal category (alcohol, betting, politics, promotion and more), sorting and a table view.

<img src="01-influencers.png" alt="Influencer gallery" width="100%">

### 2. Creator overview
Followers, median views, engagement and posting rate, each placed against the other creators. The views chart marks every clip by what was found in it: confirmed, to verify, or nothing found.

<img src="02-creator-overview.png" alt="Creator overview" width="100%">

### 3. Every clip, read in full
Clips are listed most-flagged first. A red flag means confirmed or quoted exactly; a question mark means an automatic match that a person should check. The side panel counts signals by category and shows who the creator is linked to.

<img src="03-clips-and-signals.png" alt="Clips and signals" width="100%">

### 4. Background check
Run on every new account, independent of any campaign. It searches all clips for standard signals and the team's own questions. Not found is written as not found, never as „safe”.

<img src="04-background-check.png" alt="Background check" width="100%">

### 5. Profile with sources
How the creator talks, what they post about, formats, brands promoted, audience reaction, music and language. Every line is backed by the clips it came from.

<img src="05-profile.png" alt="Creator profile" width="100%">

### 6. Dossier
One structured entry per criterion, with confidence, plus metrics computed in code. Where there is no evidence, it says so: „Nu sunt informații despre…”.

<img src="06-dossier.png" alt="Dossier" width="100%">

### 7. Ask anything, without profiling the person
Free-form questions about a creator's clips. Questions about beliefs are reframed into questions about content; questions about orientation, health, ethnicity or age are declined. The interface always shows what was actually searched.

<img src="07-search-reframed.png" alt="Search reframed to content" width="100%">

### 8. Clip page: the evidence
The video, the signal with its exact quote and time range, and a timeline to jump straight to it.

<img src="08-clip-signal.png" alt="Clip signal" width="100%">

The full transcript, with the quoted sentence highlighted:

<img src="09-clip-transcript.png" alt="Clip transcript" width="100%">

### 9. Campaigns from a brand brief
A brand writes what it wants and what it excludes („alcohol”, „fast-food”, „promoted MyProtein in the last 60 days”). Each brand brings its own exclusions; there is no fixed blacklist.

<img src="/10-campaigns.png" alt="Campaigns" width="100%">

### 10. Proposed team and ranking
The best group for the brief, with the parsed brief alongside so a person can correct what the system understood.

<img src="/11-campaign-team.png" alt="Proposed team" width="100%">

Every score opens into its parts: match with the brief, what the brief excludes, the cost of risky links, and the clips behind each one.

<img src="/12-score-explained.png" alt="Score explained" width="100%">

### 11. Relationship graph
Links come only from real mentions and appearances together, never from a shared trending sound. A creator who criticises someone is not linked to them. Orange edges connect the proposed team; red edges are the ones that lower a score.

<img src="/13-campaign-graph.png" alt="Campaign graph" width="100%">

### 12. Press tone
Tone of Romanian press coverage, from 1 to 10 (5.5 = neutral), only from stories where the creator is the subject and only from 3 stories up. It is the tone of the words, not a verdict, and every article links to its source.

<img src=" /14-press.png" alt="Press tone" width="100%">

### 13. Monitoring and alerts
All accounts are re-checked automatically once a week and on demand; numbers refresh hourly. New findings arrive live in the Activity panel (the bell), each with the clip that triggered it.

### 14. Built for the phone too
Below 768 px the layout changes rather than shrinks.

<p align="center"><img src="/15-mobile.png" alt="Mobile view" width="320"></p>

---

## How it works

```mermaid
flowchart LR
  A[TikTok clips + metadata] --> B[Speech to text]
  A --> C[Visual detection in frames]
  A --> D[Comments, stats, ad labels]
  B --> E[One package per clip]
  C --> E
  D --> E
  E --> F[AI: facts with exact quotes]
  F --> G[(Postgres)]
  G --> H[Dossier, background check, graph, scoring]
  I[Brand brief] --> H
  H --> J[GraphQL API] --> K[Website]
  H --> L[Alerts + weekly report]
```

**The core rule:** the AI extracts evidence and writes text; every number (scores, weights, confidence, metrics) is computed in code. A fact without an exact quote is rejected before it reaches the database.

### The score

```
score = fit × (1 − own risk) × (1 − λ × penalty from risky links)
```

| Part | Meaning |
| --- | --- |
| **fit** | How well the profile matches what the brief asks for |
| **own risk** | What the brief excludes, found in the creator's own clips, weighted by evidence confidence |
| **penalty** | Links to risky creators. A link counts by how recent the last clip together is: today 1.0, 60 days ago 0.5, 120 days ago 0.25 |
| **λ** | The brand's sensitivity: low for gaming, high for children's products or banking |

A hard exclusion removes a creator only with verified evidence; an unconfirmed keyword only lowers the score by its confidence.

---

## Built on real data

The live site shows **100 creators and 9,352 clips read**. Collection, as of 13 December 2026 at 04:43:

| | |
| --- | --- |
| TikTok posts downloaded and transcribed | 8,637 (8,287 videos, 350 photo posts) |
| Visual candidates reviewed | 2,915, every one with a verdict: 479 confirmed, 2,436 rejected |
| Facts extracted, each with an exact quote | 24,452 |
| Cost of data collection | Zero: no paid APIs, no platform accounts |

Only confirmed visual detections are shown. Unverified keyword matches are always labelled „de verificat”.

## Trust and privacy, by design

1. **Every claim has a source clip.** No evidence means „Nu sunt informații despre X”.
2. **Uncertain is shown as uncertain.** A false accusation about a real person is worse than a missed signal.
3. **Nothing is inferred about the person:** no religion, sexual orientation, health, political beliefs, ethnicity or age.
4. **No facial recognition.** People are linked only through tags, mentions or names spoken in the clip.
5. **Fans stay anonymous.** Comments are used only in aggregate.
6. **Names are never guessed.** A legal name appears only when a person has confirmed it from public sources.

---

## Tech stack

| Part | Choice |
| --- | --- |
| Website | Next.js, TypeScript, Tailwind, Cytoscape.js |
| API | GraphQL (Mercurius on Fastify), live alerts via subscriptions |
| Data | Postgres 16 with Drizzle; graph in memory with graphology |
| AI | Anthropic Claude: Haiku 5.5 and Fable 5.2 for labelling, plus a rules-based path for low-cost clips |
| Collection | yt-dlp, own scrapers for stats, comments and ad labels, Whisper large-v3, a visual detector (SigLIP + OCR) |
| Infrastructure | Hetzner, Docker Compose |

## Repository layout

```
apps/web          Next.js website
apps/api          GraphQL API, services, prompts, criteria config
packages/shared   GraphQL schema, codegen, zod schemas
tools/            Python data tools: download, stats, transcribe, detect, interactions
doc/              Full design documentation (Romanian), start with doc/README.md
```

## Run it locally

```bash
pnpm install
docker compose -f infra/docker-compose.dev.yml up -d   # Postgres
pnpm codegen
pnpm dev                                              # website + API
```

## Limitations, stated honestly

1. TikTok only for now.
2. No audience age or gender: that needs official platform access. Language and market are estimated from comments.
3. Automatic visual detection is weak on small objects, so only reviewed detections are shown.
4. Extraction accuracy has not yet been measured on a hand-labelled set.

## What comes next

1. Official data access through TikTok and Meta partner programmes.
2. Instagram, YouTube and Spotify, with one profile per person.
3. A risk module for artists booked for Beach, Please!.
4. A talent radar for fast-growing creators using Global Records tracks.
5. Estimated reach and price per creator for a campaign.

---

<p align="center">
  Built in 24 hours at <b>HACKSTAGE 2026</b>, Bucharest, by Andrei, David, Vlad and Costi.<br>
  <a href="https://brandfit.algoritmus.ro">brandfit.algoritmus.ro</a>
</p>
