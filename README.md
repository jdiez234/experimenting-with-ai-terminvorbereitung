# Terminvorbereitung – Patientenseite (Kursversion)

**Demo direkt im Browser: https://jdiez234.github.io/experimenting-with-ai-terminvorbereitung/**

Der Link öffnet die Patientenseite so, wie ein Patient sie sieht. Es braucht keine Installation. Alles läuft in Ihrem Browser: Eingaben verlassen das Gerät nicht, kein Server empfängt sie, und es gibt keinen Modellaufruf. Jeder Browser hat seinen eigenen Stand, der beim Neuladen erhalten bleibt. Andere Besucher sehen Ihre Eingaben nicht. „Demo zurücksetzen“ unten auf der Seite löscht Ihren Stand und beginnt frisch. Die Testperson erreichen Sie dort auch direkt über https://jdiez234.github.io/experimenting-with-ai-terminvorbereitung/?start=TEST-A. Alternativ starten Sie die Seite lokal (siehe „Starten“).

Kursversion für „Experimenting with AI“. Sie enthält nur den **Patiententeil** eines KI-gebauten Prototyps für eine orthopädische Praxis: Patientinnen und Patienten buchen einen Termin und bereiten ihn vor dem Besuch vor. Das heißt, sie beschreiben ihre Beschwerden in kurzen Schritten mit Körperkarte, Warnzeichen-Frage und Alltagsfragen. Hier sehen Sie die Seite so, wie ein Patient sie sieht. Alle Personen und Angaben sind erfunden.

![Startseite der Kursversion mit Testperson](docs/screenshots/01-startseite-1280.png)

## Starten (lokal, als Alternative zur Online-Demo)

Voraussetzung ist **Node.js 22 oder neuer**. `npm install` ist nicht nötig, weil es keine Abhängigkeiten gibt.

```sh
npm start
```

Dann **http://127.0.0.1:4350** öffnen. Der Server läuft nur auf diesem Rechner. Einen anderen Port wählen Sie mit `PORT=4351 npm start`. Beenden mit Strg+C.

Die Seite rechnet mit dem nächsten Praxistag als „heute“. Am Wochenende ist das der Montag, und vom 24.12. bis 1.1. ist die Praxis geschlossen. Alle Termine liegen deshalb in der Zukunft.

## Drei Dinge zum Ausprobieren

1. **Die Testperson bereitet ihren Termin vor.** Klicken Sie auf der Startseite auf „Als Testperson anmelden“, oder öffnen Sie direkt http://127.0.0.1:4350/patient/start/TEST-A. Sie sind dann Ilka Brandt, 44. Seit einigen Monaten tut ihr das **rechte Knie außen** weh, vor allem auf der Treppe, ohne Unfall. Öffnen Sie den Termin und wählen Sie „Termin vorbereiten“. Beantworten Sie die Fragen, prüfen Sie Ihre Angaben und senden Sie sie ab.
2. **Als Gast mit erfundenen Daten buchen und vorbereiten.** Wählen Sie „Als Gast mit erfundenen Daten buchen“ oder „Termin finden“. Denken Sie sich eine Person mit Beschwerden aus, wählen Sie einen Termin und geben Sie erfundene Daten ein. Bereiten Sie den Termin danach direkt von der Bestätigung aus vor.
3. **Den Termin ansehen, verschieben oder absagen.** Das geht als Testperson über „Mein Termin“ auf der Startseite oder als Gast über „Ich habe schon einen Termin“, mit Buchungscode und Geburtsdatum aus der simulierten Bestätigung. Bis 24 Stunden vor dem Termin geht das direkt. Danach senden Sie einen Wunsch an die Praxis.

Es gibt noch weitere Testkonten (`TEST-B` bis `TEST-H`, über „Anmelden“ → Testkonto). Ein Beispiel ist TEST-D, eine Mutter, die den Termin ihres Kindes vorbereitet. Eine erfundene Musterdatei für „Unterlagen senden“ liegt unter `docs/testlauf/Muster-MRT-Bericht.pdf`.

## Zurücksetzen

- **Auf der Seite:** Unten im Fuß steht „Demo zurücksetzen“. Nach einer Rückfrage werden alle Buchungen und Eingaben gelöscht. Danach sind alle abgemeldet, und Sie landen auf einer frischen Startseite. Die Testperson hat wieder ihren unvorbereiteten Termin.
- **Im Terminal:** `npm run reset`. Läuft der Server, setzt er über ihn zurück. Läuft er nicht, wird der gespeicherte Datenstand (`.runtime/`) gelöscht, und beim nächsten `npm start` beginnt alles frisch.
- **Online-Demo:** „Demo zurücksetzen“ löscht den Stand in Ihrem Browser. Ebenso wirkt es, die Website-Daten der Seite im Browser zu löschen. Andere Besucher betrifft das nicht.

## Was bewusst nicht enthalten ist

- **Die Praxisseite:** Arzt- und Helferinnenansicht, die ärztliche Auswertung der Vorbereitung, Kalender, Wandbildschirm und Testleitung. Ihre Adressen antworten hier mit „nicht gefunden“.
- **Echte Anbindungen:** Es gibt keine Praxissoftware und keinen Versand. E-Mails und SMS erscheinen nur als Vorschau auf der Seite. Es gibt keinen Modellaufruf, keinen externen Dienst und keine Zugangsdaten. Eingaben bleiben auf diesem Rechner.

## Wichtige Hinweise

Das ist ein Prototyp mit **ausschließlich synthetischen Daten**. Bitte geben Sie keine echten Gesundheitsdaten ein. Der Prototyp ist **kein Medizinprodukt** und hat keine Freigabe dafür. Fragen, Warnzeichen-Regeln und Hinweise sind **KI-Festlegungen und nicht ärztlich freigegeben**. Praxisname, Adresse und Logo dienen nur der Veranschaulichung, und die Seite ist mit keiner Praxis verbunden.

## Wie mit KI gebaut

Der Prototyp entstand fast vollständig mit KI-Agenten (Claude Code) in mehreren Runden. In jeder Runde setzten Agenten Arbeitspakete parallel um. Danach prüften weitere Agenten das Ergebnis in Rollen-Reviews aus Sicht von Patientinnen, Ärztin, Praxisteam, Design und Testleitung, und die Befunde gingen in die nächste Schleife. Jede Änderung wurde mit automatisierten Tests abgesichert und in einem echten (headless) Browser durchgespielt, bei 390 und 1280 Pixel Breite. Menschliche Entscheidungen betrafen Umfang, Freigaben und Datenschutzgrenzen.

## Online-Demo ohne Server (GitHub Pages)

- `npm run build:pages` baut die statische Demo nach `site/`: die beiden Seiten der Patientenseite, genau die Module, die sie laden, und eine `404.html`, die die Serveradressen (`/patient/start/TEST-A` usw.) auf die Demo umleitet. Alle Verweise sind relativ, die Demo läuft deshalb in jedem Unterordner. Es gibt keine Abhängigkeiten und keinen Bundler.
- Im Browser beantwortet `static-demo/backend.mjs` dieselben Anfragen wie der Server (`/api/patient/*`). Dafür nutzt er dieselben Funktionen aus `src/` (Seed und Testtag, Patientenaktionen, Anmeldung, Testlauf). Der Stand liegt im `localStorage` des Browsers, die Anmeldung gilt dort wie ein Cookie (30 Minuten ohne Aktivität). Statt `node:crypto` nutzt der Browser eine Import-Map mit kleinem Ersatz (`static-demo/node-shims/`). Hochgeladene Dateien werden im Browser geprüft und nicht gespeichert.
- `npm run serve:pages` liefert `site/` wie GitHub Pages unter http://127.0.0.1:4360/experimenting-with-ai-terminvorbereitung/ aus, nur als Dateien. `npm run check:browser:static` prüft die Demo dort im headless Chrome, einschließlich Netzwerkprotokoll: keine Anfrage außer an die eigenen Dateien.
- Veröffentlicht wird der Inhalt von `site/` im Branch `gh-pages`.

## Für Neugierige

- `npm test`: 303 automatisierte Tests (Patientenlogik, Vorbereitung, Kursmodus, Zurücksetzen, statische Demo)
- `npm run check:browser`: Prüfung im headless Chrome gegen den laufenden Server. Sie braucht Google Chrome und setzt die Demo am Anfang und am Ende zurück.
- `npm run check:browser:static`: dieselbe Prüfung gegen die statische Demo (vorher `npm run build:pages` und `npm run serve:pages`).
- Bildschirmfotos: `docs/screenshots/`
