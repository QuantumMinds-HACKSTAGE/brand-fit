# Etichetare ieftină per clip (fără LLM sau cu LLM doar pe clipurile greu de judecat)

Întrebarea: se pot produce etichetele pe care le-au scris agenții (`tools/process`, circa 6.700 de tokeni per clip) mai ieftin, la calitate apropiată? Răspuns scurt, cu cifre măsurate: **parțial**. Ce se poate face fără model, cu precizie ~0,9 față de etichetele agenților, e mai ales limbă, sunet, prezența reacției audienței, brandurile deja întâlnite și câteva teme de nișă. Temele de risc (alcool, tutun, droguri, violență, vulgar, medical etc.) **nu** ajung la precizie 0,8 ieftin: rămân pentru model sau om.

Nu scrie nimic în `dossier_diffs/` sau `clip_cards/`. Fiecare înregistrare are `model: cheap-v1`, `method` (`rule:*`, `dict`, `clf`, `clf+template`, `lexicon`) și `confidence`. Orice citat e verificat de `process_queue.check_clip` (literă cu literă în textul clipului). Comentariile nu sunt sursă decât pentru reacția audienței. Orice rezultat de clasificator sau de listă de cuvinte este `ambiguu`; `reclama_marcata` doar la tipare de tip `#paidprojectby<brand>`.

## Fișiere

| Fișier | Rol |
| --- | --- |
| `common.py`, `embed.py` | încărcare clipuri ca la agenți (`process_queue.build_clip`), embeddings e5-small ONNX (4–6 fire) |
| `rules.py`, `lexicons_extra.txt` | limbă, piață, sunet, reacție, marcaje de reclamă, cuvinte-cheie pe teme |
| `brands.py` | dicționar de branduri învățat din etichetele agenților (inclusiv scrieri auzite greșit) + clasificatorul `promoted` |
| `pipeline.py` | modelul (TF-IDF + embeddings + regresie logistică), `select()` aplică pragurile |
| `build_table.py`, `evaluate.py`, `calibrate.py`, `eval_rules.py` | măsurarea: 5 părți după clip, stratificate pe creator, fiecare prezisă de un model antrenat pe celelalte 4 |
| `train.py`, `run.py` | antrenare pe tot setul; etichetare pe o listă de id-uri |
| `thresholds.json`, `flag_thresholds.json`, `results_oof.md` | pragurile calibrate și raportul complet de măsurare |

## Rulare (pe computebox)

```bash
cd /srv/brandfit/repo-tools/cheap; PY=/srv/brandfit/tools/venv-dataset/bin/python
export CHEAP_THREADS=4 OMP_NUM_THREADS=4
$PY build_table.py && $PY evaluate.py     # măsurare + praguri (circa 10 min)
$PY train.py                              # model pe toate clipurile etichetate
$PY run.py ids.txt --out /srv/brandfit/tmp/cheap/out            # implicit: doar ce trece pragul de precizie
$PY run.py ids.txt --out ... --keep-all                         # tot ce găsește, marcat ambiguu
```

`ids.txt`: un id (sau `cont/id`) pe linie. Ieșirea: `dossier_diffs/tiktok/<cont>/<id>.json` și `clip_cards/tiktok/<cont>/<id>.json` în forma agenților, plus `routing.jsonl` (clipurile care mai cer un model, cu motiv). **Fiecare clip primește înregistrare**, și cele fără nicio etichetă (card cu `about` extractiv, limbă, sunet, etichetă de reclamă, `updates: []`); clipurile netranscrise au `transcript_missing: true`.

## Cum e calibrat pragul

Pentru fiecare etichetă, din predicțiile out-of-fold: cel mai mic prag cu precizie ≥ 0,9 (altfel 0,8) față de agenți, minimum 5 înregistrări păstrate; altfel „nu e utilizabilă ieftin”. Pragul e ales pe părțile 0–2 și verificat pe 3–4 (coloana „holdout” din `results_oof.md`). Precizia e față de agenți, care nu sunt adevărul (vezi analiza dezacordurilor).

## Rezultate măsurate (3.435 clipuri etichetate, la pragurile de precizie)

Fapte de dosar (11.858): cheap produce 7.932, precizie 0,91, recall 0,61. Clipuri reproduse exact: 739/3.435.

| Etichetă | Gold clipuri | Prag | Precizie | Recall rămas |
| --- | --- | --- | --- | --- |
| muzica (linia de sunet) | 351 | regulă | 0,94 | 0,96 |
| reactia_audientei (prezență) | 2.752 | regulă | 0,92 | 1,00 |
| limba: română | 2.318 | 0,77 | 0,90 | 0,89 |
| limba: franceză | 17 | 0,58 | 0,80 | 0,94 |
| limba: engleză, piață: România | 210 / 367 | - | sub 0,8 | nu e utilizabilă |
| brand numit (dicționar) | 2.526 | 0,54 | 0,90 | 0,62 |
| brand `promoted`=da / nu (între brandurile găsite) | 630 / 977 | 0,81 / 0,85 | 0,90 | 0,48 / 0,64 |
| ton_limbaj (prezență; text „Vorbește colocvial”) | 1.368 | 0,88 | 0,90 | 0,51 |
| format_stil | 709 | 0,95 | 0,83 | 0,01 |
| nisa: auto-moto / frumusețe / modă / mâncare / bani / gaming | 254/238/257/254/140/98 | 0,71–0,85 | 0,90–0,91 | 0,81 / 0,67 / 0,65 / 0,58 / 0,60 / 0,60 |
| nisa: fitness, călătorii, shopping | 78/82/180 | 0,72–0,90 | 0,90–0,92 | 0,53 / 0,43 / 0,32 |
| nisa: umor, relații, muzică, dans, animale, educație, fotbal, casă etc. | | | | slab sau nu e utilizabilă |
| format card: necunoscut / vorbit_la_camera / skit / vlog / tutorial / reclamă | 1.383/825/205/179/100/198 | 0,70/0,78/0,55/0,45/0,46/0,84 | 0,90–0,92 | 0,80 / 0,38 / 0,32 / 0,30 / 0,34 / 0,24 |
| format: muzica, gaming, dans, interviu, provocare | | | | nu e utilizabilă |
| temă: continut_politic | 29 | 0,98 | 0,92 (holdout 0,70) | 0,41 |
| temă: controversa | 82 | 0,91 | 0,93 (holdout 0,73) | 0,17 |
| temă: afirmatii_financiare | 34 | 0,91 | 0,81 (holdout 0,62) | 0,74 |
| teme: alcool, tutun_vape, pariuri, droguri, violenta, continut_sexual, limbaj_vulgar, afirmatii_medicale, cascadorii, copii | 4–137 | - | sub 0,8 | **nu e utilizabilă ieftin** |

Liste de cuvinte singure, pe teme (precizie / recall): alcool 0,41/0,56, tutun 0,44/0,71, vulgar 0,36/0,77, politic 0,48/0,86, violență 0,07/0,38. Un filtru cu recall mare (cuvinte-cheie sau clasificator la recall 0,9) marchează 55% din clipuri și prinde 95% din clipurile cu o temă: bun ca selecție pentru un model, nu ca verdict.

## Limite

- Temele rare au 4–30 de exemple: cifrele lor sunt orientative. Ce nu e în dicționar (branduri noi, scrieri auzite greșit niciodată văzute) se pierde: 335 din faptele de brand ale agenților n-au fost găsite.
- Textul liber (`ton_limbaj`, `format_stil`) e un șablon, nu o judecată. `about` e extractiv.
- Fără persoane (`people`) și fără `valori_asumate` (35 de exemple).
- Dicționarul de branduri e învățat pe aceste 47 de conturi; la conturi noi recall-ul scade.
