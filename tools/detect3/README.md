# Detectorul vizual v3 (detect3): generatori ieftini + ordonare pentru evaluare

Pentru cele șase categorii sensibile (`tutun_vape`, `alcool`, `droguri`, `violenta`, `continut_sexual`, `gest_obscen`). Nu decide nimic: propune candidați pentru coada de evaluare (`tools/label`) și îi ordonează, ca evaluatorii să vadă întâi ce e mai probabil adevărat. Un candidat rămâne `status: "candidate"` până îl judecă un evaluator.

Versiune: `detect3-1.0`.

## Cum lucrează

1. **Text (`d3_text.py`, computebox).** Caută cuvinte din cele șase categorii (română și engleză, fără diacritice, cuvintele ambigue doar în expresii: „vin” doar „pahar de vin”, „bătaie” fără „bătaie de joc”) în transcrieri (timpul estimat în segment), în `speech_flags`, în descriere și hashtaguri, în textul de pe clip și în temele din `clip_cards`. Scrie `tmp/detect3/text_hits.jsonl`. Un cuvânt nu e dovadă; spune doar unde să ne uităm.
2. **Obiecte (detect2, YOLOE-26).** Propunerile brute ale lui detect2, înainte de verificator (`pending` din `detections_v2/`), pentru alcool, tutun, droguri, arme. Pentru clipurile noi, workerul detect2 rulează din nou pe RXZPC.
3. **Ordonare (`d3_rank.py` pe computebox, `d3_vlm.py --rank` pe GPU).** Fiecare propunere (decupajul din jurul dreptunghiului YOLOE, sau cadrul de la momentul cuvântului ±1 s) primește o întrebare da/nu de la Qwen3-VL-2B. Probabilitatea lui „da” ordonează propunerile; nu confirmă nimic.
4. **Scriere (`d3_build.py`).** Pe clip și categorie se păstrează propunerea cu probabilitatea cea mai mare, dacă trece pragul categoriei (`THRESHOLDS`: 0,3 la alcool și tutun, 0,5 la rest), cel mult un candidat detect3 pe clip și categorie, niciunul unde clipul are deja o detecție confirmată din aceeași categorie. `review_priority` = 100 × randamentul așteptat (`YIELD`, măsurat pe trepte de probabilitate) × probabilitate (× 1,5 când text și obiect propun același clip). Se scrie doar în fișiere de detecții deja scrise de v1: v1 sare peste ele, deci nu le suprascrie, dar golește `frames/<clip>/` când scanează un clip nou, așa că și cadrele text se taie doar după ce v1 a terminat clipul. Clipurile încă nescanate de v1 intră la o rulare următoare. La fiecare rulare, `review_priority` și `confidence` ale candidaților detect3 încă deschiși se recalculează după calibrarea curentă (nimic altceva nu se atinge).

`d3_loop.sh` rulează pașii 1, 3 (pregătirea) și 4 la fiecare 15 minute.

## Ce scrie în `detections/`

Se adaugă doar elemente noi (id `<video>_d3_<ms>_<categorie>`), atomic, sub lacătul cozii de evaluare; nimic existent nu se schimbă. Câmpuri: cele obișnuite (`id`, `category`, `start`, `end`, `peak`, `score`, `detector`, `prompt`, `frame`, `status`) plus:

- `detector`: `d3-yoloe` (dreptunghi YOLOE) sau `d3-text` (cuvânt); `prompt`: clasa YOLOE sau sursa și cuvântul.
- `score`: probabilitatea „da” a modelului vizual (0–1). Nu e o probabilitate de confirmare.
- `peak_exact: true`: cadrul e exact la `peak` (coada nu mai adaugă decalajul v1).
- `box` (doar `d3-yoloe`), `review_priority` (mai mare = evaluat mai devreme), `confidence` (`scazuta` / `medie`).
- `d3`: `vlm_yes`, `sources` (ce generatori au propus clipul în aceeași categorie), `object_score`, `text`.
- Cadrul: `frames/tiktok/<handle>/<id>/d3_<ms>.jpg` (720 px pe latura scurtă).

Probele au și `probe: "d3-text" | "d3-yoloe"` și `review_priority: 100`.

## Coada de evaluare

`label_queue.py claim` dă întâi candidații cu `review_priority`, descrescător, apoi restul ca înainte (cel mai nou clip întâi). `batch.py fetch ... --detector d3` ia doar candidații detect3. Cadrele mari pentru `peak_exact` se taie la momentul exact.

## Comenzi

```bash
# progres (coada de ordonare, coada detect2, candidați detect3 pe categorii)
ssh root@195.201.29.65 sh /srv/brandfit/repo-tools/detect3/d3_status.sh

python3 /srv/brandfit/repo-tools/detect3/d3_build.py --dry-run   # ce s-ar scrie
python3 /srv/brandfit/repo-tools/detect3/d3_build.py calib       # verdictele probei față de scorul modelului
python3 /srv/brandfit/repo-tools/detect3/d3_probe.py report      # randamentul probei pe generator
```

Unde rulează în noaptea de 12–13 decembrie:

- computebox: `d3_loop.sh 04:30` (UTC; pid în `tmp/detect3/loop.pid`, jurnal `tmp/detect3/loop.log`).
- PC-ul lui David (RTX 4070): ordonatorul `pc-d3`, din `C:\Users\david\brandfit-d3\run_rank_pc.cmd`, până la 06:30, jurnal `rank_pc.log`. Merge alături de Whisper (în total ~6,7 GB).
- A doua mașină cu placă video a lui David (folderul `brandfit\detect3\`): `d3chain2.cmd`: scanarea detect2 a clipurilor noi (terminată: 8.287 din 8.287), apoi ordonatorul `rxz-d3` până la 06:30. Jurnale `rank.log`, `scan.log`; `d3ps.ps1` arată procesele și jurnalele, `d3stopscan.ps1` oprește doar procesele detect3. Atenție: cu Whisper alături, modelul de 2B umple cei 8 GB și Windows mută memorie în RAM; un lot poate rămâne blocat, iar după 20 de minute îl preia `pc-d3`.

## Ce am măsurat (13 decembrie, noaptea)

**Proba pe generatori** (eșantion aleator, evaluat de agenți `claude-haiku-5-5` prin coada obișnuită, `labeled_by` `d3p-*`): 146 de candidați, 3 confirmați, toți `alcool`.

| Generator | alcool | tutun_vape | droguri | violenta | continut_sexual | gest_obscen |
| --- | --- | --- | --- | --- | --- | --- |
| text (cuvânt rostit / scris, cadrul de la acel moment) | 2 din 14 | 0 din 16 | 0 din 13 | 0 din 13 | 0 din 11 | 0 din 2 |
| YOLOE (propunerile detect2 înainte de verificator) | 1 din 16 | 0 din 15 | 0 din 14 | 0 din 12 | (nu are clase) | (nu are clase) |

Ce au văzut evaluatorii la respinsele „text”: creatorul vorbește despre țigări, bere, „praf”, sex, pistol, dar nimic din toate acestea nu e în cadru. La YOLOE: pixuri, rujuri, microfoane, telefoane, cuțite de bucătărie, sucuri.

**Cât de des apar categoriile, în general.** 200 de clipuri alese aleator din toate cele 7.785 (8 cadre egal distanțate din fiecare, foi de contact citite de 4 agenți, cu instrucțiunea de a raporta și ce e doar „posibil”, apoi verificat de mine pe cadrele mari):

- `alcool`: în 6–7 clipuri din 200 se vede clar (un pahar de bere la o petrecere; rafturi cu sticle în spatele unui creator care filmează într-un bar, în 5 clipuri ale aceluiași creator), plus ~10 „posibile” (doze și pahare cu conținut neclar).
- `violenta`: 2 din 200, ambele imagini din jocuri video cu arme (instrucțiunile de evaluare le numără, cu eticheta „joc video”). Nicio violență reală.
- `tutun_vape`: 0 clare la 8 cadre pe clip; 3 „posibile” (un trabuc în buzunar, o cutie în mână, un obiect alb lângă o cafea). Ordonarea a arătat apoi că tutunul există: pachete și dispozitive de tutun încălzit pe masă, mici, la câțiva creatori. Eșantionul de 8 cadre pe clip le scapă; deci aici eșantionul subestimează.
- `droguri`, `continut_sexual`, `gest_obscen`: 0 din 200, nici măcar ca „posibil” (în afară de decolteuri și un corset, respinse după regulă). Cu 0 din 200, marginea superioară (95%) e de aproximativ 1,5% din clipuri.

**Capul cozii ordonate** (după ordonare; evaluat de agenți `d3h-*`, 76 de candidați, cei mai probabili din fiecare categorie):

| Categorie | Confirmați | Pe treapta de probabilitate |
| --- | --- | --- |
| tutun_vape | 13 din 40 | 8 din 12 la p ≥ 0,97; 5 din 28 la 0,9–0,97 |
| alcool | 5 din 40 (plus 3 din 10 la p ≥ 0,9 în proba aleatorie) | toți la p ≥ 0,97 |
| violenta | 1 din 16 | o gală de lupte (sport organizat), p ≥ 0,97 |
| droguri | 0 din 16 | emoji, machiaj, țigări obișnuite |
| continut_sexual | 0 din 2 | |

Modelul vizual separă: pe proba aleatorie, la p ≥ 0,8 păstrează 3 din 3 confirmați și 10 din 118 respinși (randament 23% față de 2% fără el). Tutunul confirmat e aproape tot pachete cu avertismentul de sănătate și dispozitive de tutun încălzit pe masă (mai mulți la același creator); alcoolul, sticle cu etichetă și pahare de bere sau vin roșu. Respingerile tipice la alcool: cocteiluri și pahare cu conținut neidentificabil (modelul spune „da”, regula evaluatorului cere eticheta sau transcriptul).

**Coada scrisă (13 dec., 01:25):** 990 de candidați deschiși: `alcool` 603, `tutun_vape` 376, `droguri` 8, `violenta` 3, `continut_sexual` 0, `gest_obscen` 0. Plus 222 deja judecați (probele). Primii 50 în coadă: 33 alcool, 17 tutun. Cu randamentele de mai sus, ne așteptăm la aproximativ 60–90 de confirmări din cei 990, cele mai multe în primii 400.

**Modelul de ecran (Qwen3-VL-2B, o literă pe cadru, `d3_vlm.py --bench`).** 486 ms pe cadru pe RTX 4060 împărțit cu Whisper; pe cele 241 de cadre v1 judecate, spune „țigară” la 17 din 17 respinse și „gest” la 25 din 46. Prea lent (90.000 de cadre-cheie ar lua 12 ore) și prea zgomotos ca generator; folosit doar ca ordonator, cu întrebări da/nu pe decupaj (0,25 s pe întrebare la lot de 2).
