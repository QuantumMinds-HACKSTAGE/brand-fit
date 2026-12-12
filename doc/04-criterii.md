# 04. Criteriile

Criteriile sunt dinamice: stau în `apps/api/src/config/criteria.yaml`, se încarcă în tabela `criteria` la pornire și pot fi modificate din UI prin mutația `updateCriterion`. Un criteriu nou adăugat se completează doar pentru clipurile procesate după adăugare, până la o reprocesare.

## Două feluri de criterii

Criteriile `llm` sunt extrase de model din clipuri, cu dovezi. Criteriile `computed` sunt calculate în cod din metrici și nu trec niciodată prin LLM.

| ID | Nume | Sursă | Tip | Risc |
| --- | --- | --- | --- | --- |
| nisa_teme | Nișă și teme | llm | list | nu |
| format_stil | Format și stil | llm | text | nu |
| ton_limbaj | Ton și limbaj | llm | text | nu |
| colaborari_comerciale | Colaborări comerciale | llm | list | nu |
| valori_asumate | Valori asumate public | llm | list | nu |
| muzica | Muzică folosită | llm | list | nu |
| limba_piata | Limbă și piață | llm | list | nu |
| reactia_audientei | Reacția audienței | llm | text | nu |
| performanta | Performanță | computed | scale | nu |
| crestere | Ritm de creștere | computed | scale | nu |
| frecventa_postari | Frecvența postărilor | computed | scale | nu |
| autenticitate | Autenticitate engagement | computed | scale | la cerere |

Criteriile descriu profilul influencerului. Riscul nu vine din criterii, ci din ce scrie brandul în brief: fiecare brand spune cu ce nu vrea să fie asociat („alcool sau pariuri”, „promovează Pepsi”, „fast-food”). Condiția se caută în clipurile fiecărui influencer analizat, cu mecanismul din `14-cautare-clipuri.md`, iar rezultatul (cu citat și tip de dovadă) se păstrează în `condition_checks` din `02`. Doar acest risc se propagă prin graf.

Singura excepție este `autenticitate`: un brief o poate exclude explicit, iar atunci se folosește scorul calculat, nu o căutare. Fără o astfel de cerere, anomaliile de engagement apar în dosar doar ca informație. Coloana „Risc” de mai sus spune ce criterii pot fi excluse astfel.

## Config

```yaml
- id: nisa_teme
  name: Nișă și teme
  question: Despre ce teme face conținut? Listează temele principale.
  type: list
  source: llm
  default_weight: 1.0
  is_risk: false

- id: format_stil
  name: Format și stil
  question: Ce formate folosește (skit, vlog, dans, educațional, review) și cum e calitatea producției?
  type: text
  source: llm
  default_weight: 0.6
  is_risk: false

- id: ton_limbaj
  name: Ton și limbaj
  question: Cum vorbește? Ce registru și ton are, folosește limbaj vulgar sau umor agresiv, e potrivit pentru familie?
  type: text
  source: llm
  default_weight: 0.8
  is_risk: false

- id: colaborari_comerciale
  name: Colaborări comerciale
  question: Ce branduri menționează, afișează sau promovează? Care colaborări sunt marcate ca reclamă? Pentru ce tipuri de branduri face campanii?
  type: list
  source: llm
  default_weight: 0.8
  is_risk: false

- id: valori_asumate
  name: Valori asumate public
  question: Ce cauze sau mesaje susține explicit (sport, educație, sustenabilitate, sănătate mintală)?
  type: list
  source: llm
  default_weight: 0.5
  is_risk: false

- id: muzica
  name: Muzică folosită
  question: Ce piese și artiști folosește în clipuri?
  type: list
  source: llm
  default_weight: 0.4
  is_risk: false

- id: limba_piata
  name: Limbă și piață
  question: În ce limbi vorbește și pentru ce piață pare făcut conținutul?
  type: list
  source: llm
  default_weight: 0.7
  is_risk: false

- id: reactia_audientei
  name: Reacția audienței
  question: Cum reacționează audiența în comentarii (sentiment, teme recurente, limba comentariilor)?
  type: text
  source: llm
  default_weight: 0.6
  is_risk: false

- id: performanta
  name: Performanță
  question: Views medii și engagement rate pe ultimele clipuri.
  type: scale
  source: computed
  default_weight: 0.8
  is_risk: false

- id: crestere
  name: Ritm de creștere
  question: Viteza și accelerația views și followeri.
  type: scale
  source: computed
  default_weight: 0.5
  is_risk: false

- id: frecventa_postari
  name: Frecvența postărilor
  question: Clipuri pe săptămână și regularitate.
  type: scale
  source: computed
  default_weight: 0.3
  is_risk: false

- id: autenticitate
  name: Autenticitate engagement
  question: Există anomalii între views, like-uri și comentarii care sugerează engagement cumpărat?
  type: scale
  source: computed
  default_weight: 0.7
  is_risk: true   # poate fi exclus explicit dintr-un brief; altfel doar informație
```

## Forma câmpului `value` pe tip

| Tip | Formă | Exemplu |
| --- | --- | --- |
| list | `{"items": [{"name": str, "count": int}]}`; `count` = numărul de clipuri-dovadă pentru element | `{"items": [{"name": "fitness", "count": 7}]}` |
| text | `{"text": str}` | `{"text": "umor absurd, registru colocvial"}` |
| scale | `{"value": float, "unit": str, "percentile": float}` | `{"value": 0.064, "unit": "engagement_rate", "percentile": 0.71}` |

## Regula „Nu sunt informații despre X”

O intrare are `status = fara_informatii` dacă nu are nicio dovadă în `evidence`. Renderer-ul afișează atunci textul fix `Nu sunt informații despre {name}.`, indiferent ce conține `summary`. Regula e aplicată în cod, nu cerută modelului.

La o condiție exclusă de un brand, lipsa potrivirilor nu înseamnă „sigur”, ci „nu a fost găsit”: textul afișat este `Nu sunt informații despre „{condiție}” în {n} clipuri analizate.` Diferența contează în fața unui brand.

## Vocabularul vizual

Detectorul vizual (`02`, VisualDetections) etichetează ce se vede în cadre cu una dintre categoriile de mai jos. Categoriile descriu conținutul, nu sunt risc și nu sunt criterii: o detecție confirmată intră în `VideoPackage` și devine text în care caută atât extragerea dosarului, cât și căutarea unei condiții din brief. Un brand care exclude „alcool” găsește și paharul confirmat vizual.

`alcool`, `tutun_vape`, `pariuri`, `violenta`, `continut_politic`, `droguri`, `continut_sexual`, `controversa`, `gest_obscen`, `simbol_controversat`, `simbol_religios`, `logo_brand`.

`logo_brand` servește criteriului `colaborari_comerciale`, cu numele mărcii în `label`. `simbol_religios` și `continut_politic` spun ce apare în clip, nu ce crede omul.

## Verificarea de fond

La adăugarea unui influencer (și apoi după fiecare clip nou), sistemul face o verificare de fond, independentă de campanii: caută în clipuri semnalele de mai jos și întrebările din brief-ul de urmărire, cu mecanismul din `14`, și le descrie în limbaj natural. Rezultatul nu intră în dosar și nici în scor; scorul unei campanii folosește doar condițiile excluse de brandul ei.

| Cheie | Etichetă | Întrebarea căutată |
| --- | --- | --- |
| alcool | Alcool | Apare alcool în clipuri? |
| tutun_vape | Tutun sau vape | Apar tutun sau vape în clipuri? |
| pariuri | Pariuri | Apar pariuri sau case de pariuri în clipuri? |
| droguri | Droguri | Apar droguri în clipuri? |
| violenta | Violență | Apare violență în clipuri? |
| continut_sexual | Conținut sexual explicit | Apare conținut sexual explicit în clipuri? |
| continut_politic | Subiecte politice | Apar subiecte politice în clipuri? |
| controversa | Controverse | Apar controverse sau scandaluri în jurul clipurilor? |
| gest_obscen | Gesturi obscene | Apar gesturi obscene în clipuri? |
| simbol_controversat | Simboluri controversate | Apar simboluri controversate sau ofensatoare în clipuri? |

`simbol_religios` și `logo_brand` nu sunt semnale de verificare: primul ar transforma o credință în „flag”, al doilea ține de `colaborari_comerciale`. Lista stă în `apps/api/src/config/background.yaml`, ca și criteriile.

Reguli de afișare, aceleași ca în dosar și în căutare:

1. Fiecare semnal găsit are clipurile, citatele și tipul dovezii; sub certitudinea 0.8 se arată „de verificat”.
2. Un semnal negăsit se afișează „Nu sunt informații despre „X” în n clipuri analizate”: negăsit, nu sigur.
3. Rezumatul în limbaj natural (3–6 propoziții) îl scrie LLM-ul doar din rezultatele calculate; cifrele vin din cod și nu atribuie convingeri persoanei.

## Ce nu devine criteriu

Nu adăugăm criterii care deduc lucruri despre persoană: religie, orientare sexuală, sănătate, convingeri politice, etnie, vârstă exactă. „Conținut politic prezent în clipuri” este acceptabil, „are convingeri de dreapta” nu este.
