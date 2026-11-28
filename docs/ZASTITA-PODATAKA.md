# Zaštita ličnih podataka — evidencija obrade

*Aplikacija „Fakturisanje IMH & IDSS“ · M4 · Direktorove odluke od 2026-11-28 (specs/gdpr, G1–G6).*
*Dokument opisuje šta aplikacija radi. Pravni osnov i obaveze prema Agenciji za zaštitu ličnih podataka u BiH potvrđuje pravnik ustanove (G1).*

## 1. Ko obrađuje podatke i zašto
- **Voditelji obrade:** IMH (vrtić) i IDSS (škola), svaka ustanova za svoju djecu i račune.
- **Korisnik aplikacije:** FAS, jedna osoba na jednom računaru.
- **Svrha:** upis djece u programe, fakturisanje usluga po cjenovniku i van njega, evidencija uplata, povrat subvencije Ministarstva i izvještaji za knjigovođu.
- **Primaoci:** Office Manager prima PDF fakture i šalje ih roditeljima. Knjigovođa prima izvještaje (XLSX, CSV, DOCX). Ministarstvo za obrazovanje KS prima podatke za subvenciju (BR-19).
- **Unos:** nije ograničen iz razloga privatnosti (Direktor: „svi podaci slobodno ulaze u aplikaciju bez ikakvog ograničenja“).

## 2. Koji podaci se čuvaju
| Podatak | O kome | Svrha |
|---|---|---|
| Ime, prezime, uloga (majka, otac, staratelj) | roditelj | kupac na računu |
| E-mail, telefon | roditelj | kontakt |
| IBAN | roditelj | povrat subvencije Ministarstva |
| Adresa porodice (ulica i broj, poštanski broj, mjesto, država) | porodica | adresa kupca na računu |
| Ime, prezime, datum rođenja | dijete | upis, grupa po starosti, račun |
| Državljanstvo BiH, prebivalište u KS, domaći ili strani | dijete | subvencija i cijena |
| Upisi, programi, grupe, potvrde starosti | dijete | fakturisanje |
| Odluke Upravnog odbora o popustu | dijete | cijena (BR-7) |
| Računi, knjižna odobrenja, ispravke | porodica, dijete | knjigovodstvo |
| Uplate, pretplate, povrati: uplatilac i odnos prema djetetu | uplatilac | knjigovodstvo |
| Dnevnik izmjena: radnja, vrijeme, broj, iznos | — | ko je šta uradio; bez imena |

## 3. Koliko dugo
| Podaci | Rok | Odluka |
|---|---|---|
| Podaci djeteta | **trajno** | G3, BR-21 |
| Računi, knjižna odobrenja, uplate | **20 godina** | G2, BR-21 |
| Podaci kupca i uplatioca na računima i uplatama | 20 godina. Nakon toga se, na zahtjev, mogu anonimizirati („Anonimiziraj porodicu“). Iznosi, brojevi i datumi ostaju. | G2 |
| Porodica bez ijednog računa | dok je FAS ne obriše. Brisanje se upisuje u dnevnik bez imena. | — |

## 4. Kako su podaci zaštićeni
- Baza je šifrovana (AES-256). Ključ štiti Windows (DPAPI), uz ključ za oporavak koji FAS čuva.
- Rezervne kopije su šifrovane. „Postavke“ pokazuju datum posljednje kopije.
- Aplikacija radi samo lokalno: nema servera, oblaka ni slanja podataka. Može se otvoriti samo jednom.
- Windows se zaključava nakon 5 minuta neaktivnosti (G6, postavka Windowsa; vidi „Uputstvo za rad“).
- Dnevnik izmjena i log fajl nemaju imena, adrese ni kontakte (BR-22). Javni repozitorij koda nema stvarnih podataka.
- Izuzetak: naziv fajla fakture, obavijesti i potvrde o uplati sadrži ime djeteta, jer ga Office Manager treba za slanje (G5).

## 5. Prava roditelja (ispitanika)
| Pravo | Kako u aplikaciji |
|---|---|
| Pristup i prenosivost | Kartica porodice → **„Izvoz podataka porodice…“**: XLSX za evidenciju i PDF na memorandumu ustanove za roditelja (G4). |
| Ispravka | „Uredi porodicu“, obrazac djeteta i upisa; „Ispravi fakturu…“ za izdatu fakturu. Svaka izmjena je u dnevniku. |
| Brisanje | Porodica i dijete bez računa: „Obriši“. S računima: ne prije isteka 20 godina (G2). Nakon toga „Anonimiziraj porodicu“. Podaci djeteta ostaju trajno (G3). |

## 6. Podaci izvan aplikacije
Sačuvani PDF, DOCX, XLSX i ZIP fajlovi, e-mail nacrti za Office Managera, stari Excel za uvoz i izvještaj nalaza uvoza su obični fajlovi na računaru. Čuvaju se u službenim folderima ustanove, a nepotrebne kopije se brišu (lekcija „Zaštita podataka“ u „Uputstvo za rad“).
