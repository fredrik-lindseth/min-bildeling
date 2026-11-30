#!/bin/bash
# Sender Min bildeling til addons.mozilla.org, med --listed (søkbar på AMO
# etter review) eller --unlisted (bare signering). Bruker AMO-API-et v5 med
# curl, openssl, jq og node (bare innebygd crypto), uten web-ext og npm.
#
# Bruk: ./stats/scripts/amo-upload.sh [--listed|--unlisted] [--yes]
#        ./stats/scripts/amo-upload.sh --hent
#
# --yes krever at kanalen er valgt. Et versjonsnummer kan bare brukes i én
# kanal, så en innsending uten valg ville brukt det opp i unlisted ved et uhell.
#
# Nøklene hentes fra addons.mozilla.org/developers/addon/api/key/ og
# leses fra miljøet, aldri fra en fil i repoet:
#   AMO_JWT_ISSUER   «JWT-utsteder» (user:12345:67)
#   AMO_JWT_SECRET   «JWT-hemmelighet»
#   AMO_API          valgfri, standard https://addons.mozilla.org
#   AMO_ENV          valgfri, standard ~/.config/bildeleringen/amo.env
# Står ikke nøklene i miljøet, leses AMO_ENV, med én NAVN=verdi per linje
# uten export. Filen skal bare være lesbar for eieren (chmod 600).
#
# Uten --yes er det en tørrkjøring: pakken bygges og sjekkes, og finnes
# nøklene, sjekkes de mot /api/v5/accounts/profile/. Ingenting lastes opp.
#
# Med --yes: last opp zip-en, vent til AMO har validert den, opprett
# tillegget første gang og ellers en ny versjon, vent på signeringen og last
# ned den signerte xpi-en til stats/dist/.
#
# Med --listed oppdateres også listingen før versjonen opprettes: navn,
# sammendrag og beskrivelse fra docs/amo-listing.md, personvernerklæringen
# fra docs/personvern.md, ikonet og skjermbildene fra skjermbilder/butikk/
# (bare plassene som mangler på AMO). Kategori, lenker og lisens står i
# dette scriptet. Notatet til revieweren i docs/amo-listing.md sendes med
# hver versjon, i begge kanalene. Listed versjoner går til review, så
# scriptet venter ikke på signeringen.
#
# --hent laster ned den signerte xpi-en for versjonen i manifest.json når
# AMO har godkjent den. Det er steget etter --listed --yes, og det gjør
# ingen skrivekall.

set -euo pipefail

bruk() { echo "Bruk: $0 [--listed|--unlisted] [--yes]  eller  $0 --hent" >&2; exit 2; }
YES=0
HENT=0
KANAL=""
for arg in "$@"; do
  case "$arg" in
    --yes) YES=1 ;;
    --listed) [ -z "$KANAL" ] || bruk; KANAL=listed ;;
    --unlisted) [ -z "$KANAL" ] || bruk; KANAL=unlisted ;;
    --hent) HENT=1 ;;
    *) bruk ;;
  esac
done
[ "$HENT" -eq 0 ] || [ "$#" -eq 1 ] || bruk
if [ "$HENT" -eq 0 ] && [ -z "$KANAL" ]; then
  if [ "$YES" -eq 1 ]; then
    echo "Stopper: velg kanal med --listed (vanlig fra 1.0.3) eller --unlisted. Versjonsnummeret kan bare brukes i én av dem." >&2
    exit 2
  fi
  KANAL=listed
fi

for verktoy in curl openssl jq node; do
  command -v "$verktoy" >/dev/null || { echo "Stopper: $verktoy mangler" >&2; exit 1; }
done

STATS="$(cd "$(dirname "$0")/.." && pwd)"

# Nøkkelfilen leses bare når miljøet mangler nøklene. Innholdet skrives
# aldri ut: set -a eksporterer det rett inn i miljøet.
NOKKELFIL="${AMO_ENV:-$HOME/.config/bildeleringen/amo.env}"
if { [ -z "${AMO_JWT_ISSUER:-}" ] || [ -z "${AMO_JWT_SECRET:-}" ]; } && [ -f "$NOKKELFIL" ]; then
  if [ -n "$(find "$NOKKELFIL" -perm +077 2>/dev/null || find "$NOKKELFIL" -perm /077 2>/dev/null)" ]; then
    echo "Advarsel: $NOKKELFIL kan leses av andre enn eieren, kjør chmod 600 på den" >&2
  fi
  set -a
  # shellcheck disable=SC1090
  . "$NOKKELFIL"
  set +a
  echo "Nøkler: lest fra $NOKKELFIL"
fi

API="${AMO_API:-https://addons.mozilla.org}/api/v5"
GUID="$(jq -r '.browser_specific_settings.gecko.id' "$STATS/manifest.json")"
VERSION="$(jq -r '.version' "$STATS/manifest.json")"
ZIP="$STATS/dist/min-bildeling-firefox-v${VERSION}.zip"
XPI="$STATS/dist/min-bildeling-v${VERSION}-signert.xpi"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# Ny JWT per kall: AMO godtar høyst fem minutter mellom iat og exp, og
# polling kan ta lenger enn det. Signaturen lages i node, som leser
# hemmeligheten fra miljøet, så den aldri står i argv og dermed i ps.
jwt() {
  local iat header payload signatur
  iat="$(date +%s)"
  header="$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)"
  payload="$(jq -cnj --arg iss "$AMO_JWT_ISSUER" --arg jti "$(openssl rand -hex 16)" \
    --argjson iat "$iat" '{iss: $iss, jti: $jti, iat: $iat, exp: ($iat + 240)}' | b64url)"
  signatur="$(printf '%s.%s' "$header" "$payload" | node -e '
    const { createHmac } = require("node:crypto");
    let data = "";
    process.stdin.on("data", (chunk) => { data += chunk; });
    process.stdin.on("end", () => {
      process.stdout.write(createHmac("sha256", process.env.AMO_JWT_SECRET).update(data).digest("base64url"));
    });
  ')"
  printf '%s.%s.%s' "$header" "$payload" "$signatur"
}

# Lengre ventetid enn dette sitter ingen og ser på. Da stopper scriptet og
# sier hvor lenge AMO vil ha pause.
MAKS_VENT=300
FORSOK=5

# amo <metode> <sti> [curl-argumenter...]: skriver svaret til stdout og
# HTTP-koden til $TMP/kode. Tokenet går via en fil, ikke argv. Kalles ofte
# i $(...), der exit bare avslutter subshellet, så den stopper aldri selv:
# kalleren sjekker kode, og strupet() gir 429 sin egen melding.
amo() {
  local metode="$1" sti="$2" forsok vent; shift 2
  # AMO struper mange kall på rad (429) og sier hvor lenge det skal ventes.
  # Et strupet kall er ikke utført, så det er trygt å sende det på nytt.
  for forsok in $(seq 1 "$FORSOK"); do
    # Uten rm ville et kall som ikke skriver noe svar, vist forrige svar.
    rm -f "$TMP/svar"
    printf 'Authorization: JWT %s\n' "$(jwt)" > "$TMP/auth"
    # Et svar som brytes etter statuslinjen, har kode 200 og en halv kropp.
    # curl avslutter da med feil, og kallet teller som nettfeil (000).
    curl -sS -X "$metode" -H @"$TMP/auth" -o "$TMP/svar" -w '%{http_code}' "$@" "$API$sti" > "$TMP/kode" ||
      printf '000' > "$TMP/kode"
    [ "$(kode)" = 429 ] || break
    # Svaret kan mangle tall eller være noe annet enn JSON, og da skal
    # pipefail ikke stoppe scriptet uten melding.
    vent="$(jq -r '.detail // ""' "$TMP/svar" 2>/dev/null | grep -oE '[0-9]+' | head -1 || true)"
    vent="${vent:-60}"
    printf '%s' "$vent" > "$TMP/vent"
    [ "$forsok" -lt "$FORSOK" ] || break
    [ "$vent" -le "$MAKS_VENT" ] || break
    echo "  strupet av AMO, venter $vent s (forsøk $forsok av $FORSOK)" >&2
    sleep "$((vent + 2))"
  done
  cat "$TMP/svar" 2>/dev/null || true
}
kode() { cat "$TMP/kode"; }

# strupet [råd]: stopper med ventetiden hvis siste kall endte i 429, så
# struping ikke meldes som avviste nøkler eller et tillegg som mangler.
# Rådet erstatter «kjør på nytt» der en ny kjøring ville gjort skade.
strupet() {
  [ "$(kode)" = 429 ] || return 0
  echo "Stopper: AMO struper fortsatt og vil ha $(cat "$TMP/vent") s pause. ${1:-Kjør scriptet på nytt etterpå.}" >&2
  exit 1
}

REPO="$(cd "$STATS/.." && pwd)"
LISTING="$REPO/docs/amo-listing.md"
SKJERMBILDER=(seksjon-kostnader seksjon-bilregnestykket seksjon-klima seksjon-bookingmonster popup-lys oppsummering-spart)

# seksjon <fil> <overskrift>: teksten under «## overskrift» fram til neste
# ##-overskrift, uten tomme linjer først og sist.
seksjon() {
  awk -v h="## $2" '$0 == h {f=1; next} /^## /{f=0} f' "$1" \
    | awk 'NF {f=1} f' | awk '{l[NR]=$0} END {n=NR; while (n>0 && l[n]=="") n--; for (i=1;i<=n;i++) print l[i]}'
}

# AMO viser ikke markdown, så [tekst](mål) blir «tekst (url)», og lenker til
# andre dokumenter i docs/ peker til GitHub.
uten_markdown() {
  sed -E 's#\[([^]]+)\]\(([a-z-]+\.md)\)#\1 (https://github.com/fredrik-lindseth/min-bildeling/blob/main/docs/\2)#g; s#\[([^]]+)\]\(([^)]+)\)#\1 (\2)#g'
}

listing() {
  local navn sammendrag beskrivelse personvern
  navn="$(seksjon "$LISTING" Navn)"
  sammendrag="$(seksjon "$LISTING" Sammendrag)"
  beskrivelse="$(seksjon "$LISTING" Beskrivelse | uten_markdown)"
  personvern="$(awk 'NR>1' "$REPO/docs/personvern.md" | awk 'NF {f=1} f' | uten_markdown)"
  for felt in "$navn" "$sammendrag" "$beskrivelse" "$personvern"; do
    [ -n "$felt" ] || { echo "Stopper: tom seksjon i $LISTING eller personvern.md" >&2; exit 1; }
  done

  echo "Oppdaterer listingen..."
  # AMO gir bare noen få skrivekall i timen før det struper, så det som
  # alt stemmer, sendes ikke på nytt.
  local naa onsket
  # Uten lang= gir AMO oversatte felt som null, og uten
  # wrap_outgoing_links=false går lenkene via AMO sin videresending.
  local les="?lang=nb-NO&wrap_outgoing_links=false"
  naa="$(amo GET "/addons/addon/${GUID}/${les}")"
  [ "$(kode)" = 200 ] || { strupet; echo "Stopper: fant ikke tillegget (HTTP $(kode))" >&2; exit 1; }
  # Kategori og lenker står her, ikke i amo-listing.md, som bare viser dem.
  onsket="$(jq -cn --arg navn "$navn" --arg sammendrag "$sammendrag" --arg beskrivelse "$beskrivelse" '{
    default_locale: "nb-NO",
    name: {"nb-NO": $navn},
    summary: {"nb-NO": $sammendrag},
    description: {"nb-NO": $beskrivelse},
    categories: ["other"],
    homepage: {"nb-NO": "https://github.com/fredrik-lindseth/min-bildeling"},
    support_email: {"nb-NO": "hei@fredriklindseth.no"}
  }')"
  # AMO lagrer teksten som HTML: lister blir <ul>, adresser blir lenker og
  # linjeskift flyttes. Det som sammenlignes, er derfor bare ordene.
  if printf '%s' "$naa" | jq -e --argjson o "$onsket" '
      def ord: (. // "") | gsub("<[^>]+>"; "") | gsub("(^|\n)- "; "") | gsub("\\s"; "");
      .default_locale == $o.default_locale
      and .name["nb-NO"] == $o.name["nb-NO"]
      and .summary["nb-NO"] == $o.summary["nb-NO"]
      and (.description["nb-NO"] | ord) == ($o.description["nb-NO"] | ord)
      and .categories == $o.categories
      and .homepage.url["nb-NO"] == $o.homepage["nb-NO"]
      and .support_email["nb-NO"] == $o.support_email["nb-NO"]' >/dev/null; then
    echo "  tekst og kategori stemmer alt"
  else
    svar="$(amo PATCH "/addons/addon/${GUID}/" -H 'Content-Type: application/json' -d "$onsket")"
    [ "$(kode)" = 200 ] || { strupet; echo "Stopper: listingen ble ikke oppdatert (HTTP $(kode)): $svar" >&2; exit 1; }
    echo "  tekst og kategori"
  fi

  local erklaering
  erklaering="$(amo GET "/addons/addon/${GUID}/eula_policy/${les}")"
  # Et strupet oppslag sier ingenting om teksten, og skal ikke føre til en
  # PATCH som også blir strupet.
  strupet
  # AMO gjør adresser og domener om til lenker, så taggene tas bort før
  # teksten sammenlignes.
  if [ "$(kode)" = 200 ] && [ "$(printf '%s' "$erklaering" | jq -r '.privacy_policy["nb-NO"] // "" | gsub("<[^>]+>"; "")')" = "$personvern" ]; then
    echo "  personvernerklæringen stemmer alt"
  else
    svar="$(amo PATCH "/addons/addon/${GUID}/eula_policy/" -H 'Content-Type: application/json' \
      -d "$(jq -cn --arg p "$personvern" '{privacy_policy: {"nb-NO": $p}}')")"
    [ "$(kode)" = 200 ] || { strupet; echo "Stopper: personvernerklæringen ble ikke lagret (HTTP $(kode)): $svar" >&2; exit 1; }
    echo "  personvernerklæring"
  fi

  # Ikonet kan ikke sammenlignes med filen, så det lastes bare opp når
  # tillegget fortsatt har AMO sitt standardikon.
  if printf '%s' "$naa" | jq -e '.icon_url | test("/default-")' >/dev/null; then
    svar="$(amo PATCH "/addons/addon/${GUID}/" -F "icon=@$STATS/icons/listing/icon-256.png")"
    [ "$(kode)" = 200 ] || { strupet; echo "Stopper: ikonet ble ikke lastet opp (HTTP $(kode)): $svar" >&2; exit 1; }
    echo "  ikon"
  else
    echo "  ikonet finnes alt"
  fi

  # En kjøring som ble stoppet halvveis, har lastet opp bare noen av
  # skjermbildene. Plassene som finnes, røres ikke, og resten lastes opp.
  local antall finnes i=0 bilde sendt=0
  antall="$(printf '%s' "$naa" | jq '.previews | length')"
  finnes=" $(printf '%s' "$naa" | jq -r '[.previews[].position] | map(tostring) | join(" ")') "
  if [ "$antall" -ge "${#SKJERMBILDER[@]}" ]; then
    echo "  alle skjermbildene finnes alt ($antall)"
    return
  fi
  for bilde in "${SKJERMBILDER[@]}"; do
    case "$finnes" in
      *" $i "*) ;;
      *)
        svar="$(amo POST "/addons/addon/${GUID}/previews/" -F "image=@$REPO/skjermbilder/butikk/${bilde}.png" -F "position=$i")"
        [ "$(kode)" = 201 ] || { strupet; echo "Stopper: skjermbildet $bilde ble ikke lastet opp (HTTP $(kode)), $((antall + sendt)) av ${#SKJERMBILDER[@]} ligger på AMO: $svar" >&2; exit 1; }
        sendt=$((sendt + 1))
        ;;
    esac
    i=$((i + 1))
  done
  echo "  $sendt skjermbilder (hadde $antall fra før)"
}

# hent_xpi: ett oppslag på versjonen. Er filen signert, lastes den ned og
# funksjonen returnerer 0. Venter den fortsatt, returnerer den 1. Svarer
# oppslaget noe annet enn 200, returnerer den 2 med koden i $TMP/kode, for
# mens scriptet venter på signeringen, er en 5xx eller nettfeil verdt et
# nytt forsøk. Avvist versjon eller feilet nedlasting stopper scriptet. AMO
# vil ha versjonsnummeret med v foran.
hent_xpi() {
  local v status url
  v="$(amo GET "/addons/addon/${GUID}/versions/v${VERSION}/")"
  [ "$(kode)" = 200 ] || return 2
  status="$(printf '%s' "$v" | jq -r '.file.status // ""')"
  case "$status" in
    public) ;;
    unreviewed|awaiting_review|"") return 1 ;;
    *) echo "Stopper: versjon $VERSION har status «${status}» på AMO, se https://addons.mozilla.org/developers/addon/${GUID}/versions" >&2; exit 1 ;;
  esac
  url="$(printf '%s' "$v" | jq -r '.file.url')"
  printf 'Authorization: JWT %s\n' "$(jwt)" > "$TMP/auth"
  # Via $TMP, så en avbrutt nedlasting ikke etterlater en halv xpi som
  # release.sh ville lagt ved. dist/ lages av package.sh, som --hent ikke
  # kjører. Funksjonen kalles med ||, der set -e er slått av, så feilene
  # sjekkes for hånd.
  curl -sSfL -H @"$TMP/auth" -o "$TMP/signert.xpi" "$url" ||
    { echo "Stopper: nedlastingen av den signerte xpi-en feilet" >&2; exit 1; }
  mkdir -p "$(dirname "$XPI")" && mv "$TMP/signert.xpi" "$XPI" || exit 1
  echo "Signert: $XPI"
}

if [ "$HENT" -eq 1 ]; then
  [ -n "${AMO_JWT_ISSUER:-}" ] && [ -n "${AMO_JWT_SECRET:-}" ] || {
    echo "Stopper: AMO_JWT_ISSUER og AMO_JWT_SECRET må være satt" >&2; exit 1; }
  echo "Henter signert xpi for Min bildeling v${VERSION} (${GUID})"
  rc=0
  hent_xpi || rc=$?
  case "$rc" in
    0) exit 0 ;;
    1)
      echo "Versjon $VERSION er ikke godkjent ennå (venter på review). Kjør --hent igjen senere." >&2
      echo "Status: https://addons.mozilla.org/developers/addon/${GUID}/versions" >&2
      exit 3
      ;;
    *)
      strupet
      echo "Stopper: oppslaget på versjon $VERSION på AMO svarte HTTP $(kode)" >&2
      exit 1
      ;;
  esac
fi

echo "AMO-innsending av Min bildeling v${VERSION} (${GUID}), $KANAL"
echo ""

"$STATS/scripts/package.sh" >/dev/null
[ -f "$ZIP" ] || { echo "Stopper: fant ikke $ZIP etter pakking" >&2; exit 1; }
echo "Pakke: $ZIP ($(du -h "$ZIP" | cut -f1))"

# Skjermbildene sjekkes før første skrivekall, også i tørrkjøringen, så et
# manglende bilde ikke stopper innsendingen halvveis.
if [ "$KANAL" = listed ]; then
  mangler=0
  for bilde in "${SKJERMBILDER[@]}"; do
    [ -f "$REPO/skjermbilder/butikk/${bilde}.png" ] || {
      echo "Mangler skjermbilde: skjermbilder/butikk/${bilde}.png" >&2; mangler=$((mangler + 1)); }
  done
  [ "$mangler" -eq 0 ] || { echo "Stopper: $mangler av ${#SKJERMBILDER[@]} skjermbilder mangler (lag dem med ./stats/scripts/skjermbilder.sh --butikk)" >&2; exit 1; }
  echo "Skjermbilder: alle ${#SKJERMBILDER[@]} finnes"
fi

if [ -z "${AMO_JWT_ISSUER:-}" ] || [ -z "${AMO_JWT_SECRET:-}" ]; then
  if [ "$YES" -eq 1 ]; then
    echo "Stopper: AMO_JWT_ISSUER og AMO_JWT_SECRET må være satt" >&2; exit 1
  fi
  echo "Nøkler: AMO_JWT_ISSUER og AMO_JWT_SECRET er ikke satt (verken i miljøet eller i $NOKKELFIL), hopper over kontosjekken"
else
  profil="$(amo GET /accounts/profile/)"
  [ "$(kode)" = 200 ] || { strupet; echo "Stopper: nøklene ble avvist (HTTP $(kode))" >&2; exit 1; }
  echo "Nøkler: gyldige for $(printf '%s' "$profil" | jq -r '.name // .username')"
  amo GET "/addons/addon/${GUID}/" >/dev/null || true
  case "$(kode)" in
    429) strupet ;;
    200) echo "Tillegget finnes på AMO, ny versjon legges til" ;;
    401|403|404) echo "Tillegget finnes ikke på AMO ennå (eller tilhører en annen konto), det opprettes" ;;
    *) echo "Stopper: uventet svar på oppslag av tillegget (HTTP $(kode))" >&2; exit 1 ;;
  esac
fi

if [ "$YES" -eq 0 ]; then
  echo ""
  echo "Tørrkjøring. Med --yes ville dette skjedd:"
  echo "  POST $API/addons/upload/  (upload=zip, channel=$KANAL)"
  echo "  GET  $API/addons/upload/<uuid>/  til processed er true og valid er true"
  if [ "$KANAL" = listed ]; then
    echo "  PATCH listingen fra docs/amo-listing.md, personvern.md, ikon og skjermbildene som mangler av ${#SKJERMBILDER[@]}"
    echo "  PUT  $API/addons/addon/${GUID}/  (ny versjon, lisens MIT, notat til revieweren)"
    echo "  Etter review: $0 --hent laster ned $XPI"
  else
    echo "  PUT  $API/addons/addon/${GUID}/  (nytt tillegg eller ny versjon, lisens MIT)"
    echo "  GET  $API/addons/addon/${GUID}/versions/v${VERSION}/  til filen er signert, og last den ned til $XPI"
  fi
  exit 0
fi

echo ""
echo "Laster opp..."
opplasting="$(amo POST /addons/upload/ -F "upload=@${ZIP}" -F "channel=$KANAL")"
[ "$(kode)" = 201 ] || { strupet; echo "Stopper: opplastingen feilet (HTTP $(kode)): $opplasting" >&2; exit 1; }
UUID="$(printf '%s' "$opplasting" | jq -r '.uuid')"
echo "  uuid $UUID"

echo "Venter på validering..."
for _ in $(seq 1 60); do
  status="$(amo GET "/addons/upload/${UUID}/")"
  [ "$(kode)" = 200 ] || { strupet; echo "Stopper: HTTP $(kode) ved polling" >&2; exit 1; }
  [ "$(printf '%s' "$status" | jq -r '.processed')" = true ] && break
  sleep 5
done
if [ "$(printf '%s' "$status" | jq -r '.processed')" != true ]; then
  echo "Stopper: AMO ble ikke ferdig med valideringen på fem minutter (uuid $UUID)" >&2; exit 1
fi
if [ "$(printf '%s' "$status" | jq -r '.valid')" != true ]; then
  echo "Stopper: AMO avviste pakken:" >&2
  printf '%s' "$status" | jq '.validation.messages[]? | {type, message, file}' >&2
  exit 1
fi
echo "  gyldig ($(printf '%s' "$status" | jq -r '.validation.warnings // 0') advarsler)"

# Listed krever navn, sammendrag og kategori før versjonen kan opprettes.
[ "$KANAL" = listed ] && listing

# PUT på gecko-id-en oppretter tillegget første gang og legger ellers til
# en ny versjon, så samme kall dekker begge.
echo "Oppretter versjonen..."
svar="$(amo PUT "/addons/addon/${GUID}/" -H 'Content-Type: application/json' \
  -d "$(jq -cn --arg u "$UUID" --arg notat "$(seksjon "$LISTING" 'Notes to reviewer')" \
    '{version: {upload: $u, license: "MIT", approval_notes: $notat}}')")"
case "$(kode)" in
  200|201|202) ;;
  *) strupet; echo "Stopper: versjonen ble ikke opprettet (HTTP $(kode)): $svar" >&2; exit 1 ;;
esac
echo "  versjon $VERSION opprettet som $KANAL"

if [ "$KANAL" = listed ]; then
  echo ""
  echo "Sendt til review. Status: https://addons.mozilla.org/developers/addon/${GUID}/versions"
  echo "Når versjonen er godkjent: $0 --hent"
  exit 0
fi

echo "Venter på signering (opptil ti minutter)..."
for _ in $(seq 1 60); do
  rc=0
  hent_xpi || rc=$?
  [ "$rc" -eq 0 ] && exit 0
  if [ "$rc" -eq 2 ]; then
    # Versjonen er alt opprettet, og --yes på nytt ville sendt samme
    # versjonsnummer en gang til. Struping peker derfor til --hent, og
    # andre feil, som 5xx og nettfeil, prøves igjen.
    strupet "Versjonen er sendt inn, så hent xpi-en med $0 --hent når den er signert."
    echo "  oppslaget på versjonen svarte HTTP $(kode), prøver igjen" >&2
  fi
  sleep 10
done
echo ""
echo "Ikke signert ennå. Kjør $0 --hent når den er klar."
