# Starea datelor (David)

Actualizat la fiecare lot. Totul e pe computebox, sub `/srv/brandfit/`; nimic din date nu stă în git.

Ultima actualizare: 2026-12-12 18:05 (ora României).

| Ce | Cât | Unde |
| --- | --- | --- |
| Clipuri TikTok descărcate | 7.047 (48 de conturi, de la 2026-09-12) | `videos/`, `meta/` |
| Transcrieri | 6.987 din 7.047; 5.519 cu vorbire, 1.394 fără vorbire | `transcripts/` |
| Comentarii, cifre, profiluri | 100% | `comments/`, `stats/`, `profiles/`, baza `brandfit` |
| Detalii din pagina clipului (mențiuni reale, etichete de reclamă, text pe clip) | 100% | `details/` |
| Detecții vizuale, scanare | 6.719 din 6.719 clipuri video (328 sunt postări foto); 781 de clipuri au cel puțin un candidat | `detections/` |
| Detecții vizuale, evaluate | 588 de candidați: 236 confirmați, 352 respinși (logo-uri 206 confirmate din 336, toate evaluate; simboluri religioase 15 din 26; alcool 12 din 60; pariuri 1, conținut politic 1, simbol controversat 1). Neevaluați: 594 (alcool 137, restul în categorii fără nicio confirmare până acum). Descrierile spun doar ce e în cadru, nu ceva despre persoană | `detections/`, `log/labels.jsonl` |
| Dreptunghiuri pe detecții | 130 din 206 logo-uri confirmate au `box` (poziția în cadru); `03`, „Dreptunghiul unei detecții” | `detections/` |
| Mențiuni și colaborări între conturi | 68 de interacțiuni (6 co-apariții, 62 mențiuni), 14 perechi | baza `brandfit`: `interactions`, `influencer_links` |
| Set de date brut și analiză | 4.809 transcrieri în 40 de teme, 145 de clipuri atipice, embeddings | `dataset/raw/`, `dataset/analysis/` (`summary.md`) |
| Baza aplicației, după schema din `02` | influencers 48, videos 7.047, criteria 12, influencer_snapshots 193, interactions 941, edges 164, dossier_entries 405; restul tabelelor sunt goale | baza `brandfit_app`, `dataset/app/tables/*.jsonl`, `dataset/app/brandfit_app.sql.gz` |
| `VideoPackage` per clip | 7.047 | `packages/tiktok/<handle>/<video_id>.json` |
| Dovezi de dosar per clip (probă) | 77 de clipuri, 288 de fapte în forma `DossierFact` a prototipului | `dossier_diffs/dossiers.json`, `clip_cards/` |

Demo-ul arată doar detecțiile cu `status = confirmed` (`03`, „Starea unei detecții vizuale”).

Reconstruire, pe computebox: `tools/dataset/build.py`, apoi `tools/interactions/build.py candidates`, apoi `tools/appdata/build.py`.
