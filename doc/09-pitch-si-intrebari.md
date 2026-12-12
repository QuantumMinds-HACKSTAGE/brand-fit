# 09. Pitch și întrebări

Juriul include oameni din Global Records, Beach, Please!/Nibiru, Bible Chat, WBT, un producător, un artist-investitor și un consultant AI. Vorbim despre problema lor, nu despre tehnologie.

## Slide-uri (maxim 6)

1. Problema: o campanie de influenceri se decide pe followeri și intuiție; un clip sau o asociere greșită o poate compromite.
2. Soluția într-o frază și o captură a grafului cu clasamentul.
3. Demo live (majoritatea timpului se petrece aici, nu pe slide-uri).
4. Cum funcționează: clip → dosar cu dovezi → graf → scor explicabil. O singură diagramă.
5. Cât de corect e: cifra din `08-validare.md`.
6. Ce urmează: acces oficial la date prin parteneriat, modulul de risc pentru artiștii internaționali Beach, Please!, radarul de talente noi.

## Fallback-uri

| Ce poate merge prost | Ce facem |
| --- | --- |
| Internet căzut, serverul Hetzner inaccesibil | Rulăm totul local pe laptop, din snapshot-ul DB de la ora 19 și `DEMO_MODE=true`; ultima variantă e `NEXT_PUBLIC_DEMO_CACHE=true` (vezi 06) |
| Apelul LLM live durează sau pică | Butonul de clip live are un diff precalculat pentru același clip |
| Laptopul de demo cade | Al doilea laptop cu repo-ul, dependențele instalate și snapshot-ul DB încărcat, testat înainte |
| Un rezultat jenant pe un artist din juriu sau din roster | Verificăm dinainte dosarele tuturor artiștilor care ar putea apărea pe ecran |

## Întrebări pregătite

**De unde aveți datele? Nu încalcă termenii TikTok și Instagram?**
Pentru prototip am folosit doar date publice, prin servicii de colectare existente, și API-urile oficiale YouTube și Spotify. În producție, artiștii din roster își conectează conturile prin login-ul oficial al platformelor, iar pentru restul folosim programele de parteneriat ale TikTok și Meta, la care un label ca Global Records are acces mult mai ușor decât noi.

**Aveți demografia audienței?**
Nu exactă, pentru că nu e publică. Estimăm piața din limba comentariilor și o marcăm clar ca estimare. Demografia reală vine odată cu accesul oficial.

**Ce vă diferențiază de platformele de influencer analytics existente?**
Ele se uită în principal la cifre. Noi înțelegem conținutul clipurilor, păstrăm dovada pentru fiecare afirmație și analizăm cu cine apare fiecare creator. Riscul prin asociere nu îl vede nimeni manual.

**Nu e nedrept să penalizezi pe cineva pentru cu cine apare?**
De aceea penalizarea scade cu vechimea, ignoră legăturile slabe, depinde de sensibilitatea campaniei și e mereu afișată cu motivul și clipurile. Sistemul nu decide, ci arată omului ce trebuie verificat.

**Cât de corect extrage AI-ul?**
Răspundem cu cifra măsurată în `08-validare.md` și spunem pe câte clipuri. Fără cifre nemăsurate.

**De ce o dată pe săptămână și nu în timp real?**
Pe date publice, fiecare verificare costă, iar campaniile se decid în zile, nu în minute. Orice profil se poate actualiza la cerere, iar cu acces oficial la platforme frecvența crește fără schimbări de arhitectură.

**Cum scalează?**
Procesarea e per clip și independentă, deci rulează în paralel. Costul per clip este de ordinul centimilor. **DE COMPLETAT** costul real măsurat în timpul hackathonului.

**Ce faceți cu datele personale?**
Analizăm doar conținut public al creatorilor, ca persoane publice. Despre fani păstrăm doar agregate, fără profiluri. Nu deducem atribute sensibile și nu folosim recunoaștere facială.

**Cum ar folosi Global Records asta luni?**
Echipa de partnerships introduce brief-ul brandului, primește clasamentul cu justificare și dovezi, și verifică doar punctele marcate „neverificat”. Ce dura zile de scrolling devine o oră.
