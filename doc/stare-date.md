# Starea datelor (David)

Actualizat la fiecare lot. Totul e pe computebox, sub `/srv/brandfit/`; nimic din date nu stă în git.

Ultima actualizare: 2026-12-13 04:43 (ora României).

| Ce | Cât | Unde |
| --- | --- | --- |
| Clipuri TikTok descărcate | 8.637 postări din 97 de conturi (alte 4 conturi din listă, `alexmontrey`, `nebunulajokuri77777`, `petrestefan_11` și `simutteo`, nu au nicio postare în ultimele două săptămâni, deci nu au clipuri). 48 de conturi de la 2026-09-12, restul din ultimele două săptămâni. 8.287 video, 350 postări foto cu sunet. Descărcarea s-a încheiat | `videos/`, `meta/` |
| Transcrieri | 8.637 din 8.637 (complet); 6.941 au vorbire, 1.696 sunt doar muzică sau zgomot | `transcripts/` |
| Comentarii, cifre, profiluri | cifre pentru 8.545 postări (restul intră la următoarea rundă orară), comentarii pentru 8.480, profiluri pentru toate conturile | `comments/`, `stats/`, `profiles/`, baza `brandfit` |
| Detalii din pagina clipului (mențiuni reale, etichete de reclamă, text pe clip) | 8.637 din 8.637 | `details/` |
| Detecții vizuale, scanare | 8.287 din 8.287 clipuri video (complet); 2.915 candidați: 1.763 de la detectorul v1 și 1.152 de la `tools/detect3` (alcool, tutun, droguri, violență) | `detections/` |
| Detecții vizuale, evaluate | toți cei 2.915 candidați au verdict: 479 confirmați, 2.436 respinși, 0 neevaluați. Confirmați: logo-uri 249, simboluri religioase 98, alcool 94, tutun 23, gest obscen 8, violență 3 (cadre de film sau joc), conținut politic 2, pariuri 1, simbol controversat 1; conținut sexual 0 din 229, droguri 0 din 152. Din cei 1.152 de candidați `detect3` au fost confirmați 63. Descrierile spun doar ce e în cadru, nu ceva despre persoană. Evaluatorii nu au aplicat la fel regula pentru sticle pe rafturi în fundal (vezi `capcane-detector-vizual.md`) | `detections/`, `log/labels.jsonl` |
| Dreptunghiuri pe detecții | 2483 din 2915 detecții au `box` (479 confirmate); exact pe textul brandului, aproximativ în rest; `03`, „Dreptunghiul unei detecții” | `detections/` |
| Momente din vorbire (limbaj, alcool, tutun, pariuri, politică) | 1.209 marcaje cu secunda din clip, în 774 de clipuri (limbaj 734, alcool 216, politică 156, tutun 66, pariuri 37); potriviri de cuvinte, neverificate | `speech_flags/`, `dataset/analysis/speech_flags.jsonl` |
| Mențiuni și colaborări între conturi | 68 de interacțiuni (6 co-apariții, 62 mențiuni), 12 muchii. Sunetul comun nu mai creează legături (`decizii.md`, 2026-12-12) | baza `brandfit`: `interactions`, `influencer_links` |
| Set de date brut și analiză | 6.079 transcrieri (cel puțin 15 cuvinte) în 40 de teme, embeddings, trăsături per clip | `dataset/raw/`, `dataset/analysis/` (`summary.md`) |
| Baza aplicației, după schema din `02` | influencers 101, videos 8.637, criteria 12, influencer_snapshots 787, interactions 68, edges 12, dossier_entries 976; restul tabelelor sunt goale; `build.py check` trece | baza `brandfit_app`, `dataset/app/tables/*.jsonl`, `dataset/app/brandfit_app.sql.gz` |
| `VideoPackage` per clip | 8.637 | `packages/tiktok/<handle>/<video_id>.json` |
| Dovezi de dosar per clip (etichetare cu agenți) | 8637 clipuri din 97 conturi, cele mai noi întâi; 24452 fapte în forma `DossierFact` a prototipului, fiecare cu citat exact | `dossier_diffs/tiktok/<handle>/<video_id>.json`, `dossier_diffs/dossiers.json` |
| Fișe de clip (branduri, persoane taguite, teme excluse de obicei, cu citat) | 8637 clipuri | `clip_cards/tiktok/<handle>/<video_id>.json` |

Cum au fost făcute dovezile de dosar: 6.899 de clipuri citite de agenți (`model` = `claude-haiku-5-5` sau `claude-fable-5-2`), 1.738 de clipuri prin calea ieftină, fără agent (`model` = `cheap-rules-v1`, reguli și clasificatoare; nu scrie teme de risc, deci lipsa temelor acolo nu înseamnă „verificat”). Clipurile de verificat de un om sunt în `de-verificat-de-om.md`; capcanele, în `capcane-detector-vizual.md`.

Demo-ul arată doar detecțiile cu `status = confirmed` (`03`, „Starea unei detecții vizuale”).

Reconstruire, pe computebox: `tools/dataset/build.py`, apoi `tools/interactions/build.py candidates`, apoi `tools/appdata/build.py`.
