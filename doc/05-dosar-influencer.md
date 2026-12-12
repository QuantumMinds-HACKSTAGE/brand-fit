# 05. Dosarul influencerului (cazierul)

Dosarul este profilul unui influencer: cum vorbește, despre ce face conținut, ce formate folosește, ce campanii a făcut și pentru ce tipuri de branduri, cum reacționează audiența, plus cifrele calculate. Stă structurat, câte o intrare per criteriu în `dossier_entries`, iar fiecare informație are clipurile din care vine. Descrierea în limbaj natural se regenerează din aceste intrări. Modelul nu rescrie niciodată dosarul întreg: întoarce doar modificări cu dovezi.

Dosarul nu conține risc. Riscul ține de o campanie și vine din ce exclude brandul (`04-criterii.md`); apare doar pe pagina de scor a campaniei.

## De ce structurat

Dacă un LLM rescrie un text liber după fiecare clip, după 20–30 de update-uri informațiile vechi se pierd sau se deformează, iar afirmațiile nu mai pot fi legate de clipuri. Cu intrări pe criterii și dovezi, fiecare propoziție din dosar duce la clipul din care vine.

## Update per clip

Profilul se actualizează după fiecare clip nou procesat, din clipul complet.

1. Un clip intră la procesare când are transcriere (fișierul există, chiar dacă `text` e gol). Detecțiile vizuale și comentariile se folosesc dacă există.
2. `extractor.ts` trimite modelului tot `VideoPackage` (descriere, hashtag-uri, mențiuni, sunet, cifre, transcript, detecții confirmate, cadre, comentarii) și starea curentă a criteriilor `llm` (doar `value` și `summary`, fără dovezile complete, ca promptul să rămână scurt).
3. Modelul răspunde cu un `DossierDiff`, după `prompts/extragere-dosar.md`.
4. `merger.ts` validează diff-ul cu zod și respinge, cu motivul notat în `ingest_rejects`: update fără `quote`, criteriu necunoscut sau calculat, `evidence_type` în afara listei, `video_id` diferit de clipul procesat.
5. Fiecare update valid adaugă o dovadă `{video_id, item, quote, evidence_type, posted_at}`. Dovezile sunt unice pe `(video_id, item)`: același clip nu poate confirma de două ori același element.
6. `value` se calculează din dovezi, nu se incrementează: la criteriile `list`, `count` al fiecărui element este numărul de clipuri-dovadă; la criteriile `text`, `value.text` este cel mai recent `summary` cu dovadă. `status = are_informatii` dacă există cel puțin o dovadă.

| Acțiune | Efect |
| --- | --- |
| add | Element nou, cu prima lui dovadă |
| reinforce | Încă o dovadă pentru un element existent |
| contradict | Element nou care contrazice unul vechi; ambele rămân, fiecare cu datele dovezilor lui, iar `summary` menționează schimbarea, de exemplu „până în octombrie promova X, din noiembrie promovează Y” |

7. `summary` per criteriu se regenerează doar pentru criteriile modificate, dintr-un apel scurt care primește `value` și ultimele dovezi.
8. Criteriile `computed` se recalculează în `metrics.ts` după fiecare clip, fără LLM.
9. Dacă s-a schimbat ceva, descrierea profilului se regenerează (vezi „Descrierea profilului”).

Clipurile unui influencer se procesează strict în ordine cronologică, ca `contradict` să aibă sens.

## Reluare și reversibilitate

- Un clip deja procesat (`processed_at` completat) se sare.
- Reprocesarea forțată a unui clip (de exemplu când îi apar detecțiile vizuale după prima procesare) șterge întâi toate dovezile lui din toate criteriile, recalculează `value`, apoi îl procesează din nou. Rezultatul e același ca la prima procesare, fără dubluri.
- Pentru că `value` vine din dovezi, ștergerea dovezilor unui clip readuce exact starea de dinainte.

## Încrederea

Fiecare dovadă are o certitudine dată de tipul ei (`02`, DossierDiff): reclamă marcată 1.0, mențiune explicită 0.8, doar în cadru 0.6, ambiguu 0.3. Încrederea unei intrări combină dovezile noisy-OR, cu decay pe vechime (problems.md, 12):

```latex
confidence = 1 - \prod_k \big(1 - c_k \cdot 0.5^{\,v_k / 90}\big)
```

unde `c_k` este certitudinea dovezii k și `v_k` vârsta ei în zile. O reclamă marcată recentă dă aproape 1; o singură mențiune ambiguă veche de 6 luni dă 0.075. Același timp de înjumătățire ca la muchii, ca scorurile să fie coerente.

La criteriile calculate, încrederea este `min(1, clipuri folosite / 20)`, pentru că se calculează pe ultimele 20 de clipuri.

Aceeași formulă se aplică potrivirilor găsite pentru o condiție exclusă dintr-un brief (`condition_checks`).

## Descrierea profilului

6–10 propoziții grupate pe teme: `vorbire` (cum vorbește, ton, registru), `teme`, `formate`, `campanii` (ce branduri și ce tipuri de campanii), `audienta`, `muzica_limba`. Contractul este `ProfileDescription` din `02`, salvat în `influencer_profiles`.

1. Se regenerează după fiecare clip care a schimbat o intrare, dintr-un apel LLM care primește doar intrările cu `status = are_informatii` (`value`, `summary` și ID-urile clipurilor-dovadă), niciodată descrierea veche.
2. Fiecare propoziție are cel puțin un `video_id`, iar toate trebuie să fie printre dovezile din dosar; altfel propoziția se respinge.
3. Cifrele din propoziții vin din `value` (de exemplu „în 3 din 26 de clipuri”), nu le inventează modelul.

## Randarea

Pagina dosarului are două părți:

1. Descrierea profilului, propoziție cu propoziție, cu link-uri spre clipurile-sursă.
2. Câte o secțiune per criteriu: `summary`, apoi numărul de clipuri-dovadă cu link-uri. Pentru intrările fără dovezi, textul fix din `04-criterii.md`. Dovezile cu certitudine sub 0.8 apar marcate „de verificat”, nu ca afirmație (problems.md, 22). Fiecare dovadă își arată tipul (`Evidence.evidenceType` în `02`).

Exemplu de secțiune:

> **Colaborări comerciale.** Reclame marcate pentru Superbet în 2 din 26 de clipuri analizate, ultima acum 12 zile. Dovezi: [clip 1], [clip 2].
>
> **Valori asumate public.** Nu sunt informații despre Valori asumate public.

## Metricile calculate

| Criteriu | Calcul |
| --- | --- |
| performanta | Mediana views pe ultimele 20 de clipuri; engagement rate = (likes + comments + shares) / views; percentila față de setul analizat |
| crestere | Panta regresiei liniare pe log(views) pe ultimele 20 de clipuri, ordonate după dată. Followerii lipsesc din metadatele yt-dlp, deci nu intră în calcul până nu există o sursă pentru ei |
| frecventa_postari | Clipuri pe săptămână pe ultimele 8 săptămâni și coeficientul de variație al intervalelor dintre postări |
| autenticitate | Abatere față de raportul tipic likes/views și comments/likes din set; vârfuri izolate de views fără creștere de comentarii. Rezultatul e un scor de anomalie 0–1, nu o acuzație |

Dovezile unui criteriu calculat sunt clipurile folosite în calcul. Sub 3 clipuri, intrarea rămâne `fara_informatii`.

În UI, autenticitatea se afișează ca „anomalii de engagement”, cu metricile care au declanșat-o, nu ca „followeri falși”.
