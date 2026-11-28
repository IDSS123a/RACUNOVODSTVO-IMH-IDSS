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
Kao korak 2.
