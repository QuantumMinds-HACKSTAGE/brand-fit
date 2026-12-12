# Extragerea dosarului per clip

Pasul LLM din `doc/05-dosar-influencer.md` și `doc/prompts/extragere-dosar.md`, rulat de mulți agenți mici în paralel, peste transcrierile care există deja. Rezultatul: câte un `DossierDiff` validat per clip, plus un card al clipului pentru căutarea din `doc/14`. Colegii doar le încarcă și le unesc.

Patru fișiere:

- `process_queue.py`: coada, pe computebox (`/srv/brandfit/repo-tools/process/`). Doar biblioteca standard.
- `batch.py`: clientul, pe mașina unde rulează agenții. Cere cheia `~/.ssh/brandfit`.
- `PROMPT.md`: instrucțiunile unui agent, fără locuri de completat.
- `criteria.json`: config-ul criteriilor, derivat din `doc/04-criterii.md`, pentru că `apps/api/src/config/criteria.yaml` nu există încă. Stă lângă `process_queue.py` și pe computebox.

## Cum se pornește un agent

```bash
python tools/process/batch.py prompt dos-07 --model claude-haiku-5-5 -n 20 > dos-07.md
```

Fișierul conține promptul întreg, cu comanda `fetch` a agentului scrisă literal la sfârșit. Agentul primește doar: „Citește fișierul `dos-07.md` și urmează-l”. Fiecare agent are alt nume. Ce rulează el:

```bash
python tools/process/batch.py fetch dos-07 --model claude-haiku-5-5 -n 20   # ia un lot
python tools/process/batch.py submit "<folderul lotului>"                   # trimite results.json
```

`fetch` scrie în `C:\Users\<tu>\brandfit-dl\process\<lot>\`: `clips.txt` (clipurile, în forma șablonului din prompt, cu rândurile rupte), `results.json` (de completat) și `batch.json` (aceleași date, pentru scripturi). Tipărește comanda `submit` exactă. `submit` primește doar folderul.

```bash
python tools/process/batch.py status      # acoperirea pe treceri și pe conturi, pe agenți, motivele de respingere
python tools/process/batch.py finalize    # add/reinforce, fișierele finale, rezumatele, cards.jsonl
```

`finalize` se poate rula oricând și de oricâte ori; recalculează tot și rescrie doar ce s-a schimbat.

## Ordinea în care se dau clipurile

Două treceri. Trecerea 1 sunt cele mai noi 150 de clipuri ale fiecărui cont (3.712 în total), ca cele două conturi foarte mari să nu le acopere pe celelalte. Trecerea 2 este tot restul și se dă doar când trecerea 1 nu mai are nimic de procesat și nimic care așteaptă transcriere (sau cu `fetch ... --pass 2`). În fiecare trecere: cele mai noi clipuri întâi, pe rând la toate conturile. Un clip intră în coadă când are fișier de transcriere, chiar cu `text` gol.

Un lot are cel mult 20 de clipuri și circa 45.000 de caractere de text, deci unele loturi au mai puține clipuri. Un lot netrimis în 30 de minute e considerat abandonat și clipurile lui se dau următorului.

## Ce diferă față de documente

1. **Fără ordine cronologică și fără fișa curentă.** Fiecare clip e citit separat, iar agentul nu scrie `action`. `finalize` îl pune în ordinea datei, per cont: `add` la primul clip care arată un element al unui criteriu, `reinforce` la următoarele. La criteriile text, primul clip este `add`. `contradict` nu se produce. `action` e oricum informativ (`doc/02`): `value` se calculează din dovezi.
2. **Fără cadre.** Fiecare fișier are `frames_used: false`. `evidence_type: frame` apare doar pentru o detecție vizuală confirmată.
3. **Citatul e verificat.** Agentul dă `quote` și `quote_source` (`transcript`, `descriere`, `text_pe_clip`, `comentarii`, `sunet`, `detectii`, `eticheta_reclama`). Coada acceptă update-ul doar dacă citatul se găsește literă cu literă în acea sursă a clipului (după normalizarea spațiilor și a ghilimelelor). În fișierul final, `quote` are forma din contract: `transcript: „...” (sec. 28)`. Secunda este începutul segmentului Whisper, iar segmentele au circa 30 de secunde.
4. **Nume unitare.** Agentul vede elementele deja scrise pentru același cont și brandurile deja întâlnite, doar ca să le scrie la fel. `finalize` unește variantele care diferă doar prin majuscule, diacritice, spații sau punctuație și alege scrierea cea mai frecventă, aceeași pentru toate conturile. Perechile doar asemănătoare („Lidl” și „Lidl Plus”) nu se unesc: sunt listate în `summary/near_duplicates.json` pentru un om.

Reguli în plus față de merger, aplicate la `submit`: o dovadă din comentarii e mereu `ambiguu` (în afară de `reactia_audientei`); `reclama_marcata` doar la `colaborari_comerciale` și doar dacă clipul are eticheta TikTok, un cod promoțional sau un cuvânt de tip `#ad`, „parteneriat”, „cod”; un nume de persoană trebuie să apară în citatul lui.

Prima trimitere a unui lot care are intrări respinse nu scrie nimic și le întoarce agentului cu motivul. A doua e finală: ce trece se scrie, ce nu trece se notează în jurnal cu un cod (`quote_not_in_source`, `unknown_criterion`, `computed_criterion`, `invalid_evidence_type`, `missing_quote` și altele).

## Ce rămâne pe computebox

| Cale (sub `/srv/brandfit/`) | Conținut |
| --- | --- |
| `dossier_diffs/tiktok/<handle>/<id>.json` | dovezile clipului, fără `action`, cu `quote_source`, `quote_sec`, `model`, `agent`, `prompt_version`, `frames_used`, `pass`. Existența fișierului înseamnă „procesat”; `updates: []` înseamnă „procesat, nimic găsit” |
| `dossier_diffs/final/tiktok/<handle>/<id>.json` | `DossierDiff`, exact contractul din `doc/02`: `video_id` și `updates` cu cele șase câmpuri |
| `dossier_diffs/final/index.jsonl` | un rând per clip, în ordinea în care trebuie aplicate (cont, apoi dată): `posted_at`, `model`, `agent`, `prompt_version`, `frames_used` |
| `dossier_diffs/final/rejects.jsonl` | rânduri de forma `ingest_rejects` (etapa `dossier`), fără text din clip |
| `dossier_diffs/summary/tiktok/<handle>.md` și `.json` | per criteriu: elementele cu numărul de clipuri, tipurile de dovadă, primul și ultimul clip |
| `dossier_diffs/summary/overview.md` | starea pe conturi, temele de pe carduri, elementele aproape identice |
| `dossier_diffs/summary/review_flags.jsonl` | rânduri în care apar cuvinte legate de atribute personale, de citit de un om |
| `clip_cards/tiktok/<handle>/<id>.json` | cardul clipului |
| `clip_cards/cards.jsonl` | toate cardurile, cu numele brandurilor ca în diff-uri și cu `search_text` |
| `log/dossier_diffs.jsonl` | jurnal, doar adăugare: `diff` (un rând per clip scris), `reject` (o intrare respinsă, cu motivul), `retry` (o trimitere întoarsă) |
| `tmp/process/` | loturile deschise, indexul de nume, lacătul |

## Cum le folosește merger-ul

1. Citește `final/index.jsonl` în ordine și, pentru fiecare rând, fișierul din `file`. Fișierul trece prin schema zod a `DossierDiff` fără nicio adaptare.
2. Pentru fiecare update adaugă dovada `{video_id, item, quote, evidence_type, posted_at}`, cu `posted_at` din index, apoi calculează `value` și `confidence` ca în `doc/05`. Unicitatea pe `(video_id, item)` e deja respectată în fiecare criteriu.
3. Pune `videos.processed_at` din `processed_at`. Un clip fără rând în index nu a fost procesat.
4. `final/rejects.jsonl` se încarcă direct în `ingest_rejects`.
5. `frames_used: false` spune că un clip merită reprocesat când apar cadrele. Reprocesarea din `doc/05` (șterge dovezile clipului, apoi procesează din nou) rămâne valabilă.
6. `summary` per criteriu și descrierea profilului se generează în aplicație, din dovezi, ca în `doc/05`; `summary/` de aici e doar pentru verificare cu ochiul.

## Cardul clipului

Aceeași citire a clipului produce și un card factual, pentru căutarea din `doc/14` (condițiile excluse dintr-un brief, verificarea de fond): `about` (o propoziție), `format` (listă închisă), `brands` (din update-urile `colaborari_comerciale`, cu `marked_ad`, `promo_code`, `product`), `people` (persoane numite în clip, cu citat), `tagged` (conturile taguite, din `details/`), `themes` (din lista de mai jos, fiecare cu citat verificat și `evidence_type`) și `themes_checked`. `themes: []` înseamnă „verificat, nimic găsit”.

Teme verificate: `alcool`, `tutun_vape`, `pariuri`, `droguri`, `violenta`, `continut_sexual`, `continut_politic`, `limbaj_vulgar`, `cascadorii_periculoase`, `afirmatii_medicale`, `afirmatii_financiare`, `continut_pentru_copii`, `controversa`.

`search_text` din `cards.jsonl` este cardul scris ca un clip din șablonul promptului de căutare (`--- id · data`, `descriere`, apoi rezumat, branduri, persoane, teme, cu citatele lor). Trei feluri de folosire:

- o condiție care se potrivește cu o temă sau cu un brand („fără alcool”, „promovează Pepsi”) se răspunde direct din carduri, fără LLM, cu citat și tip de dovadă pentru `condition_checks`;
- pentru o întrebare liberă, cardurile aleg clipurile care merită trimise întregi la căutare;
- sau se trimit cardurile în locul pachetelor, la o zecime din text.

Limita: cardul știe doar ce a fost întrebat când a fost scris. O întrebare din afara temelor, a brandurilor și a persoanelor se sprijină doar pe `about`, deci pentru ea căutarea pe transcript rămâne sursa sigură. Cardul descrie clipul, niciodată persoana.

## Reluări

- Un clip procesat nu se mai dă. Ca să fie reprocesat, mută-i fișierul din `dossier_diffs/tiktok/` în altă parte și rulează `fetch ... --ids <id>`.
- După o schimbare în `process_queue.py` sau `criteria.json`, copiază-le din nou în `repo-tools/process/`. La o schimbare de prompt, schimbă `PROMPT_VERSION` în `process_queue.py` și în antetul din `PROMPT.md`.

## Ce am văzut la probă (77 de clipuri din 46 de conturi, 12 decembrie)

Patru loturi: două citite de un model mare (40 de clipuri), două de `claude-haiku-5-5` (37). 346 de update-uri, 77 de carduri, 12 clipuri fără vorbire, 2 clipuri fără nimic de raportat. Nicio intrare respinsă și nicio trimitere întoarsă: toate citatele au fost copiate exact. Un lot a durat între 3,5 și 5 minute.
