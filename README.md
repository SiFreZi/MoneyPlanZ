# MoneyPlanZ

Persönliche Finanz-App als PWA: Konten, Buchungen, wiederkehrende Zahlungen, Tags,
Umbuchungen, Budgets, Sparziele, Kredite, Kontostand-Prognose und Bankimport.
Läuft im Browser auf Handy und PC, ohne Framework und ohne Build-Schritt.

Die Daten liegen lokal im Browser (IndexedDB). Der Sync ist Ende-zu-Ende
verschlüsselt, der Server sieht nur Chiffretext.

> Hinweis: Einige interne Bezeichner (IndexedDB, Daten- und Tresor-Format,
> Blob-Store, Salt) verwenden weiterhin `finanzplan`, damit bestehende Daten,
> Sicherungen und Tresore nach der Umbenennung weiter funktionieren.

## Funktionen

| Bereich | Was es kann |
|---|---|
| Konten | Giro, Spar, Bargeld, Kreditkarte, Depot; Kontostand heute eingeben, archivieren, aus Summe ausnehmen |
| Buchungen | Ausgabe / Einnahme / Umbuchung, Tags, Notiz; Tag-Vorschläge beim Tippen mit hervorgehobenen Treffern (zusammenhängende vor verstreuten Buchstaben, danach frühere Position), Sortierung nach letzter Verwendung; Antippen vervollständigt den aktuellen Tag, `←`/`→` blättern durch die vorhandenen Tags, `↑`/`↓` navigieren zeilenweise durch die Tag-Chips, ein weiteres Hoch über der obersten Zeile führt zurück in die Eingabezeile, `Tab` vervollständigt/wechselt zwischen Treffern und `Enter` übernimmt den Tag; Duplizieren öffnet eine Kopie zum Ändern; Schnellerfassung über ＋ (Taste `N` am PC); optional direkt als Serie („wiederholen“); Buchungen aus einer Serie tragen 🔁; Kontostand heute, Tagesendstand je Tag und Stand nach jeder Buchung (für das gefilterte Konto bzw. alle Konten) |
| Suche | Eine Suche über alles – Buchungen, Serien, Budgets, Sparziele, Kredite, Konten, Import-Regeln; Filter für Tags, Konto, Art, Zeitraum und Betrag (Taste `/` am PC) |
| Planung | Wiederkehrend alle *n* Tage/Wochen/Monate/Jahre, Enddatum, einzelne Termine auslassen, pausieren; Monatskalender |
| Prognose | Kontostand je Konto und gesamt für 3 M bis 10 J; gebucht durchgezogen, geplant gestrichelt; Tiefpunkt-Warnung; Monatstabelle |
| Auswertung | Zeitraum (auch künftig mit geplanten Buchungen), Konten, Ausgaben/Einnahmen; **Tags mit und/oder/nicht und Klammern kombinieren**; Vergleich mit der Vorperiode; Torte nach Tag/Empfänger/Konto/Wochentag/Monat statt separater Empfänger- und Wochentagsdiagramme; gestapelter Verlauf; **Sankey-Geldfluss** Einnahmen → Kategorien → Empfänger (+ gespart / aus Rücklagen); Einnahmen-vs.-Ausgaben-Balken mit Saldo; Kalender-Heatmap; Antippen filtert die Buchungsliste; Auswertungen speichern (werden synchronisiert); CSV-Export |
| Gehaltsmonat | Zeitraum vom Gehaltseingang bis zum nächsten Gehaltseingang (benannt nach dem Monat mit den meisten Tagen, z. B. Gehalt am 25. Juli → **August**); gebucht vs. noch offen, Kategorien, Budgets, Sankey (alles / nur gebucht / nur geplant) mit Aufteilung von „Gespart“ auf Spar-/Depotkonten und „unverplant“, Kontenfilter; Fortschritt „Tag X von Y“ und Rest pro Tag; erkennt Gehalt über einen wählbaren Tag (Standard `#gehalt`) und geplante Gehaltseingänge |
| Budgets | z. B. *Taschengeld 200 € / Monat* für `#taschengeld`; Rest, frei verfügbar, pro Tag; Übertrag; Monatsbeginn frei wählbar; optional in der Prognose eingeplant |
| Sparziele | Zielbetrag + optional Datum auf einem Konto; „erreicht am“ aus der Prognose, nötige Monatsrate |
| Kredite | Annuität aus Restschuld, Zins, Rate (oder Laufzeit → Rate); Enddatum, Zinsen gesamt/offen, Tilgungsplan, Sondertilgungen; Raten erscheinen in der Prognose |
| Import | CSV (Spalten automatisch erkannt, Zuordnung je Bank gemerkt, UTF-8 oder Windows-1252), CAMT.052/053/054, MT940; auf Android Kontoauszüge direkt aus der Banking-App an MoneyPlanZ teilen (Share Target) |
| Import-Abgleich | Duplikate werden übersprungen; auf dem Handy erfasste Buchungen werden verknüpft statt doppelt angelegt; geplante Buchungen (±6 Tage, ±10 %) werden als erledigt markiert; Gegenseite einer Umbuchung wird erkannt; Regeln setzen Tags |
| Sync | Server-Sync über Netlify Function + Netlify Blobs **oder** über Apache + PHP beim eigenen Hoster **oder** verschlüsselte Sync-Datei (Teilen/Einlesen) |

Tag-Auswahllisten sortieren nach der letzten Verwendung in Buchungen (neueste zuerst);
nie verwendete Tags folgen alphabetisch (deutsche Sortierung).
Beim Tippen im Tag-Feld stehen passende Treffer nach Trefferqualität vorne.
Die Reihenfolge bereits gespeicherter Tags bleibt unverändert: Der erste Tag bestimmt
in Auswertungen die Kategorie.

## Hosting

### Variante A: nur Netlify Drop (ohne Server-Sync)

1. <https://app.netlify.com/drop> öffnen.
2. Den Ordner **`site`** hineinziehen. Nur diesen Ordner, nicht den ganzen Projektordner.
3. Die angezeigte `https://….netlify.app`-Adresse auf dem Handy öffnen, dann
   „Zum Startbildschirm hinzufügen“ bzw. „App installieren“.

Ohne Function zeigt die App „Server-Sync: nicht verfügbar“. Zwischen den Geräten
synchronisierst du dann per **Sync-Datei**: Einstellungen → „Sync-Datei erstellen /
teilen“, auf dem anderen Gerät „Sync-Datei einlesen“. Beim Einlesen werden die Daten
zusammengeführt, es wird nichts überschrieben.

### Variante B: mit Server-Sync (Netlify CLI, ohne Git)

Einmalig im Projektordner (Node.js nötig):

```powershell
cd C:\Git\MoneyPlanZ
npm install
npx -y netlify-cli login
npx -y netlify-cli deploy --prod --site <name-der-drop-seite>
```

`<name-der-drop-seite>` ist der Projektname aus Variante A, z. B. `fluffy-unicorn-123`.
Ohne `--site` fragt die CLI, ob eine bestehende Seite verknüpft oder eine neue angelegt
werden soll. Danach reicht für jede neue Version `npm run deploy` – das erhöht vorher die
Version (siehe [Version und Build](#version-und-build)).

Hochgeladen werden `site/` als Website und `netlify/functions/sync/` als Function unter
`/api/sync` (siehe `netlify.toml`). Netlify Blobs stellt Netlify automatisch bereit.
Die App erkennt den Endpunkt von selbst und schaltet auf automatischen Sync um. Der
Sync läuft 2,5 s nach jeder Änderung, beim Öffnen und beim Zurückkehren in die App.

Die CLI legt einen Ordner `.netlify/` mit der Seiten-ID an. Er enthält nur lokale
Verknüpfungsdaten, keine Finanzdaten.

### Variante C: Apache-Hoster mit PHP (z. B. Manitu)

Funktioniert bei jedem Webhosting mit Apache, PHP ≥ 8.1, `mod_rewrite` und `.htaccess`
(Manitu-Webhosting: PHP 8.3/8.4/8.5, SSH, SFTP/FTPS, Let's Encrypt). Node.js wird nicht
gebraucht – den Sync-Endpunkt übernimmt `site/api/sync.php`.

1. Den Inhalt von **`site/`** in den Webroot hochladen, **inklusive der versteckten
   `.htaccess`** (FileZilla/WinSCP: versteckte Dateien einblenden) und des Ordners `api/`.
   Per SSH geht das in einem Schritt:

   ```bash
   scp -r site/. <kunde>@<server>:<webroot>/      # z. B. ~/public_html
   ```

2. HTTPS im Kundenmenü aktivieren (Let's Encrypt). Service Worker, Installation auf dem
   Startbildschirm und das Teilen von Kontoauszügen brauchen HTTPS.

3. Prüfen, ob der Endpunkt läuft:

   ```bash
   curl -i https://deine-domain.tld/api/sync
   # erwartet: HTTP/1.1 401 und {"error":"unauthorized"}
   ```

   Kommt `404`, greift die `.htaccess` nicht (kein `mod_rewrite` oder `.htaccess` nicht
   mit hochgeladen). Kommt `500`, steht in der `.htaccess` eine Direktive, die der Hoster
   nicht erlaubt – dann den Eintrag entfernen.

4. Sync wie gewohnt: Einstellungen → **Neuen Tresor anlegen**. Die verschlüsselten Daten
   legt der Server in `moneyplanz-data/` **neben** dem Webroot an (also nicht per HTTP
   erreichbar). Anderer Ort:

   ```
   SetEnv MONEYPLANZ_DATA_DIR /home/kunde/moneyplanz-data
   ```

Datei-Sync funktioniert auch ohne PHP – dann einfach `site/` hochladen und `api/`
weglassen.

Statt manuell hochzuladen kann das auch GitHub Actions übernehmen:
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) spiegelt `site/` bei jedem
Push auf `main` per FTPS (Port 21, lftp) in den Webspace, erhöht vorher die Version und
committet sie zurück. Benötigt werden nur drei Secrets: `FTP_HOST` (Server-Hostname, z. B.
`ngcobalt81.manitu.net`), `FTP_USER` und `FTP_PASSWORD`. Das Zielverzeichnis steht als
`FTP_SITE_ROOT` im Workflow (Standard `/`, also die Wurzel des FTP-Zugangs). Der Job
**überschreibt nur** und löscht nichts: `robots.txt`, `sitemap.xml` oder andere Dateien, die
es nur auf dem Server gibt, bleiben unangetastet. Die Verbindung läuft bewusst über IPv4,
weil GitHub-Runner kein IPv6 haben.

#### Zwischen Hostern umziehen

Tresor-ID + Passphrase ergeben auf jedem Server denselben Schlüssel, die verschlüsselten
Daten liegen aber je Server getrennt:

1. Altes Gerät: Einstellungen → **Sync-Datei erstellen / teilen** (oder JSON-Sicherung).
2. Neue Adresse öffnen: Einstellungen → **Sync-Datei einlesen**, Passphrase eingeben,
   „dieses Gerät mit dem Tresor verbinden“ angekreuzt lassen.
3. Einmal **Jetzt synchronisieren** (oder die App neu öffnen): damit wird derselbe Tresor
   auf dem neuen Server angelegt.

Für die JSON-Sicherung **und** für die verschlüsselte Sync-Datei fragt die App vor dem
Einlesen, ob **zusammengeführt** (Standard: alles, was hier noch fehlt oder neuer ist, kommt
dazu) oder **überschrieben** werden soll, und ob vorher automatisch eine Sicherung des
aktuellen Stands angelegt wird. Einträge, die auf diesem Gerät gelöscht wurden, in der Datei
aber noch vorhanden sind, werden dabei standardmäßig wiederhergestellt (abwählbar) und
bekommen einen frischen Zeitstempel, damit sie auch den nächsten Server-Sync überleben.
Danach steht in der Meldung, wie viele Buchungen dazugekommen sind, und die Buchungsliste
öffnet sich ungefiltert – so ist sofort sichtbar, ob die Datei den erwarteten Stand hatte.

Danach nicht mehr beide Adressen parallel benutzen – sonst laufen zwei getrennte Stände
auseinander. Netlify bleibt unverändert nutzbar: `netlify.toml` veröffentlicht weiterhin
`site/` und `netlify/functions/`, `.htaccess` und `api/sync.php` sind dort nur statische
Dateien und werden auf 404 gelegt. Die Sicherheits-Header stehen doppelt (Netlify in
`site/_headers`, Apache in `site/.htaccess`) – bei Änderungen bitte beide angleichen.

## Tag-Ausdrücke in der Auswertung

| Schreibweise | Bedeutung |
|---|---|
| `lebensmittel oder restaurant` (auch `\|`, `,`) | mindestens einer der Tags |
| `taschengeld und kino` (auch `&`, `+`, oder einfach `taschengeld kino`) | beide Tags |
| `nicht urlaub` (auch `ohne`, `!`) | Tag fehlt |
| `(auto oder kredit) und nicht versicherung` | Klammern bestimmen die Reihenfolge |
| `urlaub*` | alle Tags, die mit „urlaub“ beginnen |
| `nicht *` | Buchungen ohne Tag |

Vorrang: `nicht` vor `und` vor `oder`. Unter dem Eingabefeld steht, wie der Ausdruck
gelesen wurde, oder eine Fehlermeldung. Tippst du auf einen Tag-Chip, wird er mit dem
gewählten Verknüpfer (und / oder / und nicht) angehängt. Steht vorne eine Oder-Gruppe,
wird sie dabei automatisch eingeklammert.

In Torte und Sankey zählt jede Buchung beim **ersten** Tag. Mit „Tag (jeder, mehrfach)“
zählt sie bei jedem ihrer Tags; die Anteile ergeben dann mehr als 100 %. Das
Sankey-Diagramm und die Balken „Einnahmen & Ausgaben“ zeigen ohne Tag-Filter den gesamten
Geldfluss. Mit Tag-Filter zeigt das Sankey nur die Auswahl.

## Gehaltsmonat

Der **Gehaltsmonat** beginnt mit dem Gehaltseingang und endet am Tag vor dem nächsten
Gehaltseingang. Er ist nach dem Monat benannt, in dem die meisten Tage liegen: Gehalt am
25. Juli (nächster Eingang am 25. August) ergibt den Gehaltsmonat **August**
(25.07.–24.08.). Das trifft auch am Monatsanfang: Gehalt am 1. August → August.

- **Gehalt erkennen:** Einnahmen mit dem Tag `#gehalt` (im Kopf der Ansicht änderbar).
  Wiederkehrende Gehaltseingänge zählen auch, damit künftige Gehaltsmonate schon vor dem
  Geldeingang sichtbar sind. Ist der nächste Eingang unbekannt, wird das Ende aus dem
  üblichen Abstand geschätzt und als „Ende geschätzt“ markiert.
- **Immer wählbar:** Liegt der erste erfasste Gehaltseingang noch in der Zukunft (Tag erst
  kürzlich vergeben, Gehalt schon im Voraus gebucht), wird die Liste nach hinten ergänzt –
  der aktuelle Monat ist dann mit „≈“ und „Beginn geschätzt“ markiert und trotzdem
  auswählbar.
- **Mehrere Eingänge pro Monat:** Überweisungen von zwei Gebern, Boni oder Weihnachtsgeld
  starten keinen neuen Zeitraum. Der größte Eingang eines Monats setzt den Startpunkt.
- **Gebucht und geplant:** Die Kacheln zeigen, was bereits gebucht ist und was
  bis zum Ende noch ansteht. Überfällige geplante Buchungen im Gehaltsmonat zählen als
  offen und sind als „überfällig“ markiert. Es gibt eine gemeinsame Buchungsliste mit
  **Alle**, **Gebucht** und **Noch offen**; die Liste läuft chronologisch (älteste
  Buchung zuerst, künftig offene Posten zuletzt). Der Statusfilter der Liste ist unabhängig
  von der Auswahl im Sankey.
  Ein Klick auf eine Kategorie grenzt die Liste weiterhin ein.
- **Wohin das Gesparte ging:** Im Sankey ist „Gespart“ aufgeteilt in die Spar- und
  Depotkonten, auf die im Zeitraum umgebucht wurde (netto, also abzüglich Rückbuchungen),
  und in **„unverplant“** – der Teil, der einfach auf dem Konto bleibt. Die Beträge stehen
  direkt im Diagramm. Umbuchungen zwischen Girokonten oder auf Bargeld
  zählen standardmäßig nicht als Sparen; die Option **„Umbuchungen einrechnen“** bezieht
  auch diese Umbuchungen als „gespart/verplant“ ein. Die Option **„Budgets einrechnen“**
  zieht offene Budgetreserven wie in der Prognose von „unverplant“ ab (bei „Nur gebucht“
  ist sie nicht verfügbar).
- **Konten:** Die Auswahl filtert Einnahmen, Ausgaben, Sankey und Budgetausgaben. Der
  Zeitraum selbst kommt immer aus den Gehaltseingängen (auch auf einem nicht gewählten
  Konto).
- **Budgets** zeigen, wie viel im Gehaltsmonat ausgegeben wurde. Ihr eigener Zeitraum kann
  abweichen; die Option „Budgets einrechnen“ zieht offene Reservebeträge stattdessen im
  Geldfluss von „unverplant“ ab.

## Sync einrichten

1. Gerät 1: Einstellungen → **Neuen Tresor anlegen**. Die Tresor-ID notieren und eine
   Passphrase wählen (mindestens 10 Zeichen, am besten ein Satz).
2. Gerät 2: Einstellungen → **Mit Tresor verbinden** → Tresor-ID und Passphrase eingeben.

> ⚠️ Ohne Tresor-ID **und** Passphrase lassen sich die Daten auf dem Server nicht mehr
> lesen, auch nicht vom Betreiber. Für den Notfall: Einstellungen → „JSON-Sicherung
> exportieren“. Diese Datei ist unverschlüsselt, also sicher aufbewahren.

### Wie die Verschlüsselung funktioniert

- PBKDF2-SHA256 mit 600 000 Runden leitet aus Passphrase und Salt `finanzplan/v1/<Tresor-ID>`
  512 Bit ab.
  - Die ersten 256 Bit sind der **AES-256-GCM-Schlüssel**. Er ist nicht exportierbar und
    verlässt das Gerät nie.
  - Die zweiten 256 Bit sind das **Zugangs-Token**. Der Server speichert den Tresor unter
    `SHA-256(Token)` und prüft nur, ob das Token passt.
- Gespeichert wird `{ vault, iv, ct }`. Die Daten sind vorher mit gzip komprimiert. Die
  Tresor-ID ist als *additional data* an den Chiffretext gebunden. Bei jedem Speichern wird
  ein neuer Zufalls-IV verwendet.
- Konflikte: Der Upload ist bedingt (`onlyIfNew` bzw. `onlyIfMatch` mit ETag). Hat inzwischen
  ein anderes Gerät geschrieben, wird zuerst neu geladen und zusammengeführt. Das
  Zusammenführen geschieht pro Datensatz (neueste Änderung gewinnt). Gelöschte Einträge
  bleiben als Grabstein erhalten, damit sie nicht wieder auftauchen.
- „Auf diesem Gerät merken“ legt den nicht exportierbaren Schlüssel in der IndexedDB ab.
  Ohne diese Option wird die Passphrase nach jedem Neustart abgefragt.

## Lokal testen

```powershell
npm test            # 53 Tests: Rechenlogik, Import, Verschlüsselung, Sync-Endpunkt (Node + PHP), Tag-Ausdrücke, Auswertung, Version
npm run build       # dasselbe wie npm test – reiner Build ohne Nebenwirkungen (für CI)
npm run release     # Build + Version erhöhen (Patch) und als v0.3.9 committen
npm run bump        # nur Version erhöhen und committen; --minor / --major / --no-commit / --dry-run
npm run dev         # http://localhost:8787  mit /api/sync (Daten in dev/.data/)
npm run dev:drop    # http://localhost:8788  ohne /api/sync (wie Netlify Drop)
```

Die beiden PHP-Tests prüfen `site/api/sync.php` mit demselben Protokoll wie die
Netlify-Function. Sie laufen nur, wenn `php` im PATH liegt, und werden sonst übersprungen.

Zum Ausprobieren des Imports gibt es eine Beispieldatei:
`dev/samples/sparkasse-1252.csv` (Sparkasse-Format, Windows-1252).

## Aufbau

```
site/                   ← das ist die Website (wird gedroppt / deployt)
  index.html, css/, icons/, manifest.webmanifest, sw.js
  _headers              Sicherheits-Header für Netlify
  .htaccess             Sicherheits-Header + /api/sync → api/sync.php für Apache
  api/sync.php          Sync-Endpunkt für Apache + PHP (Manitu & Co.)
  js/util.js            Datum (UTC), Geld (Cent), Hash
  js/model.js           Datenmodell, Grabsteine, Zusammenführen
  js/engine.js          Wiederholungen, Prognose, Budgets, Kredite, Ziele
  js/importers.js       CSV / CAMT / MT940, Regeln, Abgleich
  js/crypto.js          PBKDF2 + AES-GCM
  js/sync.js            Abruf / Zusammenführen / bedingter Upload
  js/tagexpr.js         Tag-Ausdrücke (und / oder / nicht / Klammern / *)
  js/analysis.js        Zeiträume, Gehaltsmonate, Gruppierung, Verlauf, Sankey-Modell
  js/viz.js             SVG: Torte, Balken, Heatmap, Sankey, Tooltip
  js/*.js (ctx, forms, views-*, app, chart, demo)  Oberfläche
netlify/functions/sync/ sync.mjs (Netlify-Einstieg) + handler.mjs (Logik, testbar)
dev/                    lokaler Server, Version-Bump (version.mjs), Icon-Generator, Beispiel-CSV
test/                   node:test
```

### Version und Build

`package.json` ist die Quelle der Version. Sie steht zusätzlich in `site/js/ctx.js`
(`APP_VERSION`, Anzeige) und `site/sw.js` (`VERSION` = Cache-Name). `npm run build` prüft
nur die Tests. `npm run release` ruft danach `dev/version.mjs` auf: der Patch-Teil wird
erhöht, alle drei Dateien (plus `package-lock.json`) werden geschrieben und gemeinsam als
`v<version>` committet. `npm run deploy` löst das über `predeploy` automatisch aus, damit
kein Deploy mit alter Cache-Version rausgeht. Der Bump bricht ab, wenn in diesen Dateien
noch uncommittete Änderungen stecken – dann erst committen oder `node dev/version.mjs
--no-commit` benutzen (in CI z. B. `--no-commit`, da dort niemand committen will).

Durch die neue `VERSION` zeigen installierte Apps „Neue Version verfügbar“.

## Grenzen

- Keine direkte Bankanbindung (FinTS/PSD2). Banken erlauben das nicht aus dem Browser.
  Kontoauszüge werden als Datei importiert.
- Eine Währung (EUR).
- Kredite werden als monatliche Annuität gerechnet. Andere Tilgungsmodelle sind nicht
  abgebildet.
- Überfällige geplante Buchungen werden nur 30 Tage rückwirkend angezeigt und eingerechnet.
