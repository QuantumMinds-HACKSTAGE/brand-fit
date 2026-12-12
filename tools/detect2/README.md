# Detectorul vizual v2 (detect2)

Caută în clipuri mărci, alcool, tutun și vape, pariuri, droguri, arme de foc, simboluri religioase și simboluri controversate. Scrie candidați în contractul `VisualDetections` (`doc/02-contracte-api-si-date.md`), în arborele lui: `/srv/brandfit/detections_v2/` și `/srv/brandfit/frames_v2/`. Nu atinge `detections/` (v1 și verdictele recenzenților).

Versiune: `detect2-1.0-keyframes`. Fiecare worker o tipărește la pornire, împreună cu modelele încărcate, și o scrie în fiecare fișier (`detector_version`, `models`).

## Cum lucrează

1. **Cadre.** Computebox-ul taie din fiecare clip doar cadrele-cheie (unul la circa 6 până la 8 secunde, mai dese la schimbări de scenă), la mărime întreagă, cu timpul exact al fiecăruia. Workerii descarcă JPEG-uri, nu video.
2. **Obiecte.** YOLOE-26 (`yoloe-26l-seg.pt`, ultralytics), detector cu vocabular deschis: clasele din `vocab.CLASSES` (sticle, pahare, țigări, vape, sloturi, arme, cruci și asemănările lor: sticlă de apă, pix, microfon). Fiecare găsire are o zonă (`box`).
3. **Text.** PP-OCR (RapidOCR) pe fiecare cadru; rândurile citite se potrivesc cu listele de mărci din `vocab.py` și cu hashtagurile și mențiunile din descrierea clipului.
4. **Verificator.** Un model vizual mic (Qwen3-VL-2B-Instruct) primește decupajul din jurul fiecărei propuneri și răspunde da sau nu la o întrebare (`vocab.QUESTIONS`). Doar „da” devine candidat. Numele distinctive de case de pariuri, tutun și alcool citite clar trec fără verificator. Verificatorul rulează ca trecere separată (`--verify-only`), pe o singură mașină.

Un candidat rămâne `status: "candidate"`. Câmpul `verification` spune cine s-a uitat (`method`: `vlm` sau `ocr-vocabulary`, `by`, `score`, `human: false`); `label` și `description` sunt propunerea detectorului, pe care recenzentul o suprascrie. Timpii (`start`, `end`, `peak`) sunt exacți.

Nu caută: `gest_obscen` și `continut_sexual` (nicio metodă încercată nu a bătut zero confirmări la v1; verificatorul a păstrat 25 din 46 de gesturi respinse), `continut_politic`, bătăi, sânge. Nu recunoaște fețe și nu deduce nimic despre persoane; un simbol religios e notat ca obiect.

## Fișiere

- `det2_queue.py`: coada, pe computebox (`/srv/brandfit/repo-tools/detect2/`). Ordine: pe rând la fiecare creator, cele mai noi clipuri întâi; pasul 1 sunt cele mai noi 150 de clipuri ale fiecărui creator, pasul 2 restul.
- `detect2_worker.py`: workerul, pe mașinile cu GPU (NVIDIA sau Apple). Repornirea e sigură; un clip nu e scanat de două ori.
- `vocab.py`: clasele, întrebările verificatorului, listele de mărci. Listele de mărci au pornit de la o ciornă anterioară, recitită; restul e scris pentru v2.
- `merge_v2.py`: copiază candidații v2 în fișierele v1, după o politică aleasă explicit. Nu e rulat de detector.

## Comenzi

```bash
# stare: pe pași, pe worker, ora estimată de final
ssh root@195.201.29.65 python3 /srv/brandfit/repo-tools/detect2/det2_queue.py status

# scanare (oricâte mașini), se oprește singură la ora dată sau când coada e goală
python detect2_worker.py --worker <nume> --until 18:20
# verificator (o mașină cu 5 GB VRAM liberi)
python detect2_worker.py --worker <nume>-v --verify-only --verifier Qwen/Qwen3-VL-2B-Instruct --until 18:20
```

Instalare: `pip install torch torchvision` (cu CUDA pe NVIDIA), apoi `pip install ultralytics transformers rapidocr onnxruntime "git+https://github.com/ultralytics/CLIP.git"`. Greutățile YOLOE și codorul de text MobileCLIP se descarcă la prima pornire, în folderul de lucru. Pe Windows, pornit dintr-o sesiune ssh, workerul trebuie lansat detașat (ssh.exe se blochează altfel).

## Ce am măsurat (12 decembrie)

Verificatorul, pe cele 241 de cadre v1 judecate de recenzenți (prag 0,5): păstrează 10 din 10 `alcool` confirmate și 37 din 38 `logo_brand` confirmate, 3 din 3 `simbol_religios`, 1 din 1 `simbol_controversat`; dintre candidații respinși de recenzenți mai lasă să treacă 18 din 29 la `alcool`, 5 din 17 la `tutun_vape`, 4 din 25 la `droguri`, 0 din 6 la `violenta`, 0 din 3 la `pariuri`, 0 din 3 la `simbol_religios`. La alcool rămâne slab: un pahar sau o doză cu conținut neclar trece des.

Limite cunoscute: ce stă pe ecran sub circa 6 secunde poate cădea între două cadre; logourile fără text (o emblemă de mașină) nu sunt căutate; mărcile care nu sunt în liste și nici în descrierea clipului nu sunt găsite; textul în oglindă nu e citit.
