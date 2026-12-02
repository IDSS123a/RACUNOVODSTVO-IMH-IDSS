# Fakturisanje IMH & IDSS

Desktop aplikacija za Windows za fakturisanje dvije ustanove: **IMH** (vrtić: Toddlers, Preschoolers, IDSS Preschoolers) i **IDSS** (osnovna škola I–IX). Radi samo na jednom računaru, bez interneta. Svi podaci su šifrovani na tom računaru.

---

# A. Uputstvo za Direktora i FAS

## 1. Kako pokrenuti aplikaciju

Postoje tri načina. Za probu u ponedjeljak dovoljan je način **1a** ili **1b**.

### 1a. Na razvojnom računaru (ovaj računar, gdje je kod)
1. Otvorite **PowerShell** (Start → upišite „PowerShell“ → Enter).
2. Upišite redom, pa Enter poslije svakog reda:
   ```powershell
   cd C:\dev\RACUNOVODSTVO-IMH-IDSS
   ```
   ```powershell
   npm run tauri dev
   ```
3. Prvo pokretanje traje 1–2 minute, a sljedeća desetak sekundi. Otvara se prozor **„Fakturisanje IMH & IDSS“**.
4. PowerShell prozor ostavite otvorenim dok radite. Kad ga zatvorite, zatvara se i aplikacija.

### 1b. Samostalna aplikacija (jedan .exe fajl, bez PowerShella)
1. Fajl aplikacije je ovdje:
   `C:\dev\RACUNOVODSTVO-IMH-IDSS\src-tauri\target\release\fakturisanje-imh-idss.exe`
2. Desni klik na fajl → **Pošalji na → Radna površina (napravi prečicu)**. Od tada aplikaciju pokrećete dvostrukim klikom na prečicu na radnoj površini.
3. Ako fajla nema ili je zastario (poslije ispravki), napravite ga ponovo (traje 5–10 minuta):
   ```powershell
   cd C:\dev\RACUNOVODSTVO-IMH-IDSS
   ```
   ```powershell
   npm run tauri build -- --no-bundle
   ```

### 1c. Instalacijski program (za računar FAS-a)
Vidi poglavlje 2.

> **Važno:** aplikacija se može otvoriti **samo jednom**. Ako piše „Aplikacija je već otvorena u drugom prozoru“, zatvorite drugi prozor, uključujući i onaj iz načina 1a. Načini 1a, 1b i 1c na istom računaru koriste **istu bazu**.

## 2. Kako instalirati na drugi računar (računar FAS-a)

### 2.1 Napravite instalacijski program (jednom, na razvojnom računaru)
1. Računar mora biti na internetu, jer pri prvom buildu Tauri preuzima alate za izradu instalera (NSIS, WiX).
2. U PowerShellu:
   ```powershell
   cd C:\dev\RACUNOVODSTVO-IMH-IDSS
   ```
   ```powershell
   npm run tauri build
   ```
3. Kad završi, instaler je ovdje:
   - `src-tauri\target\release\bundle\nsis\Fakturisanje IMH IDSS_<verzija>_x64-setup.exe` (preporuka);
   - u folderu `src-tauri\target\release\bundle\msi\` je i MSI instaler, ako zatreba.

### 2.2 Instalirajte na računar FAS-a
Detaljno, s prvim pokretanjem i ključem za oporavak: **[docs/UPUTSTVO-ZA-INSTALACIJU.md](docs/UPUTSTVO-ZA-INSTALACIJU.md)**. Ukratko:
1. Kopirajte `…_x64-setup.exe` na računar FAS-a (USB ili mrežni disk) i pokrenite ga **pod Windows nalogom FAS-a**.
2. Windows može reći „Windows je zaštitio vaš računar“, jer instaler nije digitalno potpisan. Kliknite **Više informacija → Ipak pokreni**.
3. Pokrenite aplikaciju iz Start menija: **Fakturisanje IMH IDSS**.
4. Pri prvom pokretanju aplikacija pokaže **ključ za oporavak**. Odštampajte ga i dajte Direktoru na čuvanje.
5. Upišite ime operatera (štampa se na računima kao „Fakturisao/la“).

### 2.3 Ako želite prenijeti postojeće podatke na računar FAS-a
1. Na starom računaru: **Postavke → Rezervne kopije → Napravi rezervnu kopiju**.
2. Kopirajte fajl `.fkbak` na novi računar.
3. Na novom računaru: **Postavke → Rezervne kopije → Vrati iz rezervne kopije…**, odaberite fajl i upišite **ključ za oporavak** sa starog računara.

## 3. Kako uvesti podatke iz starog Excela (xlsm)

1. Pokrenite aplikaciju (poglavlje 1).
2. Gornja traka → **Postavke** → kartica **„Uvoz iz starog rješenja (Excel)“** → **„Odaberi Excel dokument…“**.
3. Odaberite najnoviji `Faktura_IDSS_&_IMH_<godina>.xlsm`. Aplikacija čita samo vrijednosti ćelija; makroi se nikad ne pokreću.
4. Aplikacija **prvo pokaže** šta će uvesti, i još ništa ne sprema:
   - broj novih računa, porodica i djece;
   - tabelu po ustanovi, s brojem od kojeg nastavlja nova numeracija;
   - **„Računi koji se NEĆE uvesti“** i razlog za svaki.
5. Po želji: **„Sačuvaj izvještaj za knjigovođu (Excel)“**.
6. Kliknite **„Uvezi“**. Na kraju piše „Uvoz je završen“, s brojevima i novom numeracijom.
7. Poslije uvoza:
   - **Adrese se popune same** (odluka Direktora, 03.12.2026): ulica bez mjesta dobija „71000 Sarajevo“ (npr. „Buka 13, 71000 Sarajevo“), a gdje adrese nema ili nije ispravna piše **„Nepoznato bb, 71000 Sarajevo“**. Operater adresu kasnije po potrebi mijenja na kartici porodice: **„Uredi porodicu“**.
   - **Za provjeru** (gornja traka, s brojem): riješite nalaze uvoza.
   - **Porodice i djeca → „Dopuna podataka o djeci“**: svakom uvezenom djetetu upišite datum rođenja i upis u program. Bez toga mjesečno fakturisanje ne zna koga i koliko fakturisati.
8. Uvoz se može ponoviti s novijim dokumentom: ništa se ne duplira, a dolaze samo nove stvari.

> **Proba prije zvaničnog rada (dogovor od 29.11.2026):** u ponedjeljak se uvozi xlsm i Azra provjerava sve u aplikaciji. Kada Direktor kaže da je proba gotova, sve unose iz probe briše razvojni tim (Claude), prema dogovorenom postupku. Ostaju cjenovnik i postavke, a onda slijedi zvanični uvoz.

## 4. Svakodnevni rad
- Na početnom ekranu je **„Uputstvo za rad“**: lekcije za svaki posao, korak po korak.
- Posao se bira na početnom ekranu (1 Fakturisanje, 2 Ostalo fakturisanje, 3 Izvještavanje), zatim ustanova (IMH ili IDSS), pa koraci A, B, C …
- Na kraju dana: **Postavke → Rezervne kopije → Napravi rezervnu kopiju**. Tamo piše i datum posljednje kopije.

## 5. Gdje su podaci
- Baza i ključ: `%APPDATA%\ba.idss.fakturisanje\` (`fakturisanje.db.enc`, `database.key`). **Ne brišite i ne mijenjajte ove fajlove ručno.**
- Kopija prije brisanja probnih podataka (29.11.2026): `%APPDATA%\ba.idss.fakturisanje\kopija-prije-brisanja-2026-11-29\`.
- Zaštita podataka: [docs/ZASTITA-PODATAKA.md](docs/ZASTITA-PODATAKA.md).

## 6. Ako nešto ne radi
| Poruka ili problem | Šta uraditi |
|---|---|
| „Aplikacija je već otvorena u drugom prozoru“ | Zatvorite drugi prozor aplikacije i PowerShell iz načina 1a, pa pokrenite ponovo. |
| `Port 5173 is already in use` (način 1a) | Zatvorite drugi PowerShell u kojem radi aplikacija. Ako ga nema: Task Manager → završite procese „Node.js“, pa pokrenite ponovo. |
| Prazan ili crveni ekran s porukom greške | Napravite snimak ekrana i pošaljite ga razvojnom timu. |
| Uvoz kaže da nema ništa novo | Dokument je već uvezen; uvezite noviji. |

---

# B. Developer notes

Governed by **Commander v1.8.1**. Start with:
- `CLAUDE.md` — standing orders for AI coding assistants;
- `CONSTITUTION.md` — project scope and binding business rules;
- `DECISION_LOG.md` — stack and architecture decisions;
- `specs/` — SPEC, PLAN and TASKS per feature;
- `sprints/` — sprint plans and handoff notes;
- `docs/business-rules/` — cited business-rule analysis (Bosnian);
- `docs/forensics/` — forensic analysis of the legacy application (Bosnian).

## Stack

Tauri 2, React 19 and TypeScript (strict), built with Vite and Tailwind 4. Data is stored in a local SQLite database (rusqlite) that is serialised and encrypted with AES-256-GCM. The key is protected by Windows DPAPI, with a recovery key. See DECISION_LOG DL-P001 / DL-P004.

## Prerequisites (Windows)

- Node.js ≥ 22
- Rust ≥ 1.90 (`rustup update stable`)
- Microsoft C++ Build Tools (MSVC) and WebView2 runtime (Tauri prerequisites)

## Commands

| Command | Purpose |
|---|---|
| `npm install` | install dependencies |
| `npm run tauri dev` | run the desktop app in development |
| `npm run typecheck` | TypeScript check |
| `npm test` | unit tests (Vitest) |
| `npm run lint` | ESLint |
| `cargo test` (in `src-tauri`) | Rust tests; full stress run: `STRESS_SEEDS=12 STRESS_STEPS=400 cargo test stress` |
| `cargo clippy --all-targets -- -D warnings` (in `src-tauri`) | Rust lint |
| `npm run guard` | Commander project-guard scan (forbidden patterns) |
| `npm run tauri build -- --no-bundle` | release executable only (`src-tauri/target/release/fakturisanje-imh-idss.exe`), no download |
| `npm run tauri build` | Windows installers (NSIS and MSI); the first run downloads the bundler tools |
