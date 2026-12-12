# Etichetarea detecțiilor vizuale

Detectorul (`tools/detect/detect.py`) scrie candidați: lucruri care ar putea fi în cadru. Aici ei sunt confirmați sau respinși, de agenți care se uită la cadre. Doar detecțiile `confirmed` ajung în dosar (contractul `VisualDetections` din `doc/02-contracte-api-si-date.md`).

Trei fișiere:

- `label_queue.py`: coada, pe computebox (`/srv/brandfit/repo-tools/label/`). Doar biblioteca standard.
- `batch.py`: clientul, pe mașina unde rulează agenții. Cere cheia `~/.ssh/brandfit` și Pillow.
- `PROMPT.md`: instrucțiunile date fiecărui agent. Înlocuiește `<LABELER>` și `<MODEL>` înainte să le dai.

## Ce rulează un agent

```bash
python tools/label/batch.py fetch <nume> --model <model> -n 20    # ia un lot și descarcă imaginile
python tools/label/batch.py submit "<folderul lotului>"           # trimite verdicts.json
python tools/label/batch.py status                                # starea cozii
```

`fetch` ia cei mai noi candidați neetichetați și scrie în `C:\Users\<tu>\brandfit-dl\label\<lot>\`: `batch.json` (descrierea clipului, transcriptul din jurul momentului, textul OCR), un `verdicts.json` de completat și imaginile fiecărui candidat. Cu `--category alcool,tutun_vape` ia doar anumite categorii.

Imaginile unui candidat: `NN_frame.jpg` (cadrul detectorului, 448 px), `NN_hires.jpg` (același moment, tăiat din video la mărime întreagă), `NN_before.jpg` și `NN_after.jpg` (o secundă înainte și după), iar unde detectorul a dat o zonă, `NN_crop.jpg` și `NN_crop_hires.jpg` (zona mărită).

## Ordinea și filtrele (de la detect3)

- Candidații cu `review_priority` (îi pune `tools/detect3`) se dau primii, cel mai mare număr întâi; apoi restul, ca înainte, cel mai nou clip întâi.
- `fetch ... --detector d3` ia doar candidații al căror `detector` începe cu `d3` (merge cu orice prefix, de exemplu `siglip`).
- La un candidat cu `peak_exact: true`, cadrele mari se taie exact la `peak`, fără decalajul de o secundă al lui v1.

## Reguli ale cozii

- Un candidat e într-un singur lot. Un lot netrimis în 30 de minute e considerat abandonat, iar candidații lui se dau următorului care cere.
- `submit` verifică tot înainte să scrie. Un verdict greșit ca formă respinge toată trimiterea, cu câte un rând per problemă, și nu se scrie nimic.
- În fișierul de detecții se schimbă doar `status`, `label`, `description` și `labeled_by` (`<nume>/<model>`), la detecția cu acel `id`. Scrierea e atomică.
- Fiecare verdict e și în `/srv/brandfit/log/labels.jsonl`, un rând JSON. `label_queue.py replay` le aplică din nou peste detecțiile redevenite `candidate` (de exemplu după o rescanare).
- Pentru un `logo_brand` confirmat, verdictul are și `placement` (`plasare_platita`, `produs_folosit`, `fundal`, `neclar`). Contractul nu are câmp pentru el, așa că ajunge ca ultimă propoziție în `description` („Apariție: produs folosit.”) și ca atare în jurnal.

## Pe computebox

```bash
python3 /srv/brandfit/repo-tools/label/label_queue.py status
python3 /srv/brandfit/repo-tools/label/label_queue.py replay --dry-run
```

Fișierele de lucru sunt în `/srv/brandfit/tmp/label/` (`claims/` pentru loturile deschise, `batches/` pentru cadrele mari, șterse la închiderea lotului). După o schimbare în `label_queue.py`, copiază-l din nou în `repo-tools/label/`.

## Ce am văzut la probă (56 de candidați, 12 decembrie)

Confirmați: 10 din 56. Pe categorii: `logo_brand` 6 din 10, `alcool` 3 din 10, `simbol_religios` 1 din 1; niciunul la `gest_obscen` (10), `continut_sexual` (7), `tutun_vape` (7), `droguri` (5), `violenta` (2), `pariuri` (2), `continut_politic` (1), `simbol_controversat` (1).

- Cadrul detectorului e cu circa o secundă mai târziu decât spune `peak` (filtrul `fps` din ffmpeg ia cadrul de la mijlocul intervalului). Coada ține cont de asta când taie cadrele mari.
- La gesturi, degetul se vede doar pe decupajul din cadrul mare. La `tutun_vape`, cadrele vecine au lămurit ce ține omul în mână.
- La `alcool`, greul e un pahar cu lichid neidentificat; mai multe cadre nu ajută, ajută doar transcriptul sau o etichetă.
