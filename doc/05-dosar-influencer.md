# 05. Dosarul influencerului

Dosarul este stocat structurat, câte o intrare per criteriu în `dossier_entries`. Textul în limbaj natural se generează din aceste intrări la afișare. Modelul nu rescrie niciodată dosarul întreg, ci întoarce doar modificări cu dovezi.

## De ce structurat

Dacă un LLM rescrie un text liber după fiecare clip, după 20–30 de update-uri informațiile vechi se pierd sau se deformează, iar afirmațiile nu mai pot fi legate de clipuri. Cu intrări pe criterii și dovezi, fiecare propoziție din dosar duce la clipul din care vine.

## Update per clip

1. `extractor.ts` primește `VideoPackage` și starea curentă a criteriilor `llm` (doar `summary` și `value`, fără dovezile complete, ca promptul să rămână scurt).
2. Modelul răspunde cu un `DossierDiff`, după `prompts/extragere-dosar.md`.
3. `merger.ts` validează diff-ul cu schema zod `DossierDiff`. Respinge update-urile fără `quote` și pe cele cu `criterion_id` necunoscut.
4. Pentru fiecare update valid:

| Acțiune | Efect |
| --- | --- |
| add | Adaugă elementul în `value`, adaugă dovada, `status = are_informatii` |
| reinforce | Crește contorul elementului și adaugă dovada |
| contradict | Păstrează ambele variante, fiecare cu datele ei; `summary` menționează schimbarea, de exemplu „până în octombrie promova X, din noiembrie promovează Y” |

5. `summary` per criteriu se regenerează doar pentru criteriile modificate, dintr-un apel scurt care primește `value` și ultimele dovezi.
6. Criteriile `computed` se recalculează în `metrics.ts` după fiecare clip, fără LLM.

Clipurile unui influencer se procesează strict în ordine cronologică, ca `contradict` să aibă sens.

## Încrederea

```
confidence = min(1, n_dovezi / 5) × 0.5^(zile_de_la_ultima_dovadă / 90)
```

Cinci dovezi recente dau încredere maximă. O singură dovadă veche de 6 luni dă 0.05. Același timp de înjumătățire ca la muchii, ca scorurile să fie coerente.

## Randarea

Textul dosarului are două părți:

1. Un paragraf de sinteză de 3–4 propoziții, scris de LLM din intrările cu `status = are_informatii`. Se regenerează doar când se schimbă o intrare.
2. Câte o secțiune per criteriu: `summary`, apoi numărul de clipuri-dovadă cu link-uri. Pentru intrările fără dovezi, textul fix din `04-criterii.md`.

Exemplu de secțiune:

> **Brand safety.** Apare cu alcool în 2 din 26 de clipuri analizate, ambele skit-uri de petrecere. Nu apar pariuri, tutun sau conținut politic. Dovezi: [clip 1], [clip 2].
>
> **Valori asumate public.** Nu sunt informații despre Valori asumate public.

## Metricile calculate

| Criteriu | Calcul |
| --- | --- |
| performanta | Mediana views pe ultimele 20 de clipuri; engagement rate = (likes + comments + shares) / views; percentila față de setul analizat |
| crestere | Panta regresiei liniare pe log(views) pe ultimele 20 de clipuri, ordonate după dată; plus followeri din snapshot-urile zilnice, dacă există |
| frecventa_postari | Clipuri pe săptămână pe ultimele 8 săptămâni și coeficientul de variație al intervalelor dintre postări |
| autenticitate | Abatere față de raportul tipic likes/views și comments/likes din set; vârfuri izolate de views fără creștere de comentarii. Rezultatul e un scor de anomalie 0–1, nu o acuzație |

În UI, autenticitatea se afișează ca „anomalii de engagement”, cu metricile care au declanșat-o, nu ca „followeri falși”.
