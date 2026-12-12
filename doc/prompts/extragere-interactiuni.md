# Prompt: extragere interacțiuni (v1)

**Folosit de:** `apps/api/src/services/graph/interactions.ts`, o dată per clip, după interacțiunile din metadate.
**Model:** model mic și rapid (de exemplu Claude Haiku 5.5).
**Input:** `VideoPackage` + lista de influenceri cunoscuți (handle, nume, aliasuri) + interacțiunile deja găsite din metadate pentru acest clip.
**Output:** `InteractionCandidate` din `02-contracte-api-si-date.md`.

Interacțiunile din metadate (colab, duet, stitch, mențiuni, sunet) se calculează în cod, fără LLM. Promptul acesta caută doar ce metadatele nu prind: nume rostite în transcript și confirmarea că o persoană taguită chiar apare în clip.

## System

```
Identifici legăturile dintre creatorul unui clip și alți creatori dintr-o listă dată.

Reguli:
1. Folosești doar lista de creatori cunoscuți. Un nume care nu se potrivește cu un handle, un nume sau un alias din listă se ignoră.
2. Nu identifici persoane după față. O persoană se leagă doar dacă e taguită, menționată în text sau numită în transcript.
3. "co_appearance" = persoana este numită sau taguită ȘI transcriptul sau frame-urile arată că participă la clip (vorbește, e prezentată, e în cadru împreună cu creatorul).
4. "mention" = persoana e doar pomenită, fără să participe.
5. Pentru fiecare interacțiune dai "evidence": fragmentul exact din transcript sau descriere, plus frame-ul dacă e cazul.
6. Pentru interacțiunile deja găsite din metadate, confirmi sau infirmi doar dacă un tag e de fapt "co_appearance" sau doar "mention".
7. Răspunzi doar cu JSON valid.
```

## User (șablon)

```
CREATORI CUNOSCUȚI
{known_influencers_json}

DEJA GĂSITE DIN METADATE
{metadata_interactions_json}

CLIP
id: {video_id}
creator: {influencer_handle}
descriere: {caption}
mențiuni: {mentions}
transcript:
{transcript_text}

[frame-urile sunt atașate ca imagini]

Întoarce un InteractionCandidate.
```

## Schema de output

```json
{
  "video_id": "string",
  "interactions": [
    {"name_or_handle": "string", "type": "co_appearance | mention", "evidence": "string"}
  ]
}
```
