/**
 * „Uputstvo za rad“ on the home screen (Operator Learning Center; Director, 2026-11-28: in Bosnian). Only what the
 * application really does, checked against the code on 2026-11-28. Every button or field named in a step is listed
 * in `labels`; a test fails when one of them no longer exists in the application, so the guide cannot silently go
 * out of date. What happens outside the application is marked `confirm` (to be confirmed by the Director).
 */
export interface LearningStep {
  readonly text: string;
  /** Exact texts of the screen the step names (a stable part of a button that also shows a number). */
  readonly labels: ReadonlyArray<string>;
  /** Outside the application or not verifiable from the code: shown as „potrebna potvrda“. */
  readonly confirm?: boolean;
}

export interface LearningLesson {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly steps: ReadonlyArray<LearningStep>;
}

export const LEARNING_LESSONS: ReadonlyArray<LearningLesson> = [
  {
    id: 'start',
    title: 'Kako je aplikacija organizovana',
    summary: 'Početna → zadatak → ustanova → koraci A, B, C … u boji ustanove.',
    steps: [
      { text: 'Na ekranu „Početna“ izaberite zadatak: 1 „Fakturisanje“, 2 „Ostalo fakturisanje“ ili 3 „Izvještavanje“.', labels: ['Početna', 'Fakturisanje', 'Ostalo fakturisanje', 'Izvještavanje'] },
      { text: 'Zatim izaberite ustanovu: IMH ili IDSS. Svi ekrani tog posla su u boji izabrane ustanove. „Druga ustanova“ vraća na izbor ustanove.', labels: ['Druga ustanova'] },
      { text: 'Posao je podijeljen u korake označene slovima A, B, C … Radite ih redom.', labels: [] },
      { text: 'Podaci su uvijek jedan klik daleko, u gornjoj traci: „Porodice i djeca“, „Cjenovnik“, „Dnevnik izmjena“ i „Postavke“. Dugme „Nazad“ vraća korak po korak.', labels: ['Porodice i djeca', 'Cjenovnik', 'Dnevnik izmjena', 'Postavke', 'Nazad'] },
    ],
  },
  {
    id: 'import',
    title: 'Početak rada: uvoz iz starog Excela',
    summary: 'Uvoz posljednjeg stanja iz xlsm dokumenta, pa provjera i dopuna podataka prije prvog fakturisanja.',
    steps: [
      { text: '„Postavke“ → „Uvoz iz starog rješenja (Excel)“ → „Odaberi Excel dokument…“. Aplikacija prvo pokaže šta će uvesti i „Računi koji se NEĆE uvesti“, a tek onda uvozi na dugme „Uvezi“. Uvoz se može ponoviti s novijim dokumentom — ništa se ne duplira.', labels: ['Postavke', 'Uvoz iz starog rješenja (Excel)', 'Odaberi Excel dokument…', 'Računi koji se NEĆE uvesti', 'Uvezi'] },
      { text: '„Sačuvaj izvještaj za knjigovođu (Excel)“ sprema spisak svih nelogičnosti iz starog dokumenta.', labels: ['Sačuvaj izvještaj za knjigovođu (Excel)'] },
      { text: 'Adrese se pri uvozu popune same: ulica bez mjesta dobija 71000 Sarajevo, a gdje adrese nema ili nije ispravna piše: Nepoznato bb, 71000 Sarajevo. Adresu kasnije po potrebi promijenite na kartici porodice: „Uredi porodicu“.', labels: ['Uredi porodicu'] },
      { text: 'Nakon uvoza: „Za provjeru“ (gornja traka) — nalazi uvoza koje treba riješiti.', labels: ['Za provjeru'] },
      { text: 'Prije prvog fakturisanja: „Porodice i djeca“ → „Dopuna podataka o djeci“ — za svako uvezeno dijete datum rođenja i upis u program.', labels: ['Porodice i djeca', 'Dopuna podataka o djeci'] },
    ],
  },
  {
    id: 'monthly',
    title: 'Mjesečno fakturisanje',
    summary: 'Fakture po cjenovniku za sljedeći mjesec, od provjere spiska do praćenja naplate.',
    steps: [
      { text: 'A. „Provjeri spisak djece“: aplikacija crveno pokazuje šta treba ispraviti prije fakturisanja, navodi djecu bez upisa i upozorenja (npr. upis izvan uobičajene starosti). Za IDSS predložene planove rata prihvatite dugmetom „Prihvati predložene planove“.', labels: ['Provjeri spisak djece', 'Prihvati predložene planove'] },
      { text: 'B. „Kreiraj fakture“: za svako dijete vidite prijedlog fakture sa stavkama i iznosom. „Kreiraj sve“ izdaje sve prijedloge odjednom; „Pojedinačno — jedno dijete“ izdaje fakturu za jedno dijete.', labels: ['Kreiraj fakture', 'Kreiraj sve', 'Pojedinačno — jedno dijete'] },
      { text: 'C. „Štampaj fakture“: „Sačuvaj sve kao PDF (.zip)“ ili „Sačuvaj sve kao DOCX (.zip)“ spremi sve fakture odjednom.', labels: ['Štampaj fakture', 'Sačuvaj sve kao PDF (.zip)', 'Sačuvaj sve kao DOCX (.zip)'] },
      { text: 'D. „Pošalji Office Manageru“: „Pripremi e-mail za Office Managera“ pravi nacrt e-maila u Outlooku s fakturama u prilogu.', labels: ['Pošalji Office Manageru', 'Pripremi e-mail za Office Managera'] },
      { text: 'Izvan aplikacije: Office Manager prima PDF fakture od FAS-a, šalje ih roditeljima i s roditeljima komunicira o plaćanju. Uplate zatim evidentirate vi, u koraku E.', labels: [] },
      { text: 'E. „Prati naplatu“: vidite koliko je fakturisano, naplaćeno i otvoreno. Polje „Traži račun“ nalazi bilo koji račun ustanove; klik na račun otvara ga za uplatu ili storno.', labels: ['Prati naplatu', 'Fakturisano', 'Naplaćeno', 'Otvoreno', 'Traži račun'] },
    ],
  },
  {
    id: 'other',
    title: 'Ostalo fakturisanje',
    summary: 'Sve što nije u cjenovniku: ljetna škola, sekcija, izlet … Jedna faktura po djetetu.',
    steps: [
      { text: 'A. „Unesi fakturu/e“: upišite „Naziv usluge“, „Količina“, „Cijena (KM)“ i „Osnov“, te „Mjesec usluge“ i „Datum izdavanja“.', labels: ['Unesi fakturu/e', 'Naziv usluge', 'Količina', 'Cijena (KM)', 'Osnov', 'Mjesec usluge', 'Datum izdavanja'] },
      { text: 'Izaberite djecu: pretraga „Traži dijete ili porodicu…“ ili „Označi sve prikazane“. Dugme „Kreiraj … faktura“ izdaje po jednu fakturu za svako izabrano dijete.', labels: ['Traži dijete ili porodicu…', 'Označi sve prikazane'] },
      { text: 'B. „Štampaj fakture“ i C. „Pošalji Office Manageru“ rade isto kao kod mjesečnog fakturisanja.', labels: ['Štampaj fakture', 'Pošalji Office Manageru'] },
    ],
  },
  {
    id: 'payment',
    title: 'Uplata i obavijest o ostatku',
    summary: 'Evidentiranje uplate, potvrda o uplati i obavijest kad je plaćen samo dio.',
    steps: [
      { text: 'Otvorite račun: u koraku E „Prati naplatu“ ili na kartici porodice u okviru „Saldo porodice“.', labels: ['Prati naplatu', 'Saldo porodice'] },
      { text: 'U obrascu uplate upišite datum, iznos, „Uplatio/la“, „Odnos prema djetetu“ i referencu, pa kliknite „Evidentiraj uplatu“. Uplatiti može bilo ko iz porodice.', labels: ['Uplatio/la', 'Odnos prema djetetu', 'Evidentiraj uplatu'] },
      { text: 'Ako je račun već plaćen, iznos veći od ostatka ili ista uplata već unesena, aplikacija to kaže i traži kvačicu prije spremanja.', labels: [] },
      { text: 'Nakon spremanja zeleni okvir na vrhu računa kaže šta je spremljeno i koliko je ostalo za uplatu.', labels: [] },
      { text: 'Kada je plaćen samo dio, „Obavijest o neplaćenom ostatku…“ pravi PDF s uplatnicom za ostatak. Račun se ne mijenja.', labels: ['Obavijest o neplaćenom ostatku…'] },
      { text: 'Pored svake uplate „Potvrda o uplati“ pravi potvrdu za roditelja.', labels: ['Potvrda o uplati'] },
    ],
  },
  {
    id: 'prepayment',
    title: 'Uplata bez računa (pretplata)',
    summary: 'Novac primljen prije računa ili više nego što račun traži — saldo djeteta s minusom.',
    steps: [
      { text: '„Porodice i djeca“ → porodica → okvir „Saldo porodice“ → „Evidentiraj uplatu bez računa (pretplata)…“. Izaberite ustanovu i dijete.', labels: ['Porodice i djeca', 'Saldo porodice', 'Evidentiraj uplatu bez računa (pretplata)…'] },
      { text: 'Saldo s minusom znači da je dijete u pretplati. Višak uplate na računu također postaje pretplata djeteta.', labels: [] },
      { text: 'Kada račun čeka uplatu, a dijete ima pretplatu, na računu piše „Dijete ima pretplatu — primijeniti je na račun?“. Ništa se ne primjenjuje bez vašeg klika na „Primijeni …“.', labels: ['Dijete ima pretplatu — primijeniti je na račun?'] },
      { text: 'Kod djeteta su i „Primijeni na račun…“ i „Povrat…“. Svaka primjena i povrat mogu se stornirati.', labels: ['Primijeni na račun…', 'Povrat…'] },
    ],
  },
  {
    id: 'storno',
    title: 'Storno',
    summary: 'Ništa se ne briše: ispravka fakture, knjižno odobrenje i storno uplate.',
    steps: [
      { text: 'Pogrešan ili otkazan račun: na računu „Knjižno odobrenje (storno)…“ izdaje knjižno odobrenje za cijeli iznos ili za pojedine stavke.', labels: ['Knjižno odobrenje (storno)…'] },
      { text: 'Pogrešan kupac, adresa, datum ili stavka: na računu „Ispravi fakturu…“ otvara kopiju fakture. Izmijenite šta treba, upišite razlog, pa „Dalje — pregled“ i „Potvrđujem i izdajem“. Aplikacija u jednom koraku izdaje knjižno odobrenje za staru i ispravljenu fakturu s novim brojem.', labels: ['Ispravi fakturu…', 'Dalje — pregled', 'Potvrđujem i izdajem'] },
      { text: 'Stavka po cjenovniku se ne prepravlja ručno: zadržite je ili uklonite. Ako je iznos pogrešan, prvo ispravite cjenovnik, upis ili plan, pa kliknite „Preračunaj po cjenovniku“. Kvačica „Prenesi uplate na ispravljenu fakturu“ prenosi već uplaćeno.', labels: ['Preračunaj po cjenovniku', 'Prenesi uplate na ispravljenu fakturu'] },
      { text: 'Pogrešna uplata: pored uplate „Storno uplate“, uz razlog. Uplata ostaje vidljiva, precrtana.', labels: ['Storno uplate'] },
      { text: 'Svaki storno je zapisan u „Dnevnik izmjena“.', labels: ['Dnevnik izmjena'] },
    ],
  },
  {
    id: 'families',
    title: 'Porodice, djeca i upisi',
    summary: 'Nova porodica i adresa, dijete, upis s pregledom prije spremanja, grupa i ispis.',
    steps: [
      { text: '„Nova porodica“ i „Dodaj dijete“: aplikacija ispravlja oblik imena i pokazuje „Ispravljeno — biće spremljeno kao …“. Moguć duplikat najavljuje prozorom „Možda već postoji“.', labels: ['Nova porodica', 'Dodaj dijete', 'Ispravljeno — biće spremljeno kao', 'Možda već postoji'] },
      { text: 'Adresa porodice ima četiri polja: „Ulica i broj“, „Poštanski broj“, „Mjesto“ i „Država“. Ispod njih piše kako će adresa stajati na računu („Na računu: …“). Nova porodica mora imati cijelu adresu.', labels: ['Ulica i broj', 'Poštanski broj', 'Mjesto', 'Država', 'Na računu: '] },
      { text: 'Nepotpuna adresa piše crveno na kartici porodice; dugme „Dopuni adresu“ otvara obrazac.', labels: ['Dopuni adresu'] },
      { text: 'Novi upis: „+ Upis“ → program i početak → „Dalje — pregled“. Pregled pokazuje dijete, kupca na računu i šta će biti fakturisano. Upis se sprema tek na „Potvrđujem i spremam“.', labels: ['Dalje — pregled', 'Potvrđujem i spremam'] },
      { text: 'Starost izvan uobičajene za program je upozorenje, ne zabrana: potvrdite je kvačicom ili kasnije na kartici dugmetom „Potvrdi upis“.', labels: ['Potvrdi upis'] },
      { text: 'U IMH vrtiću „Promijeni grupu“ prebacuje dijete između Toddlers i Preschoolers od izabranog dana, bez nove upisnine.', labels: ['Promijeni grupu'] },
      { text: 'Ispis ili završetak upisa traži potvrdu i ne može se vratiti. Pogrešno unesen upis koji nije fakturisan briše se ikonom kante.', labels: ['Ispisati dijete iz ovog upisa?'] },
    ],
  },
  {
    id: 'privacy',
    title: 'Zaštita podataka',
    summary: 'Šifrovana baza, rezervna kopija, izvoz podataka porodice i rok čuvanja od 20 godina.',
    steps: [
      { text: 'Baza i rezervne kopije su šifrovane, a aplikacija radi samo na ovom računaru. U „Postavke“ kliknite „Napravi rezervnu kopiju“ na kraju svakog radnog dana. Tamo piše i „Posljednja rezervna kopija“.', labels: ['Postavke', 'Napravi rezervnu kopiju', 'Posljednja rezervna kopija'] },
      { text: 'Kada roditelj traži svoje podatke: kartica porodice → „Izvoz podataka porodice…“ → „PDF za roditelja“ (na memorandumu ustanove) ili „XLSX za evidenciju“.', labels: ['Izvoz podataka porodice…', 'PDF za roditelja', 'XLSX za evidenciju'] },
      { text: 'Računi i uplate čuvaju se 20 godina, a podaci djece trajno. Nakon roka u istom prozoru postoji „Anonimiziraj porodicu“. Porodica bez računa briše se dugmetom „Obriši“.', labels: ['Anonimiziraj porodicu', 'Obriši'] },
      { text: 'Sačuvane PDF, DOCX i XLSX fajlove čuvajte u službenim folderima ustanove i brišite nepotrebne kopije. Kada napuštate računar, zaključajte Windows (tipke Windows + L); Windows se sam zaključava nakon 5 minuta.', labels: [] },
    ],
  },
  {
    id: 'reports',
    title: 'Izvještavanje i kontrola',
    summary: 'Kontrolni panel, registar, izvoz, dnevnik izmjena i nalazi uvoza.',
    steps: [
      { text: '„Izvještavanje“ → ustanova → „Kontrolni panel“: pregled izdatih i naplaćenih računa.', labels: ['Izvještavanje', 'Kontrolni panel'] },
      { text: '„Registar faktura“: svi računi ustanove, s pretragom i filterima. Ovdje se samo gleda; uplate i storno rade se u koraku E ili na kartici porodice.', labels: ['Registar faktura'] },
      { text: '„Izvoz (XLSX, CSV, DOCX)“: registar i drugi pregledi za knjigovođu.', labels: ['Izvoz (XLSX, CSV, DOCX)'] },
      { text: '„Dnevnik izmjena“ (gornja traka): svaka izmjena u aplikaciji, s vremenom.', labels: ['Dnevnik izmjena'] },
      { text: '„Za provjeru“ (gornja traka, s brojem): nalazi uvoza iz starog Excela koje treba riješiti i „Porodice s nepotpunom adresom“.', labels: ['Za provjeru', 'Porodice s nepotpunom adresom'] },
      { text: 'U tabeli adresa upišite poštanski broj i mjesto ili kliknite „71000 Sarajevo“, pa „Spremi“. Svaki red spremate vi; dopuna se upisuje u „Dnevnik izmjena“.', labels: ['71000 Sarajevo', 'Spremi', 'Dnevnik izmjena'] },
    ],
  },
];
