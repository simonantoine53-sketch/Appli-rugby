---
description: Lance un cycle complet de production de clips (5 max)
---

Exécute un cycle complet de production de clips (respecte `CLAUDE.md`) :

1. Lance `node scripts/fetch-sources.js` pour récupérer jusqu'à 5 nouvelles sources non présentes dans `state/seen-sources.json`. Si `count` vaut 0, dis-le et arrête.
2. Pour chaque source (une à la fois) :
   a. Délègue l'analyse au subagent `source-checker` (donne-lui l'objet source complet). Logue : `node scripts/state.js log <id> source-checker '<json>'` (ajoute `"source_url"`). Si `is_usable` est `false`, logue `{"status":"UNUSABLE"}`, marque la source vue (`node scripts/state.js seen <url> UNUSABLE`) et passe à la suite.
   b. Délègue l'écriture au subagent `script-writer` à partir de la fiche source. Logue l'étape `script-writer`.
   c. Délègue la vérification au subagent `coherence-judge` (fiche + script). Logue l'étape `coherence-judge`. En cas de `REJECTED`, relance `script-writer` avec `fix_instruction` et le script précédent, puis re-juge (2 corrections max). Toujours `REJECTED` après la 2ᵉ correction : logue `{"status":"REJECTED"}`, marque vue avec `REJECTED`, source suivante.
   d. Si `APPROVED`, exécute `node scripts/render-clip.js <id>`. En cas d'échec, logue et marque vue avec `RENDER_FAILED`.
   e. Délègue le contrôle final au subagent `publisher-check` (donne-lui `node scripts/state.js show <id>`), logue l'étape `publisher-check`, puis appelle `node scripts/schedule-post.js <id>` si `READY_FOR_QUEUE`.
   f. Ajoute la source à `state/seen-sources.json` : `node scripts/state.js seen <url> <QUEUED|HOLD|…>`.
3. Affiche un récapitulatif concis : tableau id / sujet / statut final / score du juge / nombre de corrections, puis totaux traités, rejetés et mis en file.

Ne passe jamais au rendu ni à la file sans `"verdict": "APPROVED"` du juge.
