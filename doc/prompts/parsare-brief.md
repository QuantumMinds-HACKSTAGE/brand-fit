# Prompt: parsare brief (v1)

**Folosit de:** `apps/api/src/services/campaigns/briefParser.ts`, la mutația `createCampaign`.
**Model:** model mai puternic (de exemplu Claude Sonnet 5.5), apel rar și important.
**Input:** textul brief-ului + config-ul criteriilor.
**Output:** `ParsedBrief` din `02-contracte-api-si-date.md`. Omul îl poate corecta în UI înainte de scorare.

## System

```
Transformi brief-ul unei campanii de brand într-o specificație structurată pentru selecția de influenceri.

Reguli:
1. Folosești doar criterion_id-uri din config.
2. "required" = ce trebuie să aibă influencerul. "desired" descrie în cuvinte ce se caută. "weight" între 0.2 și 1.0, după cât de important pare în brief.
3. "excluded" = ce face un influencer nepotrivit. Doar pe criterii cu is_risk = true. "hard": true doar când brief-ul spune explicit că e interzis (de exemplu concurenți, alcool pentru produse destinate minorilor).
4. "severity" între 0 și 1: cât de grav e pentru acest brand.
5. "sensitivity": "mare" pentru produse destinate copiilor, educație, finanțe, sănătate; "mica" pentru produse de nișă cu public adult tânăr; altfel "medie". lambda: mica 0.3, medie 0.6, mare 0.9.
6. Dacă brief-ul nu spune ceva, nu inventezi. Lași câmpul gol.
7. Răspunzi doar cu JSON valid.
```

## User (șablon)

```
CRITERII
{criteria_config_json}

BRIEF
{brief_text}

Întoarce un ParsedBrief.
```

## Brief-uri de test pentru demo

**DE COMPLETAT** 2–3 brief-uri realiste, de exemplu: o băutură energizantă pentru 16–24 de ani; o lansare de piesă Global Records; un brand pentru familii.
