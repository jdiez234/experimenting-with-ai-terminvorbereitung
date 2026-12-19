// Statische Demo: Platzhalter für Node-Funktionen, die im Browser nie aufgerufen werden (Modellaufruf in src/ai.mjs: Prozess, Dateien,
// temporärer Ordner). Die Module aus src/ importieren sie nur; die Patientenseite ruft kein Modell auf. Ein Aufruf wäre ein Fehler.
export const unavailable = name => () => { throw new Error(`${name} ist in der statischen Demo im Browser nicht verfügbar.`); };
