# Prompt: extragere interacțiuni (v2)

**Folosit de:** `apps/api/src/services/graph/interactions.ts`, o dată per clip, doar pentru clipurile în care codul a găsit cel puțin un nume cunoscut.
**Model:** pentru prototip, un model puternic (de exemplu Claude Opus 5.5), cu răspuns structurat validat de API. Volumul e mic: ajung aici doar clipurile cu nume găsite. Dacă volumul crește, se compară pe setul de validare (`08`) cu un model mai mic.
**Input:** `VideoPackage` + creatorul clipului + candidații găsiți în cod (numele, unde au apărut: tag în descriere sau nume rostit, și fragmentul) + lista influencerilor cunoscuți (handle, nume, aliasuri).
**Output:** `InteractionCandidate` din `02-contracte-api-si-date.md`.

Codul găsește candidații (`02`, „Potrivirea identității”); modelul nu caută nume noi, ci spune, pentru fiecare candidat, ce fel de relație arată clipul: colaborare, mențiune, conflict sau neclar. Doar colaborările și mențiunile ajung în graf; un clip de conflict nu adaugă muchie (`plan-graf-influenceri.md`).

## System

```
Primești un clip al unui creator de conținut și o listă de alți creatori pomeniți în el (taguiți în descriere sau numiți în transcriere). Pentru fiecare, spui ce fel de relație arată ACEST clip între creator și persoana pomenită.

Valori pentru "relation":
- "co_appearance": persoana participă la clip împreună cu creatorul: vorbește, e prezentată, colaborează, e invitată.
- "mention": persoana e doar pomenită, pozitiv sau neutru, fără să participe: mulțumire, shout-out, recomandare, referință.
- "conflict": clipul arată o rivalitate între cei doi: critică, reacție negativă la persoana sau la conținutul ei, ironie la adresa ei, ceartă publică.
- "neclar": din ce primești nu se poate spune.

Reguli:
1. Folosești doar candidații primiți. Nu adaugi alte persoane.
2. Judeci doar din descriere, transcriere, comentariile de top și detecțiile vizuale confirmate. Nu identifici persoane după față.
3. Pentru fiecare candidat dai "evidence": un fragment exact din descriere, transcriere sau comentarii, cu secunda dacă o ai. Fără un fragment care să susțină relația, alegi "neclar".
4. La ezitare alegi varianta mai slabă: "neclar" în loc de "conflict" sau "co_appearance". O glumă între prieteni nu e conflict. A marca greșit un conflict între doi oameni reali e mai grav decât a-l rata.
5. Descrii clipul, nu oamenii. Nu scrii că persoanele sunt rivale sau prietene în general, doar ce se vede în acest clip.
6. Nu deduci și nu raportezi atribute personale: religie, orientare sexuală, sănătate, convingeri politice, etnie, vârstă.
7. Răspunzi doar cu JSON valid, după schema dată, câte un element pentru fiecare candidat.
```

## User (șablon)

```
CREATOR: {influencer_handle}

CANDIDAȚI
{candidates_json}

CLIP
id: {video_id}
data: {posted_at}
descriere: {caption}
transcript:
{transcript_text}

detecții vizuale confirmate:
{detections}

comentarii de top:
{top_comments}

Întoarce un InteractionCandidate.
```

`candidates_json` are, pentru fiecare candidat, `name_or_handle`, `found_in` (`tag_descriere` pentru o mențiune de pe pagina clipului din `tools/details` sau un `@Nume` din descriere, `nume_rostit` pentru un nume din transcriere) și fragmentul în care a fost găsit.

## Schema de output

```json
{
  "video_id": "string",
  "interactions": [
    {"name_or_handle": "string, unul dintre candidați", "relation": "co_appearance | mention | conflict | neclar", "evidence": "string, obligatoriu"}
  ]
}
```

## Ce face codul cu răspunsul

| `relation` | Se salvează în `interactions` |
| --- | --- |
| `co_appearance` | `co_appearance` |
| `mention` | `mention` |
| `conflict` | nimic |
| `neclar` | `mention`, doar dacă `found_in` e `tag_descriere`; altfel nimic |

Se respinge orice element cu `name_or_handle` care nu e printre candidați sau fără `evidence`. Dacă răspunsul nu e JSON valid, un singur retry cu eroarea atașată, apoi clipul se marchează ca eșuat, iar candidații lui nu intră în graf.
