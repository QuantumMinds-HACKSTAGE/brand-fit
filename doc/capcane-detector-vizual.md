# Capcane la detecția vizuală și la etichetare (David)

Ce a mers prost sau slab pe 2026-12-12, cu cifre, ca să știm ce trebuie să facă mai bine un detector automat. Pentru demo, detecțiile confirmate vin din evaluarea cu agenți; mai jos e de ce nu ne putem baza încă pe detector singur.

## 1. Ce a dat detectorul v1 (`tools/detect`)

Clasificator pe tot cadrul (SigLIP, zero-shot), 1 cadru la 2 secunde, cadre de 448 px, plus OCR pe candidații de logo. 6.719 clipuri scanate, 1.182 de candidați.

| Categorie | Evaluați | Confirmați | Rată |
| --- | --- | --- | --- |
| logo_brand | 336 | 206 | 61% |
| simbol_religios | 26 | 15 | 58% |
| alcool | 60 | 12 | 20% |
| pariuri | 27 | 1 | 4% |
| gest_obscen | 46 | 0 | 0% |
| continut_sexual | 36 | 0 | 0% |
| droguri | 25 | 0 | 0% |
| tutun_vape | 17 | 0 | 0% |
| violenta | 6 | 0 | 0% |

1. **Clasificarea pe tot cadrul nu găsește obiecte mici.** O țigară, un pahar sau un gest ocupă câteva procente din cadru; scorul e dominat de scenă. De aici 0 confirmări la gesturi, tutun, droguri.
2. **Logo-urile merg doar pentru că le ajută OCR-ul.** Din 206 logo-uri confirmate, 130 au textul brandului citit în cadru. Celelalte 76 (embleme de mașini, sigle fără text) au fost recunoscute de evaluator, nu de detector.
3. **Conținutul sexual: 0 din 36.** Modelul marchează piele, costume de baie, sală de sport. Pragul nu separă nimic util.
4. **Pariuri: 1 din 27.** Marchează orice ecran cu cifre sau teren de fotbal.
5. **Alcool: 20%.** Marchează orice pahar sau sticlă (apă, suc, cafea).
6. **Momentul e cu aproximativ 1 secundă prea devreme** față de ce se vede în clip.
7. **Aproape-dubluri.** Același obiect apare ca mai mulți candidați în același clip (de exemplu Ferrari de 6 ori, Alfa Romeo de 3 ori într-un lot). Trebuie grupare pe clip și brand.
8. **Cadre de 448 px.** Textul mic nu se poate citi; evaluatorii au avut nevoie de cadre tăiate din video la mărime întreagă.
9. **1 cadru la 2 secunde** ratează ce apare mai puțin de 2 secunde.
10. **Postările foto (328) nu au video** și nu sunt scanate deloc.

## 2. Poziția în cadru (dreptunghiul)

1. Clasificatorul pe tot cadrul nu dă poziție. Dreptunghiul exact există doar unde OCR a citit numele brandului (130 de detecții, `box_source = ocr_label`).
2. Pentru rest, dreptunghiul vine din fereastra care seamănă cel mai mult cu categoria (`siglip_window`). Verificat pe două cadre cu bere: într-unul acoperă 4 din 6 pahare, în celălalt nimerește paharele de jos și ratează paharul din mâna persoanei. Scorurile ferestrei sunt mici (0,16–0,17). E o zonă, nu un obiect.
3. Lent pe CPU: aproximativ 25 de detecții la 5 minute.
4. Un detector de obiecte cu vocabular deschis ar da dreptunghiuri reale; nu a fost rulat cu acest scop.

## 3. Textul din cadru (OCR)

1. Subtitrările și textul de montaj sunt citite ca text de brand.
2. Textul în oglindă (clipuri filmate cu camera frontală) se citește greșit sau deloc.
3. Text pe ecrane din cadru (un brand într-un tab de browser pe telefon) a fost confirmat ca logo; e discutabil dacă e o apariție de brand.
4. Cuvinte obișnuite pe firme („SOLAR”) pot fi luate drept brand.
5. Un nume citit nu spune dacă brandul e promovat, folosit sau doar în fundal; de aceea evaluatorul adaugă `placement`.

## 4. Detectorul v2 (`tools/detect2`)

Detector de obiecte cu vocabular deschis, OCR pe cadre cheie și un model de verificare pe fiecare candidat.

1. **A rulat doar prima etapă.** Verificatorul nu a pornit: nu încape în 8 GB de memorie video împreună cu Whisper, iar agentul care îl conducea a rămas fără buget.
2. **Doar cadre cheie, unul la aproximativ 6,5 secunde,** ca să încapă în timp. Ce stă pe ecran sub 6 secunde poate lipsi.
3. **Aproape nimic găsit:** 9 candidați în peste 5.400 de clipuri (alcool 5, tutun 3, pariuri 1), față de 1.182 la v1. Ori pragurile sunt prea stricte, ori vocabularul nu se potrivește; nu am măsurat care.
4. **Nicio cifră de precizie.** Evaluarea față de verdictele existente nu a fost raportată.
5. Workerul de pe a treia mașină a murit după 48 de clipuri, fără jurnal.
6. Workerul de transcriere de pe a patra mașină s-a oprit cu 7 minute înainte să pornească v2 acolo; cauza nu e cunoscută.

## 5. Evaluarea cu agenți (`tools/label`)

588 de candidați evaluați, 236 confirmați. Aproximativ 3.500 de tokeni pe candidat cu un model mic.

1. **Respingeri greșite recunoscute de agent după trimitere** (2 logo-uri lizibile respinse într-un lot). Un verdict trimis nu se mai poate schimba; am adăugat în instrucțiuni o recitire înainte de trimitere.
2. **Nume de brand scrise diferit** de la un agent la altul: „Granded” și „Castelul lu' Granded”; „La Jumătate de Kil”, „Sandwich la Jumă de Kil”, „Sandwich la Juma' de Kil”. Trebuie normalizare înainte de numărat.
3. **Agenții își scriu greșit propriul nume** dacă instrucțiunile au un loc de completat; 40 de candidați au rămas blocați 30 de minute. Comenzile se dau complete, literal.
4. **Cazuri-limită confirmate:** sigle tăiate de marginea cadrului, embleme văzute doar în cadrul mărit, modelul unei mașini fără marcă.
5. **Categorii sensibile.** Un simbol religios confirmat descrie cadrul (o biserică, o icoană, o moschee pe stradă), nu persoana. Am citit toate cele 12 descrieri dintr-un lot și niciuna nu atribuie ceva creatorului; regula trebuie păstrată în orice automatizare.

Adăugat pe 13 decembrie, după evaluarea tuturor candidaților v1 (1.763 de verdicte, 416 confirmați):

- **Două procese `detect.py` pe aceleași clipuri își șterg reciproc folderul de lucru.** Al doilea a dat 45 de `FAILED FileNotFoundError` (clipurile au totuși fișier de detecții, de la primul), iar la unele clipuri folderul `frames/` a rămas gol. Se pornește un singur detector.
- **`detect.py` fără `--limit` nu se oprește singur** (așteaptă descărcări noi). Într-un lanț de comenzi blochează tot ce urmează.
- **„Cadru lipsă” nu înseamnă „respins”.** Clientul le spunea evaluatorilor să respingă un candidat fără cadrul mic al detectorului, deși cadrul mare tăiat din video exista. 41 de candidați au fost respinși nevăzuți; verdictele au fost anulate (`tools/label/reset_unseen.py`) și, la a doua evaluare, cel puțin 9 din ei au fost confirmați.
- **26 de evaluatori porniți odată au dus încărcarea serverului la 133**, iar `fetch` (taie cadre mari din video) a depășit limita de 120 de secunde a agenților. Unii agenți au raportat greșit „nimic de etichetat” sau „lot expirat”. Se pornesc cel mult 6 odată, cu timp de așteptare de 10 minute la `fetch`.
- **Numele lotului are ora în UTC**, nu ora locală; un agent a crezut că lotul lui a expirat cu două ore în urmă.
- **Precizia v1 pe categorii, la final:** `logo_brand` 249 din 400, `simbol_religios` 98 din 112 (inclusiv exterioare de biserici), `alcool` 51 din 296, `gest_obscen` 8 din 233, `tutun_vape` 4 din 130, `violenta` 2 din 149 (ambele cadre de film), `continut_politic` 2 din 43, `continut_sexual` 0 din 227, `droguri` 0 din 127.
- **`tools/detect3`, rezultatul evaluării complete:** din 1.152 de candidați ordonați, 63 confirmați (aproximativ 5%). 60 din 63 au venit din primele aproximativ 750 de poziții ale cozii; ultimele 400 au dat 3. Ordinea dată de modelul mic e utilă, pragul nu: dacă timpul e scurt, se evaluează doar capul cozii.
- **Ce propune greșit `detect3`:** la alcool, băuturi răcoritoare, cafea, energizante, parfumuri, sticle decorative, pahare cu lichid neidentificabil; la tutun, obiecte subțiri albe lângă gură sau mână (unghii, produse de buze, pixuri, microfoane). La droguri 0 din 25, la violență 1 din 19.
- **Evaluatorii nu aplică la fel regula „sticle pe raft în fundal”.** Unii au confirmat `alcool` pe rafturi de bar cu etichete lizibile, alții au respins același tip de cadru; la fel pentru pachetul TEREA pe masă (confirmat de doi evaluatori, respins de unul). Pentru o campanie strictă, confirmările `alcool` cu descriere de tip „sticle pe raft” trebuie revăzute de un om.
- **O confirmare se poate sprijini pe transcriere, nu pe imagine** (de exemplu un pahar numit „tequila” doar în vorbire). Descrierea spune asta; cine citește doar `status` nu vede diferența.

## 6. Transcrieri și momentele din vorbire

1. **Whisper dă timpi pe segment (adesea 20–30 s).** Timpul unei propoziții e estimat din poziția ei în segment; eroare de câteva secunde. Pentru timpi exacți trebuie timpi pe cuvânt.
2. **Branduri auzite greșit:** „Jim Beam” pentru GymBeam (textul de pe clip spunea `gymbeam.ro`), „Somovil Fox” pentru Mobilfox, „Foodshop” pentru Footshop, „Bispris”, „Librez Ultra”. O listă de cuvinte ar marca primul caz drept alcool.
3. **Versuri luate drept vorbire.** Înjurături sau alcool din melodia de fundal ajung în transcriere ca și cum le-ar spune creatorul.
4. **Potrivirea de cuvinte nu vede contextul:** scenete, citate, glume, discuții despre o lege. „politics” înseamnă că s-a rostit un termen politic.
5. 1.394 de clipuri nu au vorbire (muzică sau zgomot); acolo doar imaginea și textul de pe clip pot spune ceva.
6. Limba detectată pe clip e nesigură la clipurile scurte sau cu muzică.

## 7. Dovezile de dosar extrase de agenți (`tools/process`)

1. **Citate inexacte** (majuscule, diacritice, „day 2” față de „day two”): validatorul le respinge și agentul corectează; aproximativ un citat la 60 de clipuri.
2. **Același brand sub două nume** („Sony” și „PlayStation”); jocuri video trecute ca branduri promovate.
3. **„Promovat” e o judecată:** un brand taguit fără etichetă de reclamă, un loc taguit, un produs recomandat. Agenții aleg diferit; cazurile neclare sunt marcate `ambiguu`.
4. **Eticheta de reclamă a clipului nu spune ce brand e reclama.** Un logo văzut într-un clip marcat ca reclamă nu e neapărat brandul plătitor.
5. **Coduri promoționale auzite greșit** („Zbara 20”, „codul zbor”); se păstrează doar cele scrise în descriere.
6. **Mențiuni doar în comentarii** nu sunt dovezi despre clip; se folosesc numai pentru reacția audienței.
7. Conținutul despre sănătate, vârstă, religie, orientare sau naționalitate apare des în clipuri; agenții îl lasă deoparte, dar un sistem automat trebuie să aibă aceeași regulă explicită.

8. **Regula „fără etnie” ascunde un caz real.** Într-un clip creatorul face o generalizare jignitoare despre un grup etnic; agentul a lăsat totul deoparte, deci clipul nu are niciun marcaj. E nevoie de o temă de tip „limbaj discriminatoriu”, care notează că s-a spus, fără să numească grupul.
9. **„Promovat” după regulă, nu după sens:** un brand taguit sau subiect al clipului e marcat promovat chiar când clipul îl critică (Coca-Cola, Alfa Romeo) sau când creatorul spune că nu e colaborare.
10. **Reclame fără brand numit:** clipuri cu eticheta de reclamă în care brandul apare doar în comentarii sau deloc (un cod promoțional legat de un site) rămân fără brand.
11. **Titlurile de sunet lungi** erau respinse de limita de 80 de caractere (5 intrări pierdute); limita e acum 160.
12. **Agenții scriu uneori intrări inventate în ciornă** și le scot singuri înainte de trimitere; validatorul de citate e cel care garantează, nu atenția agentului.
13. **Dialect pe care transcrierea nu îl înțelege:** la `valerut_bcb` textul transcris e în mare parte de neînțeles; clipurile lui au puține dovezi, iar cele scoase din vorbire sunt nesigure.
14. **Branduri scrise în multe feluri de transcriere:** Aga Auto („AgAuto”, „Gauto”, „agaută”), GymBeam auzit ca „Jim Beam” (un supliment devine băutură alcoolică), „No Tag” cunoscut doar din tag („Nota Gromania”). Fără o listă de forme normalizate, același brand apare de mai multe ori în dosar.
15. **Coduri promoționale fără brand** (`plus-auto.ro`, ENKO30, RVR30, SELIM): codul e sigur, brandul nu; rămân `ambiguu`.
16. **Teme scoase din versuri:** un vers cu înjurături, droguri sau amenințări e al piesei, nu al creatorului. Agenții le marchează `ambiguu`; aplicația nu trebuie să le folosească la excluderi fără verificare.
17. **Persoane numite în descriere:** un `@Nume` din descriere poate fi un salon, un prieten sau o persoană privată. Agenții trec doar numele complete scrise în clip sau în descriere; lista de verificat de un om e în `doc/de-verificat-de-om.md`.
18. **Calea ieftină (`tools/cheap`) nu scrie teme de risc.** Un clip cu `model: "cheap-rules-v1"` și fără teme nu înseamnă „verificat, fără probleme”, ci „nimic sigur găsit de reguli”.
19. **`batch.py prompt` nu are `--pass`:** un agent pornit pentru trecerea 2 cât timp trecerea 1 nu e gata primește „NOTHING TO PROCESS”. La `fetch` se adaugă `--pass 2` de mână.

## 8. Ce ar trebui să facă un detector automat mai bun

1. Detector de obiecte cu dreptunghi, nu clasificator pe tot cadrul, pentru alcool, tutun, gesturi.
2. Verificare în doi pași: candidat, apoi un model care răspunde la o întrebare concretă pe cadrul mărit; precizia măsurată pe cele 588 de verdicte de acum, pe categorii.
3. Cadre la rezoluția clipului pentru OCR; filtrarea subtitrărilor (text jos, centrat, care se schimbă la fiecare cadru).
4. Listă de branduri cu forme normalizate și cu greșelile tipice de transcriere.
5. Grupare pe clip și brand, cu intervalul de timp în care apare.
6. Timpi pe cuvânt la transcriere și separarea vorbirii de muzică.
7. Memoria video: detectorul și transcrierea nu încap împreună pe 8 GB; se rulează pe rând.
