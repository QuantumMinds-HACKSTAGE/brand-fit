# Starea datelor (David)

Actualizat la fiecare lot. Totul e pe computebox, sub `/srv/brandfit/`; nimic din date nu stă în git.

Ultima actualizare: 2026-12-13 00:15 (ora României).

| Ce | Cât | Unde |
| --- | --- | --- |
| Clipuri TikTok descărcate | 7.047 (48 de conturi, de la 2026-09-12) | `videos/`, `meta/` |
| Transcrieri | 7.047 din 7.047 (complet) | `transcripts/` |
| Comentarii, cifre, profiluri | 100% | `comments/`, `stats/`, `profiles/`, baza `brandfit` |
| Detalii din pagina clipului (mențiuni reale, etichete de reclamă, text pe clip) | 100% | `details/` |
| Detecții vizuale, scanare | 6.719 din 6.719 clipuri video (328 sunt postări foto); 781 de clipuri au cel puțin un candidat | `detections/` |
| Detecții vizuale, evaluate | 588 de candidați: 236 confirmați, 352 respinși (logo-uri 206 confirmate din 336, toate evaluate; simboluri religioase 15 din 26; alcool 12 din 60; pariuri 1, conținut politic 1, simbol controversat 1). Neevaluați: 594 (alcool 137, restul în categorii fără nicio confirmare până acum). Descrierile spun doar ce e în cadru, nu ceva despre persoană | `detections/`, `log/labels.jsonl` |
| Dreptunghiuri pe detecții | 1206 din 1306 detecții au `box` (236 confirmate); exact pe textul brandului, aproximativ în rest; `03`, „Dreptunghiul unei detecții” | `detections/` |
| Momente din vorbire (limbaj, alcool, tutun, pariuri, politică) | 1.044 de marcaje cu secunda din clip, în 662 de clipuri; potriviri de cuvinte, neverificate | `speech_flags/`, `dataset/analysis/speech_flags.jsonl` |
| Mențiuni și colaborări între conturi | 68 de interacțiuni (6 co-apariții, 62 mențiuni), 14 perechi | baza `brandfit`: `interactions`, `influencer_links` |
| Set de date brut și analiză | 4.809 transcrieri în 40 de teme, 145 de clipuri atipice, embeddings | `dataset/raw/`, `dataset/analysis/` (`summary.md`) |
| Baza aplicației, după schema din `02` | influencers 48, videos 7.047, criteria 12, influencer_snapshots 193, interactions 941, edges 164, dossier_entries 405; restul tabelelor sunt goale | baza `brandfit_app`, `dataset/app/tables/*.jsonl`, `dataset/app/brandfit_app.sql.gz` |
| `VideoPackage` per clip | 7.047 | `packages/tiktok/<handle>/<video_id>.json` |
| Dovezi de dosar per clip (etichetare cu agenți) | 4065 clipuri din 67 conturi, cele mai noi întâi; 13120 fapte în forma `DossierFact` a prototipului, fiecare cu citat exact | `dossier_diffs/tiktok/<handle>/<video_id>.json`, `dossier_diffs/dossiers.json` |
| Fișe de clip (branduri, persoane taguite, teme excluse de obicei, cu citat) | 4065 clipuri | `clip_cards/tiktok/<handle>/<video_id>.json` |

Demo-ul arată doar detecțiile cu `status = confirmed` (`03`, „Starea unei detecții vizuale”).

Reconstruire, pe computebox: `tools/dataset/build.py`, apoi `tools/interactions/build.py candidates`, apoi `tools/appdata/build.py`.
