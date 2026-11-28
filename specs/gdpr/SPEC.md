# SPEC — Zaštita ličnih podataka (M4, GDPR)

*FEATURE_LIFECYCLE korak 1 · Direktor je odlučio 2026-11-28: G1 sve odobreno, G2 20 godina, G3 trajno, G4 da, G5 da, G6 da.*

> **Direktor, 2026-11-28:** „Ovo je desktop aplikacija i svi podaci su višestruko zaštićeni, tako da nema potrebe za dodatnim oprezom. Dakle, svi podaci slobodno ulaze u aplikaciju bez ikakvog ograničenja.“ Zato se prijedlog 8 (napomena ispod slobodnog teksta) ne radi.

## Svrha
DEFINICIJA-APLIKACIJE M4: „Zaštita podataka u skladu s GDPR“. Tabela usklađenosti traži: prava ispitanika, rok čuvanja i izvoz ili brisanje na zahtjev.

Ovaj dokument je tehnička analiza aplikacije, ne pravno mišljenje. Na ustanove se primjenjuje i zakon BiH o zaštiti ličnih podataka. Pravnu ocjenu (pravni osnov, rokovi, obaveze prema Agenciji za zaštitu ličnih podataka) treba potvrditi pravnik ili službenik za zaštitu podataka (pitanje G1).

## Šta aplikacija čuva (popis, provjeren u kodu 2026-11-28)
| Podatak | O kome | Zašto | Gdje |
|---|---|---|---|
| Ime, prezime, uloga (majka, otac, staratelj) | roditelj | kupac na računu | `guardians` |
| E-mail, telefon | roditelj | kontakt (nije obavezno) | `guardians` |
| IBAN | roditelj | povrat subvencije Ministarstva (nije obavezno) | `guardians` |
| Adresa porodice | porodica | adresa kupca na računu | `families` |
| Ime, prezime, datum rođenja | dijete | upis, grupa po starosti, račun | `children` |
| Državljanstvo BiH, prebivalište u KS, domaći ili strani | dijete | subvencija i cijena | `children` |
| Upisi, programi, grupe | dijete | fakturisanje | `enrolments` |
| Računi: kupac, adresa, ime djeteta u stavkama | porodica, dijete | knjigovodstvo | `invoices`, `invoice_lines` |
| Uplate: ime uplatioca i odnos prema djetetu | uplatilac | knjigovodstvo | `payments` |
| Odluke Upravnog odbora o popustu | dijete | pravilo cijene (BR-7) | `board_decisions` |
| Dnevnik izmjena | — | ko je šta promijenio | `audit_log` (bez imena, BR-22) |

**Ne čuva se:** datum rođenja roditelja, spol djeteta, JMBG, dokumenti ni zdravstveni podaci (odluka Q5, registration-validation).

## Šta je već urađeno
- **Šifrovana baza:** AES-256, a ključ je zaštićen Windowsom (DPAPI). Rezervna kopija je također šifrovana, a ključ za oporavak FAS potvrđuje u „Postavke“.
- **Jedna instanca:** aplikacija se ne može otvoriti dvaput, pa dva prozora ne prepisuju podatke jedan drugom.
- **Bez ličnih podataka u zapisima:** nema ih u dnevniku izmjena, u log fajlu, u commitima ni u kodu (BR-22). Dnevnik bilježi radnje, iznose i brojeve.
- **Ništa se ne briše tajno:** storno i protuknjiženje ostavljaju trag. Porodica ili dijete bez računa može se obrisati, a dijete s računom samo ispisati.
- **Lokalno:** aplikacija radi samo na jednom računaru. Nema servera, oblaka ni slanja podataka.

## Šta nedostaje (prijedlozi)
1. **Evidencija obrade** (`docs/ZASTITA-PODATAKA.md`): koji podaci, u koju svrhu, na kom pravnom osnovu, koliko dugo, ko im pristupa i gdje se čuvaju. To je dokument za Direktora i pravnika; ne mijenja aplikaciju.
2. **Pravo na pristup i prenosivost:** na kartici porodice dugme **„Izvoz podataka porodice…“**.
   - Jedan fajl sa svim što aplikacija zna o porodici: roditelji, djeca, upisi, računi, uplate, pretplate i odluke odbora.
   - Format je XLSX, uz PDF za roditelja (pitanje G4).
   - Izvoz se upisuje u „Dnevnik izmjena“, bez imena.
3. **Pravo na ispravku:** već postoji (uredi porodicu, dijete, upis; „Ispravi fakturu“). Svaka izmjena je u dnevniku.
4. **Pravo na brisanje i rok čuvanja:**
   - Porodica bez ijednog računa i danas se briše. Prijedlog je da se uz to upiše bezlični zapis „obrisano na zahtjev“.
   - Računi i uplate se ne brišu dok traje zakonski rok čuvanja knjigovodstvenih isprava.
   - Nakon roka: **„Anonimiziraj porodicu“**. Imena, adrese, kontakti i IBAN zamjenjuju se oznakom „Anonimizirano“. Iznosi, brojevi računa i datumi ostaju za knjige.
   - Pitanja G2 i G3 (koliko traje rok i ko odlučuje); BR-21 danas kaže da se podaci djeteta čuvaju trajno.
5. **Imena djece u nazivima fajlova:**
   - Danas se PDF zove npr. `IMH-123-26_Ana-Begic.pdf`, a isto ime ima i prilog e-maila za Office Managera.
   - To pomaže pri slanju roditeljima, ali BR-22 kaže „bez ličnih podataka u nazivima fajlova“ (pitanje G5).
6. **Podaci izvan aplikacije:** sačuvani PDF, DOCX i XLSX fajlovi, e-mail Office Manageru, stari Excel za uvoz i izvještaj nalaza uvoza. Aplikacija nad njima nema kontrolu. Prijedlog:
   - lekcija u „Uputstvo za rad“: gdje čuvati izvoze, brisati privremene fajlove i ne slati ih privatnim e-mailom;
   - u „Postavke“ podsjetnik s datumom kada je posljednji put napravljena šifrovana rezervna kopija.
7. **Zaštita ekrana:** aplikacija nema svoju prijavu. Štiti je Windows nalog FAS-a. Prijedlog je da se Windows zaključava nakon 5 minuta neaktivnosti; to je postavka Windowsa, ne aplikacije. PIN unutar aplikacije bi bio novi posao (pitanje G6).
8. ~~Napomena ispod slobodnog teksta~~ — **ne radi se** (Direktor: podaci ulaze bez ograničenja).

## Pitanja za Direktora (prije izrade)
| # | Pitanje | Prijedlog |
|---|---|---|
| G1 | Ko daje pravnu ocjenu (pravni osnov, rokovi, obaveze prema Agenciji)? | Pravnik ustanove pregleda `docs/ZASTITA-PODATAKA.md`. Aplikacija radi samo ono što on potvrdi. |
| G2 | Rok čuvanja računa i uplata | Ne nagađam. Upisujem rok koji potvrdi knjigovođa ili pravnik. Do tada se ništa ne anonimizira. |
| G3 | Podaci djeteta „trajno“ (BR-21) | Ostaje trajno za upise i odluke, kako sada piše, dok pravnik ne kaže drugačije. Anonimizacija samo na izričit zahtjev i nakon roka iz G2. |
| G4 | Izvoz podataka porodice | **Da**: XLSX za evidenciju i PDF na memorandumu ustanove za roditelja. |
| G5 | Ime djeteta u nazivu PDF-a | **Zadržati** za fakture koje idu Office Manageru, jer im je to potrebno za slanje. U BR-22 zapisati izuzetak „naziv fajla fakture smije sadržati ime djeteta“. Alternativa: samo broj fakture. |
| G6 | Zaštita ekrana | Zaključavanje Windowsa nakon 5 minuta (uputa, bez koda). Bez PIN-a u aplikaciji. |

## Redoslijed izrade (nakon odgovora)
1. `docs/ZASTITA-PODATAKA.md` (evidencija obrade) i dopuna BR-22 prema G5.
2. „Izvoz podataka porodice…“ (G4).
3. Bezlični zapis o brisanju; „Anonimiziraj porodicu“ tek kad G2 i G3 budu potvrđeni.
4. Napomene ispod slobodnog teksta, lekcija o zaštiti podataka u „Uputstvo za rad“, podsjetnik na rezervnu kopiju.

## Izvan obima
- Pravno mišljenje i prijava Agenciji: to rade pravnik i Direktor.
- Više korisnika i prava pristupa: aplikacija je za jednog korisnika (DEFINICIJA).

## Kriteriji prihvatanja
- [ ] `docs/ZASTITA-PODATAKA.md` navodi svaki podatak iz popisa, s potvrđenim svrhama i rokovima.
- [ ] Izvoz porodice sadrži sve što aplikacija zna o njoj; test upoređuje izvoz s bazom.
- [ ] Anonimizacija (kad bude odobrena) ne mijenja nijedan iznos, broj ni saldo; test.
- [ ] Nijedan novi zapis u dnevniku ni u logu ne sadrži ime, adresu, kontakt ni IBAN; test.
- [ ] Direktor provjerava u aplikaciji (C-13).
