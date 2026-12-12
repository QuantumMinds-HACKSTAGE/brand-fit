# 10. Monitorizarea

Sistemul verifică automat, o dată pe săptămână, toate conturile urmărite. Procesează clipurile noi, actualizează dosarele, graful și scorurile campaniilor active, apoi generează alerte și un raport săptămânal. Între rulări, oricine poate cere actualizarea imediată a unui singur influencer.

## Trei moduri de rulare

| Mod | Declanșare | Ce verifică |
| --- | --- | --- |
| Săptămânal | Automat, luni la 06:00 (Europe/Bucharest), node-cron `cron.schedule('0 6 * * 1', run, { timezone: 'Europe/Bucharest' })` | Toate conturile cu `is_analyzed = true` |
| La cerere, un influencer | Butonul „Actualizează” din dosar, mutația `refreshInfluencer` | Un singur cont |
| La cerere, toate conturile | Butonul „Rulează monitorizarea acum”, mutația `runMonitoring` | Toate conturile, la fel ca rularea săptămânală |

Toate trei folosesc aceeași funcție, `run(accounts, trigger)` din `apps/api/src/services/monitoring/runner.ts`.

## Pașii unei rulări

1. Se creează un rând în `monitoring_runs` cu `status = running`.
2. Pentru fiecare cont: se salvează un snapshot de profil în `influencer_snapshots` și se cer postările din ultimele 8 zile (o zi de suprapunere, ca să nu pierdem nimic la limita săptămânii).
3. Clipurile care nu există în `videos` trec prin pipeline-ul obișnuit: descărcare, audio, frame-uri, transcriere, pachet, dosar, interacțiuni. Ordinea este cronologică per influencer.
4. Se salvează scorurile curente ale campaniilor active, apoi se recalculează muchiile și scorurile.
5. Regulile de alertă compară starea dinainte și de după rulare și scriu în `alerts`.
6. LLM-ul scrie raportul săptămânal din alertele și diferențele rulării, după `prompts/raport-saptamanal.md`.
7. Rularea se închide cu `status = done` sau `failed`, plus contoarele. Un cont care eșuează nu oprește rularea.

## Reguli de alertă

| Tip | Condiție | Severitate |
| --- | --- | --- |
| brand_safety_nou | Un flag de brand safety apare pentru prima dată sau după 90 de zile fără el | mare |
| concurent_promovat | Un brand din `excluded` al unei campanii active apare în `colaborari_comerciale` | mare |
| asociere_riscanta | O muchie nouă sau întărită cu cel puțin 0.2 spre un nod cu `risk ≥ 0.3` | medie |
| scadere_scor | Scorul pentru o campanie activă scade cu cel puțin 0.1 sau trece sub 0.5 | medie |
| anomalie_engagement | `autenticitate` crește cu cel puțin 0.2 față de rularea anterioară | medie |
| crestere_rapida | Views mediane sau followeri cresc cu peste 30% față de săptămâna anterioară | informativ |
| inactivitate | Niciun clip nou în ultimele 14 zile | informativ |
| criteriu_custom | Un clip nou se potrivește cu un criteriu custom urmărit pentru influencer (`14-cautare-clipuri.md`) | medie |

Fiecare alertă are clipurile care au declanșat-o. O alertă fără dovadă nu se creează, cu excepția `inactivitate` și `crestere_rapida`, care se bazează pe snapshot-uri.

## Raportul săptămânal

O pagină per rulare, cu trei părți: ce s-a schimbat la campaniile active (scoruri și alerte), influencerii cu cele mai mari schimbări în dosar și creșterile notabile. Textul e scris de LLM, dar cifrele vin din cod.

## Timp real în UI

Alertele noi ajung în UI prin subscription-ul GraphQL `monitoringEvents`, pe WebSocket, fără refresh. Același subscription anunță începutul și sfârșitul unei rulări, progresul ei (conturi verificate și clipuri noi) și schimbările de scor. `events.ts` publică fiecare eveniment în pubsub-ul Mercurius.

## Demo

Rularea săptămânală nu poate fi așteptată în demo, așa că demo-ul folosește „Rulează monitorizarea acum” cu `DEMO_MODE=true`. În acest mod, runner-ul nu cheamă Apify. Tratează clipurile rezervate (cele cu `processed_at = null` din `03-ingestie-date.md`) ca fiind postările noi ale săptămânii. Juriul vede progresul rulării, alertele apărând live în panoul „Activitate” și scorul care se schimbă, toate pe date reale.

În pitch spunem: „sistemul verifică automat săptămânal, iar orice profil poate fi actualizat la cerere”. Cu acces oficial la platforme, frecvența poate crește fără schimbări de arhitectură.

## Cost

O rulare săptămânală înseamnă un apel de profil și unul de postări per cont, plus procesarea clipurilor noi. **DE COMPLETAT** costul măsurat al unei rulări pentru setul de demo.
