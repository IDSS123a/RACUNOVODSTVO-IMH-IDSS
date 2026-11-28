# PLAN — Presretanje grešaka pri unosu porodice, djeteta i upisa

*FEATURE_LIFECYCLE Step 2 · SPEC odobren 2026-11-27 · grana `feat/registration-validation`*

## Korak 1 — A5–A9 (ovaj korak)

### A5 Imena
`normalizeName` (`src/lib/validation/formats.ts`):
- Slova se provjeravaju klasom `\p{L}\p{M}`, s Unicode zastavicom.
- Kvačice se čuvaju u NFC obliku.
- Isto pravilo ponavlja `formats.rs`, i za imena (`is_canonical_name`), i to pri spremanju roditelja, djeteta i porodice.

### A6 Prefiksi
- Lista partikula ostaje mala slova unutar imena, a prva riječ uvijek počinje velikim slovom.
- Mješovita slova („McKenzie“) se ne diraju, kao i do sada.

### A7 Vidljive ispravke
Komponenta `CorrectedHint` ispod polja imena, naziva porodice, telefona i e-maila prikazuje „Ispravljeno u: …“ kada se normalizovana vrijednost razlikuje od upisane.

### A8 Telefon
`normalizePhone` i `is_canonical_phone` odbijaju pretplatnički dio koji ima sve iste cifre.

### A9 Grupe
- **Programi:**
  - `ENROLLABLE_PROGRAMS` dobija `TODDLERS`;
  - oznake su „Toddlers“ i „Preschoolers“;
  - `PROGRAM_AGE`: TODDLERS [0, 3], PRESCHOOLERS [2, 6], isto u TS i Rust.
- **Upis:** prijedlog grupe po starosti (`suggestedGroup`).
- **„Promijeni grupu“:**
  - Rust komanda `change_enrolment_group` mijenja samo TODDLERS ↔ PRESCHOOLERS na aktivnom upisu.
  - Provjerava starost na izabrani datum.
  - Upisuje se u dnevnik izmjena.
  - Ne dira račune ni jednokratne stavke.
- **Migracija 015:** PRESCHOOLERS → TODDLERS za upise djece mlađe od 2 godine na dan početka. Upit je deterministički, a ostali upisi se ne diraju.
- **Upozorenje u koraku A:** Toddler koji puni 4 godine prije kraja školske godine.

### Testovi
- Svi primjeri iz prijedloga (imena, telefon, e-mail, datumi), red po red, kao tabela.
- Rust testovi za imena, telefon, granice grupa, promjenu grupe i migraciju.

## Korak 2 — B (duplikati, upozorenja)
Poseban PLAN nakon Direktorove provjere koraka 1.

## Korak 3 — C (pregled prije spremanja novog upisa, A3)

*Pisano 2026-11-28, nakon što je Direktor provjerio korake 1 i 2 (C-13). Starost je od DL-P038 savjet uz potvrdu operatera, ne pravilo.*

### Tok na ekranu
1. „+ Upis“ → obrazac kao i do sada: program, školska godina, početak, upozorenje o starosti s kvačicom.
2. Dugme obrasca više nije „Upiši dijete“, nego **„Dalje — pregled“**. Ništa se još ne sprema.
3. U istom prozoru otvara se **pregled** (SPEC §C):
   - **Dijete:** ime, datum rođenja, starost na dan početka („4 god. i 3 mj. na 01.09.2026.“);
   - **Upis:** program, ustanova (u boji ustanove), školska godina, datum početka;
   - **Kupac na računu:** ime i adresa, tačno kako će stajati na računu. Ako porodica nema kupca ili adresu, piše crveno, jer se račun tada ne može izdati;
   - **Šta će biti fakturisano:**
     - mjesečna školarina po cjenovniku, s rangom djeteta među braćom i sestrama u istoj ustanovi (puni ili umanjeni iznos);
     - upisnina, depozit i materijal ako dospijevaju, i zašto neka stavka ne dospijeva (npr. „depozit prenesen iz prošle godine“);
     - za IDSS: predloženi plan rata (broj rata, iznos rate, ukupno). Plan se i dalje potvrđuje u sljedećem koraku, kao i sada;
   - **Upozorenja:** starost izvan uobičajene, s „potvrđeno“ (DL-P038), i cijena koje nema u cjenovniku.
4. Dugmad: **„Nazad na izmjenu“** (vraća obrazac s istim podacima) i **„Potvrđujem i spremam“**. Bez tog klika upis se ne sprema.
5. Poslije spremanja sve ide kao do sada: za IDSS se otvara plan plaćanja.

### Kako se računa (bez nove logike, M-7)
- Nova čista funkcija `enrolmentReview` (`src/features/families/enrolment-review.ts`). Ona samo sastavlja postojeće funkcije, sa novim upisom dodanim u porodicu:
  - starost: `ageText`, `enrolmentAgeWarning`;
  - školarina i rang: `buildFamilyPricing`;
  - upisni troškovi: `buildEnrolmentFeeInvoice` (ista funkcija koja kasnije pravi račun, pa pregled i račun ne mogu biti različiti);
  - IDSS plan: `defaultIdssPlan`.
- Greška jedne stavke (npr. cijena nije u cjenovniku) ne ruši pregled: ta stavka se prikaže crveno, a ostale normalno.
- Bez promjene baze, bez nove komande i bez nove biblioteke (M-12).

### Šta ostaje kako jeste
- „Dopuna podataka o djeci“ (upis više uvezene djece odjednom) **nema** ovaj pregled: ona već prikazuje tabelu svih redova prije spremanja. *Prijedlog Direktoru.*
- Automatske ispravke imena (A7) vide se u obrascu djeteta, a pregled pokazuje ime kako je spremljeno.

### Testovi
- `enrolment-review.test.ts`:
  - IMH dijete prvo u porodici: puna cijena, upisnina, depozit i materijal;
  - drugo dijete: umanjena cijena;
  - IDSS učenik: plan od 10 rata;
  - nastavak iz prošle godine: upisnina se ne naplaćuje, uz razlog;
  - porodica bez kupca: crvena napomena;
  - cijena koje nema: ta stavka crveno, ostale prikazane;
  - starost izvan uobičajene: upozorenje i oznaka potvrde.
- Postojeći testovi ostaju zeleni; tsc, eslint, build.

### Gotovo kada
- Novi upis se ne može spremiti bez „Potvrđujem i spremam“.
- Iznosi u pregledu jednaki su iznosima na prvom računu za taj upis (isti kod).
- Direktor je provjerio u aplikaciji (C-13).

## Korak 4 — D (adresa po dijelovima, migracija)

*Direktor je odobrio plan i prijedloge D1–D3 (2026-11-28: „Da, odobravam“).*

### Šta FAS vidi
1. U obrascu porodice umjesto jednog polja „Adresa (za račune)“ su četiri polja, u jednom redu preko cijele širine:
   - **„Ulica i broj“** (obavezno; mora imati broj ili „bb“, npr. „Buka 13“, „Put života bb“);
   - **„Poštanski broj“** (obavezno);
   - **„Mjesto“** (obavezno; veliko početno slovo, kao kod imena);
   - **„Država“**: lista, zadano „Bosna i Hercegovina“.
2. Ispod polja piše kako će adresa stajati na računu: „Na računu: Buka 13, 71000 Sarajevo“. Za drugu državu dodaje se država: „…, 10000 Zagreb, Hrvatska“.
3. Na kartici porodice adresa se i dalje vidi u jednom redu. Ako je nepotpuna, piše crveno „Adresa nepotpuna — dopunite je“, a dugme vodi ravno u obrazac (jedan klik).
4. „Za provjeru“ dobija dio **„Porodice s nepotpunom adresom“**: spisak porodica kojima migracija nije mogla podijeliti adresu. Klik otvara karticu porodice. Broj na dugmetu „Za provjeru“ uključuje i njih.
   - **Dopuna (Direktor, 2026-11-28: „Tabela s dugmetom“):** brojanje je pokazalo 353 adrese sa samo „Ulica i broj“. Zato je to tabela preko cijele širine. U svakom redu su ulica, poštanski broj, mjesto, dugme „71000 Sarajevo“ (samo brzo popunjavanje) i „Spremi“. FAS sprema svaki red, a dopuna ide u „Dnevnik izmjena“.

### Poštanski broj po državi
| Država | Format | Primjer |
|---|---|---|
| Bosna i Hercegovina | 5 cifara, 70000–89999 | 71000, 88000, 89101 |
| Hrvatska, Srbija, Crna Gora, Njemačka | 5 cifara | 10000, 11000, 81000, 80331 |
| Slovenija, Austrija, Švicarska | 4 cifre | 1000, 1010, 8001 |
| Druga država | slobodno, do 10 znakova | — |

SPEC (§D) navodi „71000 … 89000“ za BiH. To bi odbilo npr. Trebinje (89101) i Jajce (70101). Prijedlog: **70000–89999** (pitanje D1).

### Baza (migracija 018)
- `families` dobija kolone `street`, `postal_code`, `place` i `country` (ISO kod, zadano `BA`).
- Kolona `address` **ostaje**. U njoj je uvijek red za račun, sastavljen iz dijelova pri svakom spremanju (u Rustu). Zato se kod računa, PDF-a, DOCX-a i uvoza ne mijenja: svi i dalje čitaju `family.address`.
- **Postojeće adrese** dijeli sama migracija, u SQL-u, bez nagađanja:
  - adresa oblika „Ulica i broj, 71000 Mjesto“ dijeli se na ulicu, poštanski broj i mjesto, s državom `BA`. Uslov: zadnji dio počinje s 5 cifara i razmakom;
  - ako je zadnji dio „Bosna i Hercegovina“ ili „BiH“, on se skida i dijeli se ostatak;
  - sve ostalo (npr. samo „Sarajevo“, adresa bez poštanskog broja, strana adresa) ostaje cijelo u „Ulica i broj“, s praznim poštanskim brojem i mjestom. Takva porodica je na spisku „Porodice s nepotpunom adresom“.
- „Nepotpuna adresa“ se **ne sprema** kao poseban podatak, nego se računa iz praznog poštanskog broja ili mjesta (M-7). Zato porodica nestaje sa spiska čim FAS dopuni adresu.
- **Izdati računi se ne mijenjaju:** `buyer_address` na računu ostaje kakav je bio na dan izdavanja.
- Rollback: nove kolone koristi samo obrazac, a `address` ostaje netaknut.

### Pravila (jedno pravilo, jedno mjesto, M-7)
- TypeScript (obrazac, nivo 1 i 2) i Rust (spremanje, nivo 3) imaju iste provjere dijelova i isto sastavljanje reda za račun. Oba jezika imaju **iste tabelarne testne primjere**.
- Rust odbija nepotpunu ili neispravnu adresu pri spremanju porodice, i kad se zove mimo obrasca.
- **Postojeća porodica s nepotpunom adresom** može se i dalje spremiti, npr. kad se mijenja samo naziv. Inače FAS ne bi mogao raditi s njom dok ne nađe adresu. Nova porodica mora imati potpunu adresu (pitanje D3).
- Za porodicu bez adrese račun se i dalje ne izdaje, kao do sada.

### Testovi
- **Migracija 018**, na bazi s primjerima:
  - „Buka 13, 71000 Sarajevo“;
  - „Put života bb, 88000 Mostar, Bosna i Hercegovina“;
  - samo „Sarajevo“;
  - prazna adresa;
  - strana adresa.

  Svaki primjer se podijeli ili ostane cijel, kako piše gore. `address` i `buyer_address` ostaju nepromijenjeni.
- Provjere dijelova i sastavljanje reda za račun: isti primjeri u TS-u i Rustu, za svaku državu iz tabele.
- Backend odbija novu porodicu s nepotpunom adresom.
- **Prije izrade:** na kopiji baze u scratchpadu prebrojim adrese koje će se podijeliti i one koje ostaju za dopunu. Ispisujem samo brojeve, bez ličnih podataka. Direktor dobija te brojeve prije C-13.

### Šta ostaje kako jeste
- Adresa ustanove u „Postavke“ (zaglavlje računa) ostaje jedno polje.
- Uvoz iz starog Excela upisuje adresu kao tekst, a dijeli se po istom pravilu kao u migraciji.
- Nema nove biblioteke (M-12) ni novih ličnih podataka (M4).

### Pitanja za Direktora (prije izrade)
| # | Pitanje | Prijedlog |
|---|---|---|
| D1 | Raspon poštanskih brojeva za BiH | **70000–89999**. SPEC kaže 71000–89000, što bi odbilo Trebinje i Jajce. |
| D2 | Koje države u listi? | BiH, Hrvatska, Srbija, Crna Gora, Slovenija, Austrija, Njemačka, Švicarska i „Druga država“. |
| D3 | Postojeća porodica s nepotpunom adresom | Može se spremiti. Ima crvenu napomenu i stoji na spisku u „Za provjeru“ dok se adresa ne dopuni. |

### Gotovo kada
- Sve adrese oblika „…, 71000 Sarajevo“ podijeljene su bez gubitka, a ostale su na spisku za dopunu.
- Izdati računi su nepromijenjeni, a novi računi imaju adresu u istom obliku kao do sada.
- Backend odbija novu porodicu s neispravnom adresom.
- Direktor je provjerio u aplikaciji (C-13).
