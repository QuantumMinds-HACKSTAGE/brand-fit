# 08. Validarea

Nu antrenăm modele. Validăm doar cât de corect extrage LLM-ul informațiile din clipuri, pe un set mic etichetat manual. Rezultatul intră în pitch ca cifră concretă.

## Setul

25 de clipuri alese din setul procesat, cu diversitate: cel puțin 5 cu alcool, pariuri sau alt semnal de brand safety, cel puțin 5 cu branduri vizibile sau menționate, cel puțin 5 cu alt influencer în cadru, restul obișnuite. Lista se salvează în `apps/api/test/validation/clips.csv`.

Doi membri etichetează independent primele 10 clipuri, ca să vedem dacă și oamenii sunt de acord între ei. Restul le etichetează unul singur.

## Ce etichetăm per clip

| Câmp | Valori |
| --- | --- |
| brand_safety | Lista de flag-uri prezente, din config |
| branduri | Branduri menționate sau afișate clar |
| reclama_marcata | da sau nu |
| persoane_in_clip | Handle-urile influencerilor din set care apar sau sunt menționați |
| tema_principala | O temă |

## Metrici

| Ce | Metrică |
| --- | --- |
| Flag-uri brand safety | Precizie și recall per flag, pe toate clipurile |
| Branduri | Precizie și recall |
| Interacțiuni | Precizie și recall pe perechi (clip, handle) |
| Temă | Acord: tema etichetată se regăsește în `nisa_teme` |

Precizia contează mai mult decât recall-ul: o acuzație falsă de alcool sau pariuri e mai gravă pentru un artist decât un semnal ratat.

## Cum folosim rezultatul

1. Dacă precizia la un flag e sub 0.8, ajustăm promptul cu exemple negative pentru acel flag și rulăm din nou.
2. Ultimul rezultat intră în `09-pitch-si-intrebari.md`, de exemplu: „pe 25 de clipuri etichetate manual, precizia la semnalele de brand safety este X%”.
3. Nu raportăm o cifră pe care nu am măsurat-o.

## Rezultate

| Rulare | Prompt | Precizie brand safety | Recall brand safety | Precizie interacțiuni | Observații |
| --- | --- | --- | --- | --- | --- |
| | | | | | |
