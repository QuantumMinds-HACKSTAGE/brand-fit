# Starea datelor (David)

Actualizat la fiecare lot. Totul e pe computebox, sub `/srv/brandfit/`; nimic din date nu stă în git.

Ultima actualizare: 2026-12-13 07:31 (ora României).

| Ce | Cât | Unde |
| --- | --- | --- |
| Clipuri TikTok descărcate | 9.569 postări din 96 de conturi (alte 4 conturi din listă, `alexmontrey`, `nebunulajokuri77777`, `petrestefan_11` și `simutteo`, nu au nicio postare în ultimele două săptămâni, deci nu au clipuri). 48 de conturi de la 2026-09-12, restul din ultimele două săptămâni. 8.287 video, 350 postări foto cu sunet. Descărcarea s-a încheiat | `videos/`, `meta/` |
| Transcrieri | 9.569 din 9.569 (complet); 6.875 au vorbire, restul sunt doar muzică sau zgomot | `transcripts/` |
| Comentarii, cifre, profiluri | cifre pentru 8.545 postări (restul intră la următoarea rundă orară), comentarii pentru 8.480, profiluri pentru toate conturile | `comments/`, `stats/`, `profiles/`, baza `brandfit` |
| Detalii din pagina clipului (mențiuni reale, etichete de reclamă, text pe clip) | 9.569 din 9.569 | `details/` |
| Poze de profil și coperți de clip (`tools/media/fetch_images.py`) | 100 din 100 poze de profil; coperți pentru aproape toate clipurile (scriptul a rulat în buclă până la 09:50) (3 clipuri nu au nici link, nici fișier video). Scriptul nu rulează singur după descărcări: după ce se adaugă conturi sau clipuri trebuie rulat din nou, altfel site-ul nu are imagini pentru ele | `avatars/tiktok/<handle>.jpg`, `covers/tiktok/<handle>/<video_id>.jpg` |
| Detecții vizuale, scanare | 9.196 din 9.196 clipuri video (complet); 3.127 candidați, de la detectorul v1 și de la `tools/detect3` (alcool, tutun, droguri, violență) | `detections/` |
| Detecții vizuale, evaluate | din 3.127 candidați, 521 confirmați, 2.597 respinși, 9 neevaluați (sosiți în ultimele minute din 13 decembrie). Confirmați: logo-uri 249, simboluri religioase 98, alcool 94, tutun 23, gest obscen 7, violență 3 (cadre de film sau joc), conținut politic 2, pariuri 1, simbol controversat 1; conținut sexual 0 din 229, droguri 0 din 152. Din candidații `detect3` au fost confirmați 63 (din 1.152, numărați înainte de arhivarea contului `1bisouuuh`). Descrierile spun doar ce e în cadru, nu ceva despre persoană. Evaluatorii nu au aplicat la fel regula pentru sticle pe rafturi în fundal (vezi `capcane-detector-vizual.md`) | `detections/`, `log/labels.jsonl` |
| Dreptunghiuri pe detecții | 2476 din 2908 detecții au `box` (478 confirmate); exact pe textul brandului, aproximativ în rest; `03`, „Dreptunghiul unei detecții” | `detections/` |
| Momente din vorbire (limbaj, alcool, tutun, pariuri, politică) | 1.209 marcaje cu secunda din clip, în 774 de clipuri (limbaj 734, alcool 216, politică 156, tutun 66, pariuri 37); potriviri de cuvinte, neverificate | `speech_flags/`, `dataset/analysis/speech_flags.jsonl` |
| Mențiuni și colaborări între conturi | 68 de interacțiuni (6 co-apariții, 62 mențiuni), 12 muchii. Sunetul comun nu mai creează legături (`decizii.md`, 2026-12-12) | baza `brandfit`: `interactions`, `influencer_links` |
| Set de date brut și analiză | 6.079 transcrieri (cel puțin 15 cuvinte) în 40 de teme, embeddings, trăsături per clip | `dataset/raw/`, `dataset/analysis/` (`summary.md`) |
| Baza aplicației, după schema din `02` | influencers 100, videos 9.569, criteria 12, influencer_snapshots 1.377, interactions 68, edges 12, dossier_entries 966; restul tabelelor sunt goale; `build.py check` trece | baza `brandfit_app`, `dataset/app/tables/*.jsonl`, `dataset/app/brandfit_app.sql.gz` |
| `VideoPackage` per clip | 9.569 | `packages/tiktok/<handle>/<video_id>.json` |
| Dovezi de dosar per clip (etichetare cu agenți) | 8521 clipuri din 96 conturi, cele mai noi întâi; 24243 fapte în forma `DossierFact` a prototipului, fiecare cu citat exact | `dossier_diffs/tiktok/<handle>/<video_id>.json`, `dossier_diffs/dossiers.json` |
| Fișe de clip (branduri, persoane taguite, teme excluse de obicei, cu citat) | 8521 clipuri | `clip_cards/tiktok/<handle>/<video_id>.json` |

Cum au fost făcute dovezile de dosar: 6.783 de clipuri citite de agenți (`model` = `claude-haiku-5-5` sau `claude-fable-5-2`), 1.738 de clipuri prin calea ieftină, fără agent (`model` = `cheap-rules-v1`, reguli și clasificatoare; nu scrie teme de risc, deci lipsa temelor acolo nu înseamnă „verificat”). Clipurile de verificat de un om sunt în `de-verificat-de-om.md`; capcanele, în `capcane-detector-vizual.md`.

Runda a doua, 13 decembrie dimineața: 149,7 ore de conținut în total (9.569 de clipuri). S-au adăugat postările noi ale tuturor conturilor și, pentru cele 53 de conturi adăugate ultimele, postările din 18–29 noiembrie (`tools/download/accounts_since.txt`). Cifrele defalcate din tabel (pe categorii de detecții, pe vorbire, din baza aplicației) sunt de dinaintea rundei a doua, cu excepția totalurilor.

Contul `1bisouuuh` a fost scos din listă pe 13 decembrie (decizia lui Luca). Datele lui nu au fost șterse: sunt arhivate pe server în `/srv/brandfit/archive/1bisouuuh-20261213T0338Z` (fișiere și rândurile din baza de statistici) și `/srv/brandfit/archive/1bisouuuh-appdb-20261213T0529Z` (rândurile din `brandfit_app`). Nu se readuc în datele active. `tools/appdata/build.py` nu șterge singur un cont scos din listă: rândurile lui rămân în `brandfit_app` până sunt scoase de mână.

Demo-ul arată doar detecțiile cu `status = confirmed` (`03`, „Starea unei detecții vizuale”).

Reconstruire, pe computebox: `tools/dataset/build.py`, apoi `tools/interactions/build.py candidates`, apoi `tools/appdata/build.py`.
