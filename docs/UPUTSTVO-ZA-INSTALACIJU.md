# Uputstvo za instalaciju — Fakturisanje IMH & IDSS

Aplikacija se instalira **samo na računar finansijsko-administrativnog menadžera**. Svi podaci ostaju na tom računaru, šifrovani. Nema prijave i nema interneta.

## 1. Instalacija (jednom)
1. Kopirajte instalacioni fajl `Fakturisanje IMH IDSS_x.y.z_x64-setup.exe` na računar (USB ili mrežni disk).
2. Pokrenite ga dvostrukim klikom. Instalaciju radite pod **svojim Windows nalogom**, jer je ključ baze vezan za taj nalog.
3. Windows može prikazati upozorenje „Windows je zaštitio vaš računar“, jer instaler još nije digitalno potpisan. Kliknite **Više informacija → Ipak pokreni**.
4. Na kraju instalacije pokrenite aplikaciju iz Start menija: **Fakturisanje IMH IDSS**.

## 2. Prvo pokretanje
*Na početnom ekranu je **„Uputstvo za rad“**: lekcije za svaki posao u aplikaciji, korak po korak.*

1. Aplikacija prikazuje **ključ za oporavak**.
   - **Odštampajte ga** i predajte direktoru na čuvanje (sef). Ne šaljite ga emailom ni porukom.
   - Ključ se prikazuje samo jednom. Bez njega se rezervna kopija ne može otvoriti na drugom računaru.
2. Označite „Ključ je odštampan…“ i kliknite **Nastavi**.
3. Unesite svoje ime, funkciju, email i telefon. Ime se štampa kao „Fakturisao/la“ na računima.

## 3. Prije prvog računa (jednom)
0. **Postavke → Uvoz iz starog rješenja (Excel):** odaberite najnoviji dokument `Faktura_IDSS_&_IMH_<godina>.xlsm`. Aplikacija prvo pokaže koliko računa, porodica i djece će uvesti, upozorenja i od kojeg broja nastavlja nova numeracija. Tek tada kliknite **Uvezi**. Nakon uvoza:
   - adrese se popune same: ulica bez mjesta dobija „71000 Sarajevo“, a gdje adrese nema ili nije ispravna piše „Nepoznato bb, 71000 Sarajevo“; po potrebi se kasnije mijenjaju u **„Uredi porodicu“**;
   - **Za provjeru** (gornja traka): riješite nalaze uvoza;
   - **Porodice i djeca → Dopuna podataka o djeci:** svakom uvezenom djetetu upišite datum rođenja i upis u program (na kartici porodice takvo dijete ima oznaku „Dopuniti podatke (uvoz)“).
1. **Postavke → Ustanove (IMH i IDSS):** provjerite podatke iz memoranduma i bankovni račun. U polje **„Napomena na računu“** unesite tačan tekst koji ustanova želi na računu (npr. PDV napomena), ako ga treba.
2. **Postavke → Pravila naplate — odluke Školskog odbora IDSS:** za školsku godinu unesite broj i datum odluke, rok posljednje rate (ako je odlučen) i mjesece naplate doručka.
3. **Outlook:** u **Fakturisanje → IMH ili IDSS → D. Pošalji Office Manageru** kliknite **„Pripremi e-mail za Office Managera“** i provjerite da se otvara **nacrt koji se može uređivati**, s prilozima. Ako se otvara drugi program ili poruka bez dugmeta „Pošalji“, javite direktoru (vjerovatno je instaliran „novi Outlook“).
4. **QR kod na uplatnici:** jednom ga skenirajte u aplikaciji banke (bez potvrde uplate) i provjerite primaoca, IBAN i iznos.

## 4. Rezervne kopije (obavezno)
1. **Postavke → Rezervne kopije → Odaberi folder.** Odaberite mrežni disk ili OneDrive, nikako isti disk na kojem je Windows.
2. Na kraju svakog radnog dana kliknite **Napravi rezervnu kopiju**. Ispod piše **„Posljednja rezervna kopija“**; crveno je ako kopije nema ili je starija od 7 dana.
3. Kopije su šifrovane (`.fkbak`). Bez aplikacije i ključa ih niko ne može pročitati.

## 5. Zaštita računara
- U Windows postavkama (Postavke → Računi → Opcije prijave, i čuvar ekrana) podesite da se računar **zaključa nakon 5 minuta** neaktivnosti (odluka Direktora G6).
- Kada napuštate računar, zaključajte ga tipkama **Windows + L**.
- Više o zaštiti podataka: `docs/ZASTITA-PODATAKA.md` i lekcija **„Zaštita podataka“** u **„Uputstvo za rad“** na početnom ekranu.

## 6. Ako računar otkaže
1. Instalirajte aplikaciju na novi računar.
2. U **Postavke → Rezervne kopije → Vrati iz rezervne kopije** odaberite posljednju kopiju.
3. Upišite **ključ za oporavak** iz sefa.

## 7. Šta aplikacija ne radi
- Ne šalje podatke na internet i nema „oblaka“.
- Ne može se otvoriti na drugom Windows nalogu bez ključa za oporavak.
