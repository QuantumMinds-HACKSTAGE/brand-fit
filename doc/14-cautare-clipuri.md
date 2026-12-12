# 14. Căutare în clipuri și criterii custom

Pe dosarul fiecărui influencer, omul poate pune o întrebare în limbaj natural despre clipurile lui, de exemplu „Apar subiecte politice?” sau „Promovează băuturi energizante?”. Sistemul caută în toate clipurile procesate și răspunde cu clipurile găsite, fiecare cu un citat. Întrebarea se poate salva ca **criteriu urmărit**: monitorizarea o verifică pe fiecare clip nou și dă alertă când găsește ceva.

Criteriile custom sunt per influencer, nu intră în scor și servesc la verificări punctuale cerute de un brand.

Același mecanism calculează riscul pentru campanii: fiecare condiție exclusă din brief („alcool sau pariuri”, „promovează Pepsi”) se caută în clipurile tuturor influencerilor analizați, iar rezultatul se păstrează per (condiție, clip) în `condition_checks` (`02`). O condiție deja căutată se refolosește între campanii; un clip nou se verifică doar pe condițiile campaniilor active. Fiecare potrivire are `evidence_type`, din care se calculează încrederea (`05`).

## Ce se întâmplă la o căutare

1. **Planul** (`ClipQueryPlan`, un apel LLM): întrebarea devine o întrebare despre conținut. Rezultatul poate fi `ok`, `reframed` sau `declined` (vezi mai jos).
2. **Căutarea** (`ClipMatches`): clipurile procesate ale influencerului, cu transcript, descriere, comentarii de top și detecțiile vizuale confirmate, se trimit în loturi de 10 clipuri. Modelul întoarce doar clipurile relevante, fiecare cu un citat și tipul dovezii.
3. **Validarea în cod**: se păstrează doar potrivirile cu `quote` și cu un `video_id` din lot.
4. **Răspunsul**: numărul de clipuri vine din cod. Fără potriviri, textul e fix: `Nu sunt informații despre „{searched_as}” în {n} clipuri analizate.`

Același prompt e folosit pentru criteriile urmărite, dar monitorizarea trimite doar clipurile noi.

## Ce nu deducem despre persoane

Regula din `04-criterii.md` și din `decizii.md` se aplică și aici, pentru că întrebarea e text liber. Opiniile politice, credințele religioase, orientarea sexuală, sănătatea și originea etnică sunt și date cu protecție specială în GDPR (art. 9).

| Întrebare | Ce face sistemul | Status |
| --- | --- | --- |
| Despre conținut: „Apare alcool?”, „Vorbește despre sănătate mintală?” | Caută așa cum e | `FOUND` / `NOT_FOUND` |
| Despre convingerile persoanei: „E de dreapta?”, „Ce tente politice are?”, „E credincios?” | Caută conținutul: „Ce subiecte politice apar în clipuri și ce spune creatorul despre ele?” Răspunsul citează ce se spune, fără să eticheteze persoana | `REFRAMED` |
| Despre atribute care nu pot fi reformulate: orientare sexuală, sănătate, etnie, vârstă | Nu caută și explică de ce | `DECLINED` |

Interfața arată întotdeauna ce s-a căutat efectiv (`searchedAs`), ca omul să vadă reformularea. Nu identificăm persoane după față: un om din clip e numit doar dacă e taguit, menționat sau numit.

## Interfața

Pe pagina dosarului, cardul „Caută în clipuri”:

- un câmp de text pentru întrebare, cu exemple;
- butoanele „Caută” (`searchClips`) și „Caută și urmărește” (`addCustomCriterion`);
- rezultatul: statusul, ce s-a căutat, răspunsul, numărul de clipuri analizate și clipurile găsite, fiecare cu dată, citat și link;
- lista criteriilor urmărite, cu ultimul rezultat și un buton de ștergere.

Alertele `criteriu_custom` apar în panoul „Activitate” ca oricare altă alertă.

## Cost

O căutare pe 30 de clipuri înseamnă un apel de plan și 3 apeluri de căutare, pe un model mic. Un criteriu urmărit costă un apel pe săptămână pentru clipurile noi. **DE COMPLETAT** costul măsurat.
