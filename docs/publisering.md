# Publisering

Dette gjelder stats (`delebil@fredriklindseth.no`). Flex har egen gecko-id og ikke noe `package.sh` ennå. Før den kan publiseres, må Dele sitt symbol i `flex/icons/` byttes.

Begge butikkene får samme løp: installert og sjekket i egen nettleser før den gjøres offentlig.

## Pakk

Øk `"version"` i `stats/manifest.json` og kjør fra repo-roten:

```bash
./stats/scripts/package.sh
```

Det gir `stats/dist/min-bildeling-firefox-v<versjon>.zip` til Firefox og `-chrome-v<versjon>.zip` til Chrome, pluss den utpakkede Chrome-utgaven i `stats/dist/chrome/`. Chrome-manifestet lages av `chrome-manifest.mjs` fra `stats/manifest.json`, som er eneste kilde. `manifest.json` er skrevet for Firefox: bakgrunnen står bare som `background.scripts`, fordi Firefox ignorerer `service_worker` og AMO-validatoren varsler om den, og `gecko_android.strict_min_version` er 142 fordi `data_collection_permissions` kom i Firefox for Android 142. Desktop står på 140. `chrome-manifest.mjs` gjør første script om til `service_worker` og fjerner `browser_specific_settings` og `theme_icons`.

Byggevakten `sjekk-pakke.sh` går over begge zip-ene og sletter dem ved funn. Den ser etter persondata, rot fra utviklingen, endrede vendor-filer og manglende manifestkrav, og melder fil og linje uten innholdet. Navn, adresser og stedsnavn står bare i `~/.config/bildeleringen/persondata.txt`, én regex per linje, aldri i repoet. Pakken har ingen tredjepartskode, så `stats/scripts/vendor.sha256` er tom, og en fil i `vendor/` stopper pakken. Kommer det et bibliotek, legges sjekksummen inn der.

Etter vakten validerer `valider.sh` pakkene: `addons-linter` 10.15.0 på Firefox-zip-en og en lasting i hodeløs Chrome for Chrome-utgaven. Ingen advarsler er godtatt. Ny advarsel rettes i koden, eller føres i `TILLATT` i `valider.sh` med en grunn som tåler at revieweren leser den. Feiler valideringen, blir pakkene liggende til undersøkelse, men `package.sh` feiler, og da stopper også `release.sh`. `--uten-validering` er for bygg uten nett, ikke for innsending.

## AMO

Lag API-nøkler på [addons.mozilla.org/developers/addon/api/key/](https://addons.mozilla.org/developers/addon/api/key/) og legg dem i `~/.config/bildeleringen/amo.env` (chmod 600) som `AMO_JWT_ISSUER=...` og `AMO_JWT_SECRET=...`.

```bash
./stats/scripts/amo-upload.sh          # tørrkjøring
./stats/scripts/amo-upload.sh --unlisted --yes    # bare signering, henter den signerte xpi-en
./stats/scripts/amo-upload.sh --listed --yes    # sender inn som listed, søkbar etter review
./stats/scripts/amo-upload.sh --hent           # henter den signerte xpi-en når versjonen er godkjent
```

Xpi-en havner i `stats/dist/min-bildeling-v<versjon>-signert.xpi` og blir liggende når `package.sh` kjører på nytt. Blir en unlisted versjon ikke signert innen ti minutter, eller er versjonen listed, hent den med `--hent` når den er klar. `--hent` gjør bare oppslag og avslutter med kode 3 så lenge versjonen venter på review. Notatet til revieweren under «Notes to reviewer» i [amo-listing.md](amo-listing.md) sendes med versjonen, så det skal ikke limes inn for hånd.

Unlisted blir aldri søkbar av seg selv. Det er bare signering, og ingen review venter. Søkbar blir tillegget først når en versjon sendes inn med `--listed`. Versjonsnummeret må være nytt, for AMO godtar ikke samme nummer i begge kanalene. Med `--listed` oppdaterer scriptet også listingen over API-et: navn, sammendrag og beskrivelse fra [amo-listing.md](amo-listing.md), personvernerklæringen fra [personvern.md](personvern.md), ikonet `stats/icons/listing/icon-256.png` og seks skjermbilder fra `skjermbilder/butikk/`. Scriptet sjekker at alle seks finnes før det sender noe, også i tørrkjøringen, og laster bare opp plassene som mangler på AMO, så en kjøring som stoppet halvveis, fullføres neste gang. Kategori, hjemmeside, support-e-post og lisens står i `amo-upload.sh`. AMO gir bare noen få skrivekall i timen før det struper (HTTP 429). Scriptet venter og prøver igjen, med fem forsøk i alt, men vil AMO ha mer enn fem minutter pause, stopper det og sier hvor lenge det må vente. Det leser listingen først og sender bare det som er endret. Ikonet lastes bare opp når tillegget har AMO sitt standardikon. Listed får strengere review, ofte for hånd, og scriptet venter ikke på den. Fra 1.0.3 sendes alle versjoner som listed. Unlisted oppdateres ved å installere ny xpi.

## Chrome Web Store

Utviklerkontoen registreres for hånd. Stegene, butikkteksten og svarene om tillatelser og databruk står i [chrome-listing.md](chrome-listing.md).

## Skjermbilder og promobilde

Butikkene vil ha 1280x800. `./stats/scripts/skjermbilder.sh --butikk` lager dem i `skjermbilder/butikk/` fra bildene som alt ligger i `skjermbilder/`. Uten flagget tas alle bildene på nytt, se [DEVELOPMENT.md](DEVELOPMENT.md). Promobildet til Chrome, `stats/icons/listing/promo-440x280.png`, rendres fra `promo.svg` med `./stats/scripts/render-promo.sh`.

## Sjekk i egen nettleser

Ny gecko-id gir nytt lager, så data under den gamle id-en (`bildeleringen-stats@extension`) blir ikke med av seg selv:

1. Sett `gecko.id` midlertidig tilbake til den gamle, last den gamle utgaven på nytt i `about:debugging`, og trykk «Eksporter alt» med «Ta med turene» under Sikkerhetskopi.
2. Sett id-en tilbake, fjern den gamle utgaven og installer den signerte xpi-en fra `about:addons` («Installer tillegg fra fil»).
3. Åpne dashbordet og velg «Importer» når det spør etter sikkerhetskopi. Med turene og `lastSync` på plass henter synken bare nye turer.

Sjekk så at:

- popupen og dashbordet åpner, og synken går ferdig mens du er innlogget på app.dele.no
- en app.dele.no-fane som var åpen før installasjonen, blir lest, og en utlastet fane gir «Fanen må lastes på nytt»
- med tilgangen trukket tilbake sier popupen «Tilgang mangler», og «Gi tilgang» gir den tilbake
- tallene stemmer med den gamle utgaven
- utvidelsen virker etter omstart av nettleseren

## Release på GitHub

```bash
./stats/scripts/release.sh notater.md          # tørrkjøring
./stats/scripts/release.sh --yes notater.md    # tagg, push og publiser
```

Krever ren arbeidskopi på `main` og en versjon uten tagg. Scriptet pakker, tagger `v<versjon>`, pusher til alle remotene og legger den signerte xpi-en og begge zip-ene ved releasen. Release krever at xpi-en finnes. `--title` setter tittelen.

Med listed går en release i denne rekkefølgen:

1. Øk versjonen og commit.
2. `./stats/scripts/amo-upload.sh --listed --yes` sender versjonen til review.
3. Når AMO har godkjent den, laster `./stats/scripts/amo-upload.sh --hent` ned den signerte xpi-en. Før det svarer den med kode 3 og at versjonen venter.
4. `./stats/scripts/release.sh --yes notater.md`.

Bruk ikke `--unlisted --yes` for å få xpi-en raskere. Da havner versjonsnummeret i unlisted-kanalen, og AMO godtar det ikke som listed etterpå. Derfor nekter scriptet `--yes` uten at kanalen er valgt.
