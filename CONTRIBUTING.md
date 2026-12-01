# Mitwirken an GolHex 3D

Danke fuer das Interesse. Das Projekt ist **pre-release**; Fragen, Fehlerberichte und kleine,
gut begruendete Aenderungen sind willkommen.

## Bevor Sie anfangen

- **Sicherheitsluecken** nie als oeffentliches Issue melden, sondern nach `SECURITY.md`.
- Groessere Aenderungen zuerst als Issue skizzieren; der Rahmen steht in `docs/CHARTER.md`,
  die Grenzen in `docs/non-goals.md`.
- Das Projekt steht unter der [Apache License 2.0](LICENSE). Wer einen Pull Request einreicht,
  stellt seinen Beitrag nach Abschnitt 5 dieser Lizenz unter dieselben Bedingungen.

## Entwicklung

```sh
npm ci --ignore-scripts
npm run ci                 # Typecheck + alle Tests, muss gruen sein
npm run build:game:check   # Spiel-Build bytegleich zum Pin
npm run build:viewer:check # Viewer-Build bytegleich zum Pin
```

Aendert sich Evidenz absichtlich, die passende `npm run evidence:<name>`-Variante mit `--write`
ausfuehren und die Aenderung im Pull Request begruenden.

## Pull Requests

- Ein Thema je PR, aussagekraeftige Beschreibung: was, warum, wie geprueft.
- Neue Pruefungen brauchen eine **Negativkontrolle**: ein Test, der den Fehler fangen soll, muss
  nachweislich rot werden, wenn der Fix zurueckgenommen wird.
- Numerische Toleranzen begruenden (Bezugsgroesse, NaN-Verhalten: Annahme an einen wahren
  Vergleich binden, damit NaN abgelehnt wird).
- `CHANGELOG.md` (Abschnitt `Unreleased`) nachfuehren.
- Abhaengigkeiten exakt pinnen; GitHub Actions per Commit-SHA.

## Stil

TypeScript strikt, keine Laufzeit-Abhaengigkeiten im Kern, deterministische Ergebnisse
(gleiche Eingabe -> gleiche Bytes). Zeilenenden LF (`.gitattributes`, `.editorconfig`).
