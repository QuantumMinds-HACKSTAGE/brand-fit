# 08. Validarea

Nu antrenăm modele. Validăm doar cât de corect extrage LLM-ul informațiile din clipuri, pe un set mic etichetat manual. Rezultatul intră în pitch ca cifră concretă.

## Setul

25 de clipuri alese din setul procesat, cu diversitate: cel puțin 5 care se potrivesc cu condițiile excluse din brief-urile de demo (de exemplu alcool sau pariuri), cel puțin 5 cu branduri vizibile sau menționate, cel puțin 5 cu alt influencer în cadru sau pomenit (inclusiv, dacă există, clipuri de reacție sau critică), restul obișnuite. Lista se salvează în `apps/api/test/validation/clips.csv`.

Doi membri etichetează independent primele 10 clipuri, ca să vedem dacă și oamenii sunt de acord între ei. Restul le etichetează unul singur.

## Ce etichetăm per clip

| Câmp | Valori |
| --- | --- |
| conditii | Pentru fiecare condiție exclusă din brief-urile de demo: apare sau nu, cu tipul dovezii |
| branduri | Branduri menționate sau afișate clar |
| reclama_marcata | da sau nu |
| persoane_in_clip | Handle-urile influencerilor din set care apar sau sunt menționați, fiecare cu relația din clip: `co_appearance`, `mention` sau `conflict` (`02`, „InteractionCandidate”) |
| tema_principala | O temă |

## Metrici

| Ce | Metrică |
| --- | --- |
| Condiții excluse | Precizie și recall per condiție, pe toate clipurile |
| Branduri | Precizie și recall |
| Interacțiuni | Precizie și recall pe perechi (clip, handle) |
| Relația | Acord pe relație, pe perechile găsite; separat, precizia la `conflict`, pentru că un conflict marcat greșit scoate o muchie reală din graf |
| Temă | Acord: tema etichetată se regăsește în `nisa_teme` |

Precizia contează mai mult decât recall-ul: o acuzație falsă de alcool sau pariuri e mai gravă pentru un artist decât un semnal ratat.

## Cum folosim rezultatul

1. Dacă precizia la o condiție e sub 0.8, ajustăm promptul `cautare-clipuri.md` cu exemple negative pentru acea condiție și rulăm din nou.
2. Ultimul rezultat intră în `09-pitch-si-intrebari.md`, de exemplu: „pe 25 de clipuri etichetate manual, precizia la găsirea condițiilor excluse este X%”.
3. Nu raportăm o cifră pe care nu am măsurat-o.

## Rezultate

| Rulare | Prompt | Precizie condiții | Recall condiții | Precizie interacțiuni | Observații |
| --- | --- | --- | --- | --- | --- |
| | | | | | |
