# Mențiuni și colaborări între influenceri

Urmează `doc/02` („Potrivirea identității”, „InteractionCandidate”) și `doc/prompts/extragere-interactiuni.md`: codul găsește cine e taguit în descrierea unei postări, un model spune ce arată postarea (colaborare, mențiune, conflict sau neclar), iar în `interactions` ajung doar colaborările și mențiunile.

Tabelele stau în baza de statistici de pe computebox (Postgres `brandfit`), lângă `influencers` și `videos` din `tools/stats`:

| Tabel sau view | Ce conține |
| --- | --- |
| `video_mentions` | fiecare `@` din descrierea unei postări: textul, handle-ul și ID-ul de utilizator când pagina clipului le-a dat, `kind` (`mention` sau `reply`), și influencerul urmărit spre care arată, dacă există (`dst_id`, `match_method`) |
| `interaction_candidates` | un rând per postare și pereche orientată de influenceri urmăriți: unde a fost găsit candidatul, apoi `relation`, `evidence`, `classified_by` după clasificare |
| `interactions` | aceeași formă ca în `doc/02`: `co_appearance`, `duet_stitch`, `mention`, cu `source` (`metadata` sau `llm`), `match_method`, `ts`, `evidence_text` |
| `influencer_links` (view) | pe perechi: câte colaborări, duete și mențiuni, prima și ultima dată |
| `snowball_report` (view) | conturile din afara listei taguite de cel puțin 2 influenceri urmăriți (`02`, regula 4) |

## De unde vin candidații

1. Dacă postarea are fișier în `details/` (pagina clipului, `tools/details`): mențiunile cu handle real și `kind = mention`, potrivite exact cu handle-ul unui influencer urmărit.
2. Altfel, din textul descrierii: pentru fiecare influencer se caută `@` urmat de handle, de numele afișat (cel puțin 5 caractere și unic) sau de un alias, după normalizare (fără diacritice, litere mici), urmat de un caracter care nu e literă sau cifră.
3. `duet_of` potrivit cu un influencer urmărit devine direct interacțiune `duet_stitch` (`source = metadata`), fără model.
4. Auto-mențiunile se ignoră. Răspunsurile la comentarii (`kind = reply`) nu devin candidați: sunt persoane private.

Numele rostite în transcrieri nu sunt încă adăugate drept candidați.

## Rulare (pe computebox)

```bash
cd /srv/brandfit/repo-tools/interactions
psql -d brandfit -f schema.sql                 # o dată
python3 build.py candidates                    # umple video_mentions și interaction_candidates
python3 build.py export /srv/brandfit/tmp/interaction_candidates.json
python3 build.py apply verdicts.json           # relațiile de la clasificator -> interactions
python3 build.py status
```

`verdicts.json` este o listă `{video_id, creator, candidate, relation, evidence, classified_by}`. `relation` este `co_appearance`, `mention`, `conflict` sau `neclar`; fără `evidence`, se acceptă doar `neclar`. Ce se salvează: `co_appearance` și `mention` ca atare, `conflict` nimic, `neclar` ca `mention` doar pentru un tag din descriere.

Totul se poate rula din nou: candidații deja clasificați își păstrează relația.

Exemple:

```bash
ssh root@195.201.29.65 "psql -d brandfit -c 'SELECT * FROM influencer_links ORDER BY collaborations DESC, mentions DESC'"
ssh root@195.201.29.65 "psql -d brandfit -c 'SELECT * FROM snowball_report ORDER BY tagged_by_accounts DESC'"
```
