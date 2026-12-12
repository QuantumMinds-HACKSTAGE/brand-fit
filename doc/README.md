# brand-fit: documentația proiectului

Sistem de monitorizare și verificare a compatibilității influencerilor cu campanii, construit pentru Global Records la HACKSTAGE (12–13 decembrie 2026, București).

Fiecare influencer are un dosar în limbaj natural, actualizat de un LLM după fiecare clip, cu dovezi. Din aceleași clipuri construim un graf al relațiilor dintre influenceri. Pentru un brief de campanie, fiecare influencer primește un scor 0–1, penalizat de vecinii riscanți, explicabil până la clipurile-sursă.

## Ordinea de citire

| Fișier | Ce conține | Cine îl citește obligatoriu |
| --- | --- | --- |
| [00-viziune-si-demo.md](00-viziune-si-demo.md) | Problema, utilizatorul, povestea demo-ului | Toți |
| [01-arhitectura.md](01-arhitectura.md) | Componente, flux de date, stack, structura repo-ului | Toți |
| [02-contracte-api-si-date.md](02-contracte-api-si-date.md) | Schema DB, JSON-urile dintre componente, schema GraphQL | Toți |
| [03-ingestie-date.md](03-ingestie-date.md) | Seed-uri, snowball, scraping, ffmpeg, speech to text | Date |
| [04-criterii.md](04-criterii.md) | Criteriile dinamice și config-ul lor | AI, Graf |
| [05-dosar-influencer.md](05-dosar-influencer.md) | Dosarul: structură, update per clip, randare | AI, Frontend |
| [plan-graf-influenceri.md](plan-graf-influenceri.md) | Muchii, scorare, penalizare, echipa propusă | Graf, Frontend |
| [06-frontend.md](06-frontend.md) | Ecrane, componente, operațiile GraphQL folosite | Frontend |
| [07-plan-echipa.md](07-plan-echipa.md) | Roluri, ore, puncte de integrare, convenții git | Toți |
| [08-validare.md](08-validare.md) | Setul etichetat manual și metricile de precizie | AI, Pitch |
| [09-pitch-si-intrebari.md](09-pitch-si-intrebari.md) | Slide-uri, fallback-uri, răspunsuri pregătite | Pitch, toți înainte de demo |
| [10-monitorizare.md](10-monitorizare.md) | Rularea săptămânală și la cerere, alerte, raport, stream live | Date, Frontend |
| [11-infrastructura.md](11-infrastructura.md) | Serverele, specificații, chei SSH, ce era deja pe mașini, site-ul de probă | Toți cei cu acces SSH |
| [12-analiza-farmos.md](12-analiza-farmos.md) | Ce refolosim din proiectul farmos pentru descărcare și transcriere, și ce nu se potrivește la volum mare | Date |
| [13-cercetare-descarcare-transcriere.md](13-cercetare-descarcare-transcriere.md) | Teste și recomandări: descărcare TikTok în volum, alegerea modelului de transcriere | Date, AI |
| [14-cautare-clipuri.md](14-cautare-clipuri.md) | Căutare în clipurile unui influencer cu întrebări libere, criterii custom urmărite, ce nu deducem despre persoane | Frontend, AI, Graf |
| [../tools/download/README.md](../tools/download/README.md) | Descărcarea distribuită TikTok: comanda pe care o rulează fiecare coleg | Toți |
| [decizii.md](decizii.md) | Jurnalul deciziilor | Toți, înainte să redeschideți o discuție |
| [prompts/](prompts/) | Prompturile v1, fiecare cu schema de output | AI |

## Reguli pentru documentație

1. `02-contracte-api-si-date.md` este sursa unică pentru scheme și JSON-uri. Dacă schimbi un contract, îl schimbi acolo întâi și anunți pe grup.
2. O decizie care schimbă munca altcuiva intră în `decizii.md`, cu o linie.
3. Ipotezele marcate cu **IPOTEZĂ** se confirmă sau se corectează în primele 30 de minute.

## Ipoteze de confirmat

Stack: TypeScript peste tot, monorepo pnpm cu site Next.js, API GraphQL (Fastify + Mercurius) și contracte comune; Postgres cu Drizzle; serverul pe un VPS Hetzner cu Docker Compose. Detalii în `01-arhitectura.md`.

**IPOTEZĂ** Echipa are patru roluri: Date, AI, Graf, Frontend/Pitch. Dacă sunteți mai puțini, rolurile se cumulează conform `07-plan-echipa.md`.
