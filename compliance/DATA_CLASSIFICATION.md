# Daten-Klassifikation · golhex-3d

Schutzklassen-Modell (5-Tier). Repo-Default: **Vorschlag T1 (intern), nicht ratifiziert** (Entwurf
2026-11-19; Einstufung = Marco).

| Tier | Bedeutung | Beispiel | Behandlung |
|------|-----------|----------|------------|
| T0 | oeffentlich | veroeffentlichte Docs | keine |
| T1 | intern | interne Notizen | gehoert nicht in ein oeffentlich sichtbares Repo |
| T2 | vertraulich | Kunden- / Projektdaten | Zugriff minimieren |
| T3 | geheim | Secrets / Keys | nie im Klartext, nie committen |
| T4 | reguliert | personenbezogen / PII | Rechts- / DS-Register pflichtig |

## Repo-Einstufung

- Hoechste hier verarbeitete Klasse: **Vorschlag T1 (intern)**. Entscheid offen.
- Begruendung (nachlesbar im Repo):
  - Inhalte sind Quelltext, Doku und maschinell erzeugte Evidenz. Wird das Repo oeffentlich, gilt
    sein gesamter Inhalt einschliesslich der Git-Historie als T0; die Sichtbarkeit selbst ist keine
    Schutzmassnahme dieser Einstufung.
  - Testvektoren und Evidenz sind synthetisch (Formel-Seeds, feste PRNG-Seeds, Zahlenfelder); keine
    Personen-, Kunden- oder Geodaten (T2/T4 nicht vorhanden).
  - Keine Secrets oder Schluessel im Repo oder im CI (T3 nicht vorhanden).
  - Die vendorten HexGol-Vertraege stammen aus einem oeffentlichen Repo (T0).
- Was die Einstufung aendern wuerde: Import von Nutzerdaten, Telemetrie, Cloud-Export, Uploads. Dann
  je Verarbeitung DSG/DSGVO pruefen (`docs/non-goals.md`: keine Menschen-/Medizindaten).
- Nicht Teil dieser Einstufung: die Ablage von Berichten in Google Drive (eigene Ablage, eigene Regeln).
