# Jurnalul deciziilor

O linie per decizie. Cea mai nouă sus. Înainte să redeschideți o discuție, citiți aici dacă a fost deja tranșată.

| Data | Decizie | Motiv | Cine |
| --- | --- | --- | --- |
| 2026-12-12 | Flag-uri noi la `brand_safety`: `gest_obscen`, `simbol_controversat`, `simbol_religios`. Contracte noi în `02`: `Transcript` și `VisualDetections` | Semnalele vizuale (gesturi, simboluri, NSFW) nu apar în transcript; trebuie găsite în cadre și verificate înainte să devină dovadă | David |
| 2026-12-12 | Detecțiile vizuale au stări: `candidate` → `confirmed` sau `rejected`. Doar cele `confirmed` pot fi dovadă în dosar | Un fals pozitiv despre un om real e mai grav decât o detecție ratată (vezi `problems.md`, 22) | David |
| 2026-12-12 | Transcrierea se face cu ElevenLabs Scribe v3, pe toate clipurile, cele mai noi întâi | Cea mai bună calitate pe română dintre variantele comparate în `13` | David |
| 2026-12-12 | Clipurile TikTok se descarcă cu `yt-dlp`, distribuit pe mașinile echipei (`tools/download/dl.py`), toate postările de la 2026-09-12, varianta 1080p; totul ajunge pe computebox în `/srv/brandfit` | Fără cost, fără conturi TikTok; varianta 1080p e singura cu audio de 64 kbps | David |
| 2026-12-12 | Rădăcina monorepo-ului și `packages/shared` (schema GraphQL copiată din 02, `codegen.ts`, zod pentru `ParsedBrief` și `ScoreExplanation`) au fost create odată cu site-ul, pe branch-ul `frontend/ui`. Graf completează codegen-ul cu tipurile resolverelor | Site-ul avea nevoie de codegen ca să pornească | Vlad |
| 2026-12-12 | Mock-urile site-ului execută schema GraphQL reală în browser (`apps/web/mocks`), cu formulele din plan-graf și o monitorizare simulată; conturile din mock-uri sunt fictive | Răspunsurile mock au garantat forma din 02, iar demo-ul live se poate repeta fără API | Vlad |
| 2026-12-12 | Căutare în clipurile unui influencer cu întrebări libere și criterii custom urmărite (`14-cautare-clipuri.md`). Întrebările despre convingerile persoanei se reformulează în întrebări despre conținut, iar cele despre orientare, sănătate, etnie sau vârstă se refuză | Brandurile vor verificări punctuale; regula de a nu deduce atribute sensibile se aplică și textului liber | Vlad |
| 2026-12-12 | Pagina de probă de pe `brandfit.algoritmus.ro` rulează pe nginx instalat direct pe gazdă, cu certificat Let's Encrypt (certbot). Rămâne de ales la deploy-ul aplicației: nginx ca reverse proxy sau Caddy în Compose | Aveam nevoie de domeniu și HTTPS funcționale înainte să existe aplicația | David |
| 2026-12-12 | API GraphQL (Mercurius peste Fastify, schema SDL în `packages/shared`, graphql-codegen, urql); Postgres rămâne baza de date; graful tot în memorie | Site-ul cere dintr-o interogare datele legate; alerte live prin subscription | Andrei |
| 2026-12-12 | Monitorizare automată o dată pe săptămână (luni 06:00), plus actualizare la cerere per influencer sau pentru toate conturile | Cost mic pe date publice; la cerere acoperă nevoile urgente | Andrei |
| 2026-12-12 | Demo-ul de monitorizare rulează în DEMO_MODE pe clipurile rezervate, nu pe Apify | Nu putem aștepta o săptămână și nu depindem de internet | |
| 2026-12-12 | Stack TypeScript: monorepo pnpm, Next.js, Fastify, zod comun, Postgres + Drizzle, graphology, Cytoscape.js; server Hetzner cu Docker Compose | Un singur limbaj pentru toată echipa; contractele validate la fel în site și API | Andrei |
| 2026-12-12 | Prompturile v1 stau în `doc/prompts/`; când intră în cod se copiază în `apps/api/src/prompts/`, care devine sursa | Documentația nu trebuie să fie dependență la rulare | |
| 2026-12-12 | Fără recunoaștere facială; o persoană se leagă de un nod doar prin tag, mențiune sau nume rostit | Date biometrice, risc legal și de imagine | |
| 2026-12-12 | Fără criterii care deduc atribute personale sensibile | Legal și etic, contează în fața juriului | |
| 2026-12-12 | Dosarul e stocat structurat pe criterii; textul se generează la afișare | Rescrierea textului liber pierde informație și nu păstrează dovezile | |
| 2026-12-12 | „Nu sunt informații despre X” se aplică în cod, pe baza lipsei dovezilor | Modelul nu poate inventa informații fără sursă | |
| 2026-12-12 | Doar riscul se propagă prin graf, nu lipsa de potrivire | Un vecin din altă nișă nu face pe nimeni mai puțin potrivit | |
| 2026-12-12 | Penalizare noisy-OR, un singur hop, prag w ≥ 0.2 și risk ≥ 0.3 | Mărginită în [0,1], explicabilă, nu pedepsește sociabilitatea | |
| 2026-12-12 | Ponderile muchiilor se calculează din interacțiuni, nu le pune modelul | Reproductibil și ajustabil fără reprocesare | |
| 2026-12-12 | Date publice prin Apify pentru TikTok și Instagram, API oficial pentru YouTube și Spotify | Accesul oficial TikTok/Meta nu se obține în timp util | |
| 2026-12-12 | Cifrele vin din cod, LLM-ul scrie doar text din JSON-uri calculate | Evităm cifre halucinate în demo | |
