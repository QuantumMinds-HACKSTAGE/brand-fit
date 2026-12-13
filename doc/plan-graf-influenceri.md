# Plan graf influenceri Hackstage

Dec 12, 2026 · @Andrei Iosif

> Schema oficială a datelor și JSON-urile sunt în [02-contracte-api-si-date.md](02-contracte-api-si-date.md). Dacă tabelele de mai jos diferă, 02 are prioritate.

## Obiectiv și ce arătăm în demo

Graful răspunde la o singură întrebare: pe cine alegem pentru o campanie, ținând cont și de cu cine apare fiecare influencer. Nodurile sunt influencerii, muchiile sunt relațiile dovedite din clipuri, iar pentru fiecare campanie fiecare nod primește un scor 0–1, penalizat de vecinii riscanți.

În demo arătăm patru momente: clasamentul pentru un brief, un influencer cu fit mare dar penalizat din cauza unui vecin (cu clipurile-sursă la un click), un clip nou procesat live care schimbă o muchie și scorul, și echipa propusă pentru campanie (bonus).

Setul de lucru: 30–40 de conturi obținute prin snowball din seed-urile Global Records, 20–30 de clipuri per cont. Totul încape în memorie, deci nu folosim bază de date de grafuri: Postgres pentru stocare și un graf în memorie (graphology) recalculat la fiecare cerere.

## Modelul de date

Șapte tabele. Interacțiunile brute se păstrează separat de muchii, ca ponderile să poată fi recalculate oricând (alt decay, alte greutăți) fără să reprocesăm clipurile.

| Tabel | Câmpuri principale | Rol |
| --- | --- | --- |
| influencers | id, handle, platform, display\_name, in\_roster (bool), followers | Nodurile. Conturile externe (taguite, dar neanalizate) au in\_roster false și apar gri |
| videos | id, influencer\_id, url, posted\_at, metrics (jsonb), transcript, caption, mentions\[\], sound\_id, processed\_at | Sursa tuturor dovezilor |
| criteria | id, name, question, type, sources\[\], default\_weight, is\_risk (bool) | Criteriile dinamice; is\_risk marchează criteriile care pot propaga risc |
| dossier\_entries | influencer\_id, criterion\_id, status, summary, value, confidence, evidence\_video\_ids\[\], updated\_at | Dosarul structurat. status = are\_informatii sau fara\_informatii |
| interactions | id, video\_id, src\_id, dst\_id, type, ts, evidence\_text | O dovadă de relație extrasă dintr-un clip |
| edges | src\_id, dst\_id, weight, breakdown (jsonb), updated\_at | Muchia materializată, neorientată, calculată din interactions |
| campaigns / campaign\_scores | brief, parsed (jsonb), lambda / fit, risk, penalty, score, explanation (jsonb) | Brief-ul parsat și rezultatul pe fiecare nod |

Regula „Nu sunt informații despre X” se aplică la afișare: orice dossier\_entry fără evidence\_video\_ids este randat ca text fix, indiferent ce a scris modelul.

## Extragerea interacțiunilor din clipuri

Fiecare clip produce zero sau mai multe interacțiuni, în doi pași:

1. **Candidații, în cod, fără LLM.** Mențiunile cu handle real de pe pagina clipului (`tools/details`, câmpul `mentions` cu `kind = mention`), plus numele cunoscute găsite în descriere (`@Nume`) și în transcriere, prin potrivire exactă (`02`, „Potrivirea identității”). Mențiunile cu `kind = reply` sunt răspunsuri la comentariile unor persoane private și nu devin candidați.
2. **Relația, cu LLM.** Pentru fiecare candidat, modelul citește descrierea, transcrierea, comentariile și detecțiile confirmate și spune dacă clipul arată o colaborare, o mențiune, un conflict sau nu se poate spune (`02`, „InteractionCandidate”; `prompts/extragere-interactiuni.md`).

| Relație găsită | Tip interacțiune | Intră în muchie |
| --- | --- | --- |
| Colaborare: persoana participă la clip | co\_appearance | da |
| Mențiune pozitivă sau neutră, fără participare | mention | da |
| Conflict: critică, reacție negativă, ceartă publică | nu se salvează | **nu** |
| Neclar | mention, doar dacă persoana e taguită cu `@` în descriere | doar ca mențiune |

Pe cei în conflict nu îi legăm: o muchie înseamnă apropiere, iar riscul se propagă pe muchii. N-ar fi corect ca X să fie penalizat pentru că l-a criticat pe Y. Un clip de conflict nu șterge însă interacțiunile din alte clipuri ale aceleiași perechi.

Ce rămâne din metadate, fără LLM:

| Tip interacțiune | Cum se detectează | Sursă |
| --- | --- | --- |
| duet\_stitch | `duet_of` de pe pagina clipului (`tools/details`), potrivit cu un influencer cunoscut | Metadate |
| shared\_sound | Același sound\_id folosit de amândoi | Metadate |
| shared\_brand | Același brand promovat (din dosar, criteriul Colaborări comerciale) | Dosar |

Rezolvarea identității: un nume sau handle se leagă de un nod doar prin potrivire cu lista de handle-uri și nume cunoscute (inclusiv aliasuri puse manual). Handle-urile necunoscute devin noduri externe. Nu folosim recunoaștere facială pe frame-uri: e date biometrice, riscant legal, iar în fața juriului e un minus. Dacă cineva apare în clip fără tag sau mențiune, nu creăm muchie.

shared\_sound și shared\_brand nu înseamnă apropiere. Le păstrăm ca muchii de afinitate, vizibile în UI, dar cu greutate foarte mică sau zero în ponderea de apropiere folosită la penalizare.

## Ponderea muchiilor

Ponderea w\_ij ∈ \[0,1\] se calculează în cod din interacțiuni, nu o pune modelul. Contează **doar cât de recent e ultimul clip** în care cei doi apar legați pozitiv, nu câte clipuri sunt:

```latex
w_{ij} = 0.5^{\,\Delta_{ij} / T}
```

Unde Δ\_ij este numărul de zile de la ultimul clip cu o interacțiune pozitivă între i și j, în oricare direcție (i îl pomenește pe j sau invers), iar T este timpul de înjumătățire.

1. **Interacțiuni pozitive:** `co_appearance`, `mention` și `duet_stitch`. Toate cântăresc la fel: o co-apariție e echivalentă cu o mențiune. Tipul rămâne în `interactions` doar pentru afișare.
2. **Conflictele nu se salvează** (clasificarea relației, mai sus), deci nu creează și nu reîmprospătează o muchie.
3. **Numărul de clipuri nu intră în pondere.** Un singur clip de ieri și zece clipuri, ultimul de ieri, dau același w. Numărul se păstrează în `breakdown` și se afișează în UI, ca informație pentru om.
4. **Ponderea nu se stochează ca un contor care scade zilnic.** Se recalculează din data ultimei interacțiuni, deci T se poate schimba fără reprocesare.

| Parametru | Valoare | Efect |
| --- | --- | --- |
| T | 60 de zile | Un clip de acum 2 luni contează jumătate |
| Prag de afișare | w ≥ 0.1 | Muchia apare în graf circa 6,5 luni (200 de zile) după ultimul clip |
| Prag de penalizare | w ≥ 0.2 | Muchia poate penaliza circa 4,5 luni (139 de zile) după ultimul clip |

| Ultimul clip împreună | w |
| --- | --- |
| azi | 1.00 |
| acum 7 zile | 0.92 |
| acum 30 de zile | 0.71 |
| acum 60 de zile | 0.50 |
| acum 90 de zile | 0.35 |
| acum 120 de zile | 0.25 |
| acum 180 de zile | 0.13 |

Afinitatea (sunet sau brand comun, muchie punctată în UI) se calculează la fel, din ultimul clip cu sunet sau brand comun, separat de w, și nu se folosește la penalizare.

T se poate ajusta pe datele reale, uitându-ne la 5–10 perechi pe care le știm apropiate sau nu.

## Scorul pentru campanie

Fiecare nod are două valori separate pentru o campanie: fit (cât se potrivește) și risk (cât de periculos e pentru brand). Doar riscul se propagă prin graf. Un vecin nepotrivit din motive de nișă nu penalizează pe nimeni.

1. Parsarea brief-ului. LLM-ul transformă brief-ul în JSON: criterii cerute cu valoarea dorită și pondere, criterii excluse (hard sau soft), și sensibilitatea λ. Omul poate corecta JSON-ul în UI înainte de scorare.
2. Fit. Pentru fiecare criteriu cerut, LLM-ul compară intrarea din dosar cu cerința și dă m\_c între 0 și 1. În prototip, pentru criteriile-listă cu număr de clipuri (nișă și teme), m\_c vine din cod: ponderea clipurilor creatorului pe temele cerute. Un criteriu fără informații primește 0.3 și e marcat „neverificat”, nu e tratat ca potrivire.
3. Risk. Pentru criteriile excluse, risk\_i este maximul peste criterii dintre severitate × încredere, unde încrederea crește cu numărul și noutatea clipurilor-dovadă. O excludere hard cu dovadă recentă (de exemplu concurent promovat luna asta) pune scorul direct pe 0.
4. Penalizarea din vecini, noisy-OR peste vecinii cu w\_ij ≥ 0.2 și risk\_j ≥ 0.3.
5. Scorul final.

```latex
fit_i = \frac{\sum_c p_c \, m_{ic}}{\sum_c p_c} \qquad penalty_i = 1 - \prod_{j \in N(i)} \big(1 - w_{ij} \, risk_j\big) \qquad score_i = fit_i \,(1 - risk_i)\,(1 - \lambda \, penalty_i)
```

| Sensibilitate brief | λ | Exemplu |
| --- | --- | --- |
| Mică | 0.3 | Băutură energizantă, gaming |
| Medie | 0.6 | Fashion, telecom |
| Mare | 0.9 | Produse pentru copii, educație, bănci |

Propagarea e la un singur hop. Dacă rămâne timp, un al doilea hop cu w\_eff = 0.5 · w\_ij · w\_jk, dar doar ca informație în UI, nu în scor, ca rezultatul să rămână explicabil. Vecinii externi fără dosar nu penalizează: riscul lor e necunoscut, nu zero, și se afișează ca „neverificat”.

## Explicabilitate și update la clip nou

Orice număr afișat trebuie să poată fi desfăcut până la clipuri. campaign\_scores.explanation păstrează descompunerea completă: contribuția fiecărui criteriu la fit, criteriul care dă risk-ul propriu, și lista vecinilor care au penalizat, fiecare cu w\_ij, risk\_j, motivul și ID-urile clipurilor. LLM-ul scrie din acest JSON o singură propoziție per penalizare, de exemplu: „−0.18: colaborări repetate cu Y (4 clipuri în ultima lună), care promovează site-uri de pariuri”. Cifrele vin din cod, nu din model.

La un clip nou, pașii sunt:

1. Ingestie: metadate, transcript, frame-uri.
2. Update dosar: LLM-ul primește starea criteriilor și clipul, întoarce doar diff-uri cu ID-ul clipului ca dovadă.
3. Interacțiuni noi: din metadate și din LLM, salvate în interactions.
4. Recalcul local: doar muchiile nodului și ale vecinilor atinși, apoi scorurile campaniilor active pentru nod și vecinii lui (un hop).
5. Eveniment către UI: ce s-a schimbat în dosar, ce muchie s-a întărit sau a apărut, cu cât s-a mișcat scorul.

Pasul 5 e momentul-cheie din demo: procesăm live un clip păstrat deoparte și juriul vede muchia și scorul schimbându-se, cu motivul afișat.

## Selectarea echipei (bonus)

Pentru o campanie cu k locuri, sistemul propune grupul care maximizează scorul total plus amplificarea între membri. Se face ultimul, doar dacă nucleul e stabil.

```latex
Obiectiv(S) = \sum_{i \in S} score_i + \beta \sum_{i, j \in S} w_{ij}
```

Algoritm greedy, suficient pentru 30–40 de noduri: pornim de la nodul cu scor maxim, adăugăm la fiecare pas nodul cu câștig marginal maxim, până la k. Exclus din start orice nod cu score sub 0.3 sau cu excludere hard. β între 0.2 și 0.3, ca amplificarea să conteze, dar să nu bage în echipă un influencer slab doar pentru că e prieten cu ceilalți. În UI echipa apare evidențiată în graf, cu scorul fiecărui membru și muchiile dintre ei.

## API și vizualizare

API-ul este GraphQL. Schema completă, cu query-urile `graph`, `edge`, `influencer`, `campaign { scores team }` și mutațiile `createCampaign`, `scoreCampaign`, `processVideo`, este în [02-contracte-api-si-date.md](02-contracte-api-si-date.md).

Pentru graf recomand Cytoscape.js sau react-force-graph. Codificarea vizuală: culoarea nodului = score pentru campania selectată (scală de la gri la verde), un contur roșu = risk propriu, mărimea = followeri, grosimea muchiei = w\_ij, muchiile care au produs penalizare colorate roșu. Click pe nod deschide dosarul cu „Nu sunt informații despre X” vizibil pe criteriile goale. Click pe muchie (query-ul `edge`) deschide lista de clipuri-dovadă cu link.

## Ore, roluri, riscuri și demo

Orele sunt relative la start. Rolurile se pot cumula dacă echipa e mică: Date (ingestie, transcriere, extracție), Graf (interacțiuni, muchii, scorare), Frontend (graf, dosar, campanii), Pitch (brief-uri, demo, slide-uri).

1. Ora 0–3. Schema în Postgres, criteriile în config, promptul de extracție a interacțiunilor. Graf: interacțiunile din metadate (colab, duet, mention, sound), fără LLM.
2. Ora 3–7. Formula muchiilor și GET /graph pe date reale. Frontend: graful afișat, chiar și cu scor fals.
3. Ora 7–12. Parsarea brief-ului, fit, risk, penalizarea, explanation. Frontend: panoul de campanie și dosarul.
4. Ora 12–16. Interacțiunile din LLM, update incremental, POST /videos/{id}/process. Calibrarea parametrilor pe perechi cunoscute.
5. Ora 16–19. Integrare completă, setul de validare, caching pentru demo. Echipa propusă doar dacă totul merge.
6. Ora 19–24. Freeze de cod la ora 21. Repetiții de demo, fallback-uri, slide-uri.

| Risc | Fallback |
| --- | --- |
| Graful iese prea rar, puține muchii | Snowball pe tag-uri încă o iterație; afișăm și muchiile de afinitate (sunet, brand) |
| LLM-ul clasifică greșit relația (de exemplu o glumă între prieteni ca un conflict) | Citat obligatoriu, la ezitare varianta mai slabă, măsurare pe setul etichetat (`08`). Un candidat clasificat greșit se poate corecta de mână, iar muchia se recalculează |
| Internet slab la locație | Toate ecranele au răspunsuri cache-uite; clipul live e preprocesat, doar scorarea rulează live |
| Penalizări care par nedrepte pentru artiști Global Records | Prag pe w și risk, decay, și explicație cu clipuri la fiecare penalizare |
| Lipsă de timp | Se taie în ordine: echipa propusă, al doilea hop, update incremental live |

Scriptul demo-ului, aproximativ 4 minute:

1. Problema în 20 de secunde: azi alegerea influencerilor se face pe intuiție și screenshot-uri.
2. Graful rosterului și dosarul unui influencer, cu „Nu sunt informații despre” pe criteriile goale.
3. Un brief real, clasamentul, și un influencer cu fit mare penalizat de un vecin, cu clipurile-sursă.
4. Clip nou procesat live: dosarul și muchia se schimbă, scorul se mișcă.
5. Echipa propusă (dacă există) și roadmap: API oficial prin parteneriat, modulul Beach, Please!, radarul de talente.
