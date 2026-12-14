# Pipeline Clips IA

Lance Claude Code **depuis ce dossier** (`cd clips-pipeline && claude`) : c'est là qu'il trouve les agents (`.claude/agents/`) et la commande `/run-clip-loop`.

## Objectif
Produire des clips courts (30 à 60 s, format vertical) à partir de sources/streams vérifiés, valider la cohérence entre source et script, lancer le rendu (Clippy / ContentReel) et préparer la mise en file.

## Ton de la chaîne
- Réglé dans `config/channel.json` (thème, ton, public, langue, durée cible, mots interdits). Les agents le lisent avant d'écrire ou de juger.
- Phrases courtes, à l'oral, tutoiement du spectateur. Pas de putaclic mensonger : le hook doit être vrai.

## Règles strictes
- Ne jamais traiter une source déjà présente dans `state/seen-sources.json` (`fetch-sources.js` les filtre déjà).
- Toujours enregistrer chaque étape dans `state/runs/<id>.json` via `node scripts/state.js log <id> <étape> '<json>'`.
- Maximum 2 boucles de correction entre `script-writer` et `coherence-judge`. Au-delà, passer le clip en `REJECTED`.
- Ne jamais publier sans que `coherence-judge` ait retourné `"verdict": "APPROVED"` (les scripts `render-clip.js` et `schedule-post.js` le revérifient dans le log et refusent sinon).
- Maximum 5 clips par exécution de `/run-clip-loop`.
- Aucun fait inventé : tout ce qui est dit dans le script doit figurer dans `facts` de la fiche source (donc dans la transcription).
- Droits : ne clipper que des contenus dont on a l'autorisation (programme de clipping du streamer, contenu propre, licence). `source-checker` met `is_usable: false` si `rights` est inconnu.

## Pipeline
1. `node scripts/fetch-sources.js` → jusqu'à 5 sources nouvelles (JSON sur la sortie standard).
2. `source-checker` → fiche source JSON (`is_usable`, `facts`, `moments`).
3. `script-writer` → script JSON (hook, corps, CTA, timecodes).
4. `coherence-judge` → verdict JSON strict (2 corrections max).
5. `node scripts/render-clip.js <id>` → rendu (fournisseur réglé par `CLIP_RENDER_PROVIDER`).
6. `publisher-check` → `READY_FOR_QUEUE` ou `HOLD`.
7. `node scripts/schedule-post.js <id>` → file d'attente.
8. `node scripts/state.js seen <url> <statut final>`.

## Fournisseurs (variables d'environnement)
- `CLIP_RENDER_PROVIDER` : `dry-run` (défaut, écrit la demande dans `state/renders/`) ou `webhook` (POST JSON vers `CLIP_RENDER_WEBHOOK_URL`, par ex. un scénario Make/Zapier qui appelle Clippy ou ContentReel).
- `CLIP_SCHEDULE_PROVIDER` : `dry-run` (défaut, `state/queue/`) ou `webhook` (`CLIP_SCHEDULE_WEBHOOK_URL`).
- Jamais de clé d'API dans le dépôt.
