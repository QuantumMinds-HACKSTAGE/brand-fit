# 04. Criteriile

Criteriile sunt dinamice: stau în `apps/api/src/config/criteria.yaml`, se încarcă în tabela `criteria` la pornire și pot fi modificate din UI prin mutația `updateCriterion`. Un criteriu nou adăugat se completează doar pentru clipurile procesate după adăugare, până la o reprocesare.

## Două feluri de criterii

Criteriile `llm` sunt extrase de model din clipuri, cu dovezi. Criteriile `computed` sunt calculate în cod din metrici și nu trec niciodată prin LLM.

| ID | Nume | Sursă | Tip | Risc |
| --- | --- | --- | --- | --- |
| nisa_teme | Nișă și teme | llm | list | nu |
| format_stil | Format și stil | llm | text | nu |
| ton_limbaj | Ton și limbaj | llm | text | nu |
| brand_safety | Brand safety | llm | flags | da |
| colaborari_comerciale | Colaborări comerciale | llm | list | da |
| valori_asumate | Valori asumate public | llm | list | nu |
| muzica | Muzică folosită | llm | list | nu |
| limba_piata | Limbă și piață | llm | list | nu |
| reactia_audientei | Reacția audienței | llm | text | nu |
| performanta | Performanță | computed | scale | nu |
| crestere | Ritm de creștere | computed | scale | nu |
| frecventa_postari | Frecvența postărilor | computed | scale | nu |
| autenticitate | Autenticitate engagement | computed | scale | da |

Criteriile marcate „risc” pot fi folosite în `excluded` din brief și sunt singurele care se propagă prin graf.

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
  question: Ce registru și ton are? Folosește limbaj vulgar sau umor agresiv? E potrivit pentru familie?
  type: text
  source: llm
  default_weight: 0.8
  is_risk: false

- id: brand_safety
  name: Brand safety
  question: Apar alcool, tutun sau vape, pariuri, violență, conținut politic, droguri, conținut sexual explicit, gesturi obscene, simboluri controversate sau religioase, ori controverse?
  type: flags
  source: llm
  default_weight: 1.0
  is_risk: true
  flags: [alcool, tutun_vape, pariuri, violenta, continut_politic, droguri, continut_sexual, controversa, gest_obscen, simbol_controversat, simbol_religios]

- id: colaborari_comerciale
  name: Colaborări comerciale
  question: Ce branduri menționează, afișează sau promovează? Care colaborări sunt marcate ca reclamă?
  type: list
  source: llm
  default_weight: 0.8
  is_risk: true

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
  is_risk: true
```

## Forma câmpului `value` pe tip

| Tip | Formă | Exemplu |
| --- | --- | --- |
| list | `{"items": [{"name": str, "count": int}]}` | `{"items": [{"name": "fitness", "count": 7}]}` |
| text | `{"text": str}` | `{"text": "umor absurd, registru colocvial"}` |
| flags | `{"flags": {flag: count}}` | `{"flags": {"alcool": 2}}` |
| scale | `{"value": float, "unit": str, "percentile": float}` | `{"value": 0.064, "unit": "engagement_rate", "percentile": 0.71}` |

## Regula „Nu sunt informații despre X”

O intrare are `status = fara_informatii` dacă nu are nicio dovadă în `evidence`. Renderer-ul afișează atunci textul fix `Nu sunt informații despre {name}.`, indiferent ce conține `summary`. Regula e aplicată în cod, nu cerută modelului.

Pentru `brand_safety`, lipsa flag-urilor după multe clipuri procesate nu înseamnă „sigur”, ci „nu au fost găsite”. Renderer-ul afișează: `Nu au fost găsite semnale de brand safety în {n} clipuri analizate.` Diferența contează în fața unui brand.

## Ce nu devine criteriu

Nu adăugăm criterii care deduc lucruri despre persoană: religie, orientare sexuală, sănătate, convingeri politice, etnie, vârstă exactă. „Conținut politic prezent în clipuri” este acceptabil, „are convingeri de dreapta” nu este.
