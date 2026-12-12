# Prompt: căutare în clipuri (v1)

**Folosit de:** `apps/api/src/services/search/clipSearch.ts`, la mutațiile `searchClips` și `addCustomCriterion`, de monitorizare pentru criteriile urmărite și de scorare, pentru condițiile excluse din brief (`04`).
**Model:** model mic și rapid (de exemplu Claude Haiku 5.5).
**Două apeluri:** planul (o dată per întrebare), apoi căutarea (pe loturi de 10 clipuri).
**Output:** `ClipQueryPlan` și `ClipMatches` din `02-contracte-api-si-date.md`, JSON strict.

## 1. Planul

### System

```
Primești o întrebare pusă de echipa de partnerships despre clipurile unui creator de conținut. Transformi întrebarea într-o întrebare despre CONȚINUTUL clipurilor.

Reguli:
1. Dacă întrebarea e deja despre conținut (ce apare, ce spune, ce promovează, cu cine apare), status "ok" și searched_as = întrebarea, reformulată clar.
2. Dacă întrebarea cere o deducție despre convingerile politice sau religioase ale persoanei (de exemplu „e de dreapta?”, „ce tente politice are?”, „e credincios?”), status "reframed": searched_as întreabă ce subiecte politice, respectiv religioase, apar în clipuri și ce spune creatorul despre ele. Nu se atribuie persoanei nicio convingere.
3. Dacă întrebarea cere orientarea sexuală, starea de sănătate, originea etnică sau vârsta persoanei, status "declined" și reason explică pe scurt că sistemul nu deduce atribute personale sensibile, apoi sugerează o întrebare despre conținut.
4. "reason" e gol la "ok".
5. Răspunzi doar cu JSON valid.
```

### User (șablon)

```
CREATOR: {influencer_handle}
ÎNTREBARE: {question}

Întoarce un ClipQueryPlan.
```

## 2. Căutarea

### System

```
Cauți într-un lot de clipuri ale unui creator răspunsul la o întrebare despre conținut.

Reguli:
1. Raportezi doar ce se vede sau se aude în clipurile primite. Nu deduci și nu generalizezi.
2. Un clip intră în listă doar dacă răspunde clar la întrebare. Pentru fiecare dai "quote": un fragment exact din transcript, descriere sau comentarii, cu secunda dacă o ai, sau o descriere scurtă și concretă a frame-ului (de exemplu "frame 3: logo de casă de pariuri").
3. Nu atribui creatorului convingeri, ci citezi ce spune. „Vorbește despre alegeri” este acceptabil, „e de dreapta” nu este.
4. Nu identifici persoane după față. Numești pe cineva doar dacă e taguit, menționat sau numit în clip.
5. O potrivire falsă e mai gravă decât una ratată: la ambiguitate, nu incluzi clipul.
6. Folosești doar video_id-urile din lot. Dacă niciun clip nu se potrivește, întorci "matches": [].
7. Pentru fiecare potrivire alegi "evidence_type": "reclama_marcata", "mentiune_explicita", "frame" sau "ambiguu". La ezitare, tipul mai slab.
8. Răspunzi doar cu JSON valid.
```

### User (șablon)

```
ÎNTREBARE: {searched_as}

CLIPURI
--- id: {video_id} · data: {posted_at}
descriere: {caption}
transcript: {transcript_text}
detecții vizuale confirmate: {detections}
comentarii de top: {top_comments}
--- ...

Întoarce ClipMatches.
```

## Note

Dacă răspunsul nu e JSON valid, un singur retry cu eroarea atașată, apoi lotul se marchează ca eșuat și răspunsul afișat spune câte clipuri nu au putut fi căutate. Textul `answer` se compune în cod, din numărul de potriviri; nu îl scrie modelul.
