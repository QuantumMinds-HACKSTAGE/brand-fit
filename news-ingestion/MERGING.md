# Cum se rezolvă conflictele în `news-ingestion/`

Scris pentru colegi **și pentru agenții lor** (Claude Code, Cursor etc.) care dau
merge pe `main` și nimeresc un conflict în folderul acesta.

Regula scurtă: **dacă conflictul e în `news-ingestion/`, al nostru e cel care
știe ce voia să facă — dar aproape toate fișierele de aici se rezolvă păstrând
ambele părți.** Mai jos e rețeta exactă, pe fișier.

---

## 0. Înainte de orice

```bash
git pull                       # mereu, înainte să începi
cd news-ingestion && npm install
```

După **orice** rezolvare de conflict în folderul acesta, rulează astea două.
Dacă nu trec amândouă, conflictul nu e rezolvat, indiferent ce zice `git`:

```bash
npm run typecheck              # tsc --noEmit
npm run validate               # config + poarta de domenii + 4 fixtures
```

`npm run validate` e testul de acceptanță al contractului. Dacă scrie
`Phase 1 contract holds`, poți face commit. Dacă scrie
`The contract is broken - do not commit`, nu face commit — citește ce linie a
picat, e scrisă pe românește-tehnic și spune exact ce nu se potrivește.

---

## 1. Ce deține modulul ăsta

Tot ce e sub `news-ingestion/`. Nimeni din afara echipei de date nu are motiv
să editeze fișierele de aici, așa că dacă vezi un conflict înseamnă de obicei
că **două mașini ale noastre** au lucrat în paralel.

În afara folderului am atins **un singur fișier**:

| Fișier | Ce am făcut |
| --- | --- |
| `README.md` (rădăcină) | am adăugat lista de module, diagrama de flux și linkul către `news-ingestion/README.md` |
| `doc/decizii.md` | o linie (2026-12-12): nota de ton din presă și „Șterge știrile” care mută, nu șterge |

Dacă ai conflict în `README.md` din rădăcină: **păstrează ambele** secțiuni.
Nu e cod, nu se stricăn imic.

Conflict în `doc/decizii.md`: **păstrează ambele** linii, cea mai nouă sus.

**Nu am atins deloc**: `apps/`, `packages/`, `tools/`, restul din `doc/`, `pnpm-lock.yaml`,
`package.json` din rădăcină. Un conflict acolo nu vine de la noi.

---

## 2. Rețete pe fișier

### `config/entities.yaml` — **nu împleti de mână, regenerează-l**

Fișierul ăsta e **generat** de `npm run roster` din
`tools/download/accounts.txt` — aceleași 48 de conturi pe care le descarcă
echipa de date. Dacă cele două liste se despart, modulul de știri și cel de
video construiesc dosare despre oameni diferiți.

La conflict:

1. rezolvă întâi `accounts.txt` (păstrând ambele seturi de conturi — vezi mai jos);
2. la `entities.yaml` ia versiunea care are mai multe nume corectate de mână
   (`confidence: confirmed`), nu împleti intrările linie cu linie;
3. `npm run roster` — adaugă conturile noi, păstrează ce era corectat;
4. `npm run roster -- --check` trebuie să spună `in sync`.

Ce se editează de mână și **supraviețuiește** regenerării: `display_name`,
`aliases`, `query_terms`, `requires_context`, `confidence`. Dacă cineva știe
numele sub care scrie presa despre o intrare `handle`, îl pune acolo și trece
`confidence` pe `confirmed`. Asta e o îmbunătățire, nu un conflict: păstreaz-o.

`confidence` e câmp real (nu comentariu, cum era la început):

| `confidence` | ce înseamnă |
| --- | --- |
| `confirmed` | numele e stabilit independent |
| `derived` | handle-ul e vizibil un nume complet, despărțit mecanic — **o deducție** |
| `handle` | poreclă; nu se poate deduce un nume de presă, deci nu va găsi nimic |

Numele verificate de oameni stau în `config/press-names.tsv` (scris de
`npm run names` sau din UI). La conflict pe fișierul ăsta **păstrează ambele
linii** pentru handle-uri diferite; pentru același handle, întreabă omul care
l-a scris - e o decizie despre identitatea unei persoane reale.

`requires_context` e completat **doar** la `handle`. Nu-l „uniformiza" pe toate
intrările: aplicat la nume reale a aruncat în tăcere articole corecte despre Selly.

### `tools/download/accounts.txt` și `config/sources.yaml` — **păstrează ambele**

Sunt liste. Două persoane care adaugă fiecare un creator sau o sursă produc un
conflict fals: ambele intrări sunt bune.

```yaml
<<<<<<< HEAD
  - id: selly
    ...
=======
  - id: dani-mocanu
    ...
>>>>>>> main
```

→ șterge cele trei linii de marcaj, **ține ambele blocuri**.

Două reguli de verificat după:

1. **`id` unic.** Dacă amândoi ați adăugat același creator cu `id` diferit
   (`tzanca` vs `tzanca-uraganu`), ține unul singur și **unește aliasurile**.
   `npm run validate` nu prinde duplicatele de persoană, doar de `id`.
2. **Un domeniu e revendicat de o singură sursă.** `sources.yaml` crapă explicit
   dacă două surse cer același domeniu — e intenționat, altfel nu se mai știe
   ce tier are un articol. Dacă se întâmplă, ține sursa cu `tier` mai mic.

UI-ul local (`npm run ui`) scrie în `entities.yaml` adăugând la final, păstrând
comentariile. Dacă două mașini au rulat UI-ul, conflictul e mereu la finalul
fișierului și mereu se rezolvă păstrând ambele. **Atenție:** o intrare adăugată
din UI se pierde la următoarea regenerare dacă persoana nu e și în
`accounts.txt`. Dacă vrei s-o păstrezi, adaug-o acolo.

UI-ul citește `entities.yaml` o singură dată, la pornire, și îl reîncarcă doar
când adaugi un creator din formular. Dacă editezi fișierul de mână, repornește
`npm run ui`, altfel vezi lista veche.

### `src/schema.ts` — **oprește-te și întreabă**

Singurul fișier din modul unde un conflict **nu** se rezolvă mecanic. E
contractul: Data Processing codează pe el.

- `SCHEMA_VERSION` în conflict (de ex. `2` vs `3`) → **nu alege tu**. Scrie pe
  grup. Cineva a schimbat forma datelor și cealaltă parte nu știe.
- Un câmp **nou opțional** adăugat de ambele părți → păstrează ambele, versiunea
  rămâne aceeași. Asta e regula scrisă în capul fișierului: *additive-optional =
  aceeași versiune*.
- Un câmp **redenumit, șters sau cu tip schimbat** → versiunea trebuie urcată
  **și** anunțată. Fără anunț, graficul și CAZIER-ul citesc câmpuri care nu mai
  există.

Istoric, ca să înțelegi ce vezi:

| Versiune | Ce a adus |
| --- | --- |
| 1 | contractul inițial |
| 2 | `relevance` pe articol + `prominence` / `is_primary` / `first_offset_ratio` pe mențiune — poarta de relevanță, vezi `CONTRACT-PROPOSAL.md` secțiunea 6 |

### `fixtures/articles/*.json` — **regenerează, nu repara de mână**

Sunt date de test care trebuie să respecte `schema.ts`. Dacă schema s-a
schimbat de ambele părți, nu împleti JSON-ul manual: ia versiunea de pe `main`,
aplică ce lipsește, apoi `npm run validate` până trece.

`fixtures/entities.yaml` e **roster-ul de test**, separat intenționat de
`config/entities.yaml`, ca fixtures-urile să treacă indiferent cine e pe lista
reală. Nu-l amesteca cu rosterul de producție.

### `src/pipeline/*.ts`, `src/adapters/*.ts` — merge normal

Cod obișnuit. Rezolvă ca orice conflict de cod. Două lucruri de știut:

- **`store.ts` e singurul care scrie pe disc.** Dacă un conflict te duce să
  scrii fișiere din altă parte, ai greșit direcția — toate scrierile trec prin
  `append()` / `atomic()`.
- **Constantele de calibrare au tabelul de măsurători în comentariu**
  (`CLUSTER_THRESHOLD`, `SIMHASH_PREFILTER` în `neardup.ts`, `POSITION_HORIZON`
  și `LEDE_HORIZON` în `match.ts`). Dacă rezolvarea cere să alegi între două
  valori, citește tabelul: e acolo tocmai ca să nu fie nevoie să ghicești.

- **Backfill-ul merge pe sitemap-uri, fără cheie de API** (`adapters/sitemap.ts`).
  Dacă un conflict readuce `NEWS_API_KEY` ca cerință, e versiunea veche — calea
  cu API a rămas doar opțională.
- **`atomic()` din `store.ts` serializează scrierile pe același fișier** și
  reîncearcă la `EPERM`/`EBUSY`. Pare cod în plus; pe Windows, fără el, două
  surse care termină deodată își strică reciproc checkpoint-ul. Nu-l simplifica.

### `package.json` (al modulului) — păstrează ambele

Conflict pe `scripts` sau `dependencies` → ține ambele intrări, apoi
`npm install`. Modulul n-are dependențe native, deci nu e nevoie de compilator
pe Windows; dacă apare `better-sqlite3` în conflict, **scoate-l** — folosim
`node:sqlite`, built-in în Node 26.

---

## 3. Ce arată ca un conflict și nu e

| Ce vezi | De ce | Ce faci |
| --- | --- | --- |
| `data/` apare modificat | e în `.gitignore`; sunt articole descărcate local | nimic, nu se comite |
| `data/index/seen.sqlite` diferă | **cache, se poate șterge** | `npm run reindex` îl reconstruiește din `articles/` |
| alt coleg n-are articolele tale | normal, `data/` e local pe fiecare mașină | `npm run backfill -- --days 60` |
| `.env` lipsește | e în `.gitignore`, pe bună dreptate | copiază `.env.example` în `.env` (nu mai e necesar pentru backfill) |
| `data/index/urls/*.jsonl` lipsesc sau sunt vechi | indexul de URL-uri din sitemap-uri, cache local | se reface singur la `npm run backfill`; `--refresh` îl forțează |
| UI-ul arată lista veche de creatori | serverul citește config-ul o singură dată, la pornire | oprește și repornește `npm run ui` |

Regula care face toate astea inofensive: **fișierele din `articles/` sunt
adevărul, SQLite e un cache pe care ai dreptul să-l ștergi.** Nu rezolva
niciodată un conflict umblând în `data/`.

---

## 4. Dacă nu ești sigur

Lasă conflictul nerezolvat și scrie pe grup. Modulul ăsta alimentează un profil
de risc despre oameni reali, cu nume și prenume — un merge rezolvat greșit nu
dă o eroare, dă un articol atribuit persoanei greșite. Ăsta e singurul fel de
bug de aici care ajunge în pitch.

Întrebările deschise pentru echipă sunt la finalul `CONTRACT-PROPOSAL.md`.

---

## 5. Brief-ul de presă (AI)

- `config/categories.yaml` - ponderi pe categorii de produse. La conflict,
  păstrează ambele modificări de ponderi dacă ating categorii diferite; apoi
  `npm run brief -- --rescore` (gratis, fără API).
- `data/briefs/` e în `data/`, deci local și ne-comis, ca restul.
- Cheia API stă doar în `news-ingestion/.env` (ignorat). Nu o pune niciodată
  în cod, în config sau într-un commit.

---

## 6. Semnale (TF-IDF + sentiment) și rețea

- `config/sentiment.txt` se editează de mână, în același format ca
  `tools/dataset/lexicons.txt`. La conflict, păstrează ambele liste de cuvinte (dar un
  cuvânt nu poate fi și în `[positive]`, și în `[negative]`: `npm run signals` refuză).
- `config/stopwords-en.txt` e o copie din scikit-learn. **Nu** o edita. Cuvintele românești
  vin din `tools/dataset/stopwords.txt`, care e al echipei de date: modificările de acolo
  schimbă și TF-IDF-ul nostru, intenționat.
- `data/analysis/` e derivat (se regenerează cu `npm run signals`). Nu se comite.
- `src/pipeline/net.ts` e singurul loc pentru reguli de eșec/reluare. Dacă un adaptor nou
  face cereri, trece prin `politeGet` sau folosește `whenOnline()` / `wasOffline()`.

---

## 7. Interfața: nota de ton și „Remove stories”

Ce s-a adăugat pe 2026-12-12 și ce trebuie știut la un merge:

- **Nota de ton din presă** (`src/signals/tone.ts`): pentru fiecare influencer,
  `notă = 5.5 + 4.5 × media scorului de sentiment din jurul numelui`, pe scara 1–10,
  câte o valoare pe fiecare știre (cluster) în care el e subiectul. 5.5 = neutru. Sub 3
  știri nu primește notă („few”), pentru că puțină presă nu înseamnă presă bună. Un
  nume neverificat de un om apare cu semnul întrebării (`6.4?`), pentru că pot fi
  știri despre un omonim. **E tonul cuvintelor, nu un verdict despre om și nu intră în
  risc.** Se calculează la citire și nu se scrie nicăieri, așa că nu are ce să intre
  în conflict.
- **Butoanele de analiză**: „Analyse notes” (sus, în lista de influenceri) și „Run
  sentiment analysis” (panoul „Press tone”) apelează `POST /api/signals`, care reface
  `data/analysis/article_signals.jsonl` pentru tot store-ul (~12 s la 3.000 de
  articole, local, gratis). O căutare din UI îl pornește singură când a salvat ceva.
- **„Remove stories”** (`src/remove.ts`, `DELETE /api/articles?entity=<id>`):
  **mută, nu șterge**, la fel ca `rematch.ts`. Articolele merg în
  `data/unmatched/<id>.jsonl` (`reason: "removed_by_user"`), id-urile ies din
  `index/seen.sqlite` (ca o căutare nouă să le poată găsi din nou), checkpoint-urile
  `page|*|<id>|*` din `state/backfill.json` se șterg, iar brief-ul se mută în
  `data/unmatched/briefs/`. Totul e în `data/`, deci local și ne-comis. Refacerea de
  mână e descrisă în `README.md` („Removing a creator's stories”).
- **Căderea UI-ului** din 2026-12-12 („SocketError: other side closed”): o eroare de
  socket HTTP/2 din fetch-ul Node ieșea ca excepție neprinsă și oprea procesul.
  `survivePeerDisconnects()` din `src/pipeline/net.ts` o prinde în `ui`, `live` și
  `backfill`. Dacă scrieți un script nou care rulează mult și face cereri, apelați-l
  și acolo.
- Fișiere atinse: `src/signals/tone.ts`, `src/remove.ts` (noi), `src/scripts/ui.ts`,
  `src/ui/app.html`, `src/index/seen.ts` (`forget`), `src/store.ts`
  (`moveToUnmatched`), `src/pipeline/net.ts`, `src/scripts/{backfill,live,signals,selftest}.ts`.
  Contractul (`src/schema.ts`) **nu** s-a schimbat.
