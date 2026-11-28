# SPEC — „Ispravi fakturu“ (M8)

*FEATURE_LIFECYCLE korak 1 · Direktor je odobrio SPEC s prijedlozima P1–P4 (2026-11-28: „Da, odobravam“).*

## Svrha
DEFINICIJA-APLIKACIJE M8 (Direktor, 2026-11-21): „Izdata faktura se zakonito ispravlja knjižnim odobrenjem i novom
fakturom. To je **jedan korak „Ispravi fakturu“**: kopija se otvori s istim podacima, FAS izmijeni šta treba, a sistem
napravi storno i ispravljenu fakturu.“

Danas FAS za to mora uraditi tri odvojena posla, i lako je pogriješiti:
1. izdati knjižno odobrenje za cijeli račun;
2. ponovo napraviti fakturu, ručno prepisujući sve stavke;
3. prenijeti uplatu sa stare fakture.

## Šta FAS vidi
1. Na izdatoj fakturi je novo dugme **„Ispravi fakturu…“**, pored „Knjižno odobrenje (storno)…“. Faktura se otvara, kao i danas, iz koraka E „Prati naplatu“ ili s kartice porodice.
2. Otvara se obrazac preko cijelog ekrana, s **kopijom fakture**:
   - kupac na računu i adresa;
   - datum izdavanja (zadano: danas) i rok plaćanja;
   - osnov (ako ga faktura ima);
   - sve stavke: naziv, količina, jedinica mjere, cijena i iznos.
3. FAS izmijeni šta treba (vidi „Šta se može mijenjati“). Upiše **razlog ispravke**, npr. „pogrešna adresa kupca“; razlog je obavezan, kao kod storna.
4. **„Dalje — pregled“** pokazuje, jedno pored drugog, staru i ispravljenu fakturu. Izmjene su označene. Ispod piše šta će se desiti:
   - „Biće izdato knjižno odobrenje IMH-KO-…/26 za cijeli preostali iznos stare fakture IMH-123/26.“
   - „Biće izdata ispravljena faktura IMH-…/26 na X KM.“
   - šta se dešava s uplatama (vidi pitanje P3).
5. **„Potvrđujem i izdajem“** radi sve odjednom, u jednoj transakciji: ili sve uspije, ili se ništa ne promijeni.
6. Zatim se otvori PDF ispravljene fakture (štampa, PDF, DOCX), kao poslije svakog izdavanja.

## Šta se može mijenjati (prijedlog, pitanje P1)
| Podatak | Može se mijenjati? | Zašto |
|---|---|---|
| Kupac na računu, adresa | ✅ | Najčešća greška. |
| Datum izdavanja, rok plaćanja | ✅ | Datum ne smije biti prije stare fakture. |
| Osnov | ✅ | |
| Stavka van cjenovnika (ljetna škola, izlet …) | ✅ naziv, količina, cijena, JM | Upisana je ručno, pa se ručno i ispravlja. |
| Nova stavka van cjenovnika | ✅ na mjesečnoj i ručnoj fakturi | Ista pravila kao danas. |
| Stavka po cjenovniku (školarina, upisnina …) | ✅ ukloniti; ❌ mijenjati iznos | Iznos dolazi iz cjenovnika i pravila (popust za braću, odluka Upravnog odbora, BR-7). Ako je pogrešan, prvo se ispravi cjenovnik ili upis. Zatim dugme **„Preračunaj po cjenovniku“** u obrascu ponovo izračuna te stavke. |
| Dijete, ustanova, mjesec usluge | ❌ | To je druga faktura: storno pa nova faktura u odgovarajućem koraku. |

## Pravila (sve u backendu, jedna transakcija)
- Ispravlja se samo faktura sa statusom „izdata“: ne knjižno odobrenje i ne već stornirana faktura.
- **Djelimično stornirana faktura:** knjižno odobrenje obuhvata ono što je još ostalo na svakoj stavci, pa je stara faktura na kraju potpuno stornirana.
- Knjižno odobrenje dobija broj iz serije KO (S1), a ispravljena faktura sljedeći broj iz serije faktura. Stari broj se nikad ne koristi ponovo.
- Ispravljena faktura prolazi **sve provjere** kao svaka nova faktura: jedno dijete, bez dvostrukog fakturisanja, jednokratne stavke jednom po upisu i najviše 100.000 KM. Stara faktura je u istoj transakciji stornirana, pa ne smeta (S6).
- **IDSS rate plana:** rate koje je stara faktura naplaćivala prelaze na ispravljenu fakturu. Plan ostaje ispravan i rata se ne može fakturisati dva puta.
- **Veza:** ispravljena faktura pamti koju fakturu zamjenjuje (nova kolona `corrects_invoice_id`, migracija 019). Na PDF-u ispravljene fakture piše: „Ova faktura zamjenjuje fakturu IMH-123/26 (knjižno odobrenje IMH-KO-004/26).“ (pitanje P2)
- „Dnevnik izmjena“ dobija zapis „Ispravljena faktura“ sa sva tri broja i razlogom, bez ličnih podataka (BR-22).

## Pitanja za Direktora (prije izrade)
| # | Pitanje | Prijedlog |
|---|---|---|
| P1 | Šta se smije mijenjati? | Kao u tabeli: kupac, adresa, datumi, osnov i stavke van cjenovnika slobodno. Stavke po cjenovniku samo ukloniti ili „Preračunaj po cjenovniku“, nikad ručno upisati drugi iznos. |
| P2 | Napomena na ispravljenoj fakturi | **Da**: „Ova faktura zamjenjuje fakturu … (knjižno odobrenje …)“ na PDF-u i DOCX-u. |
| P3 | Uplate na staroj fakturi | **Kvačica „Prenesi uplate na ispravljenu fakturu“, uključena.** Uplaćeni novac postaje pretplata djeteta (DL-P035) i odmah se primjenjuje na novu fakturu, u istom koraku. Ako je uplaćeno više nego što nova faktura traži, višak ostaje pretplata djeteta. Bez kvačice ostaje kao danas: pretplata, primjena kasnije klikom. |
| P4 | Ispravka ispravljene fakture | **Dozvoljena**, istim dugmetom. Svaka nova napomena navodi samo fakturu koju neposredno zamjenjuje. |

## Izvan obima
- Brisanje ili izmjena izdate fakture bez storna: nikad.
- Prebacivanje fakture na drugo dijete ili drugu ustanovu: storno, pa nova faktura u odgovarajućem koraku.
- Ispravka više faktura odjednom.

## Kriteriji prihvatanja
- [ ] Jedan klik „Potvrđujem i izdajem“ daje knjižno odobrenje za cijeli preostali iznos i ispravljenu fakturu s novim brojem. Ako bilo šta ne prođe, ništa nije izdato (test backenda).
- [ ] Stara faktura je „stornirana“, ispravljena faktura je „izdata“ i navodi broj fakture koju zamjenjuje.
- [ ] Iznos stavke po cjenovniku ne može se ručno promijeniti, ni mimo obrasca (test backenda).
- [ ] Djelimično stornirana faktura: knjižno odobrenje obuhvata samo ostatak.
- [ ] IDSS rata prelazi na ispravljenu fakturu i ne može se fakturisati ponovo.
- [ ] Uplate (P3): s kvačicom je nova faktura plaćena koliko je bila stara, a višak ostaje pretplata djeteta. Bez kvačice sve ostaje pretplata.
- [ ] „Uputstvo za rad“, lekcija „Storno“, opisuje „Ispravi fakturu…“.
- [ ] Direktor provjerava u aplikaciji (C-13).
