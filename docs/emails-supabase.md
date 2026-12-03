# E-mails Rugbeo : modèles à coller dans Supabase

Les modèles sont dans `supabase/templates/` (un fichier HTML par e-mail, objets dans `sujets.json`). Une page d'aperçu avec boutons « Copier » permet de les coller sans ouvrir les fichiers.

Où : Supabase → Authentication → Emails → Templates. **Base de test (rugbeo-test) d'abord**, puis la production (Appli Rugby Strat) après validation.

| Fichier | Onglet Supabase | Objet |
|---|---|---|
| `confirmation.html` | Confirm signup | Confirmez votre adresse pour Rugbeo |
| `recuperation.html` | Reset password | variable (voir `sujets.json`) : « Tom, votre compte Rugbeo est à vous » pour un jeune, sinon « Rugbeo : choisissez un nouveau mot de passe » |
| `invitation.html` | Invite user | Une invitation vous attend sur Rugbeo |
| `lien-connexion.html` | Magic link | Votre lien de connexion Rugbeo |
| `changement-email.html` | Change email address | Rugbeo : confirmez votre nouvelle adresse |
| `mot-de-passe-modifie.html` | Security → Password changed (interrupteur à activer) | Rugbeo : votre mot de passe a été modifié |

**Utilisés aujourd'hui** : Confirm sign up, Reset password et l'alerte Password changed. Les autres sont prêts mais pas nécessaires (l'appli n'utilise ni invitation Supabase, ni lien de connexion, ni changement d'adresse).

Un même contenu s'adapte à la situation grâce aux données du compte (`.Data`, rempli à l'inscription par `js/account.js`) :
- **Confirmation** : `kids` (un parent crée le compte de son enfant), sinon `join_code` (venu par un lien d'invitation : il rejoindra l'équipe automatiquement), sinon inscription simple.
- **Mot de passe** : `managed` (compte d'un jeune transmis par son parent à 15 ans, voir « Lui donner son compte »), avec `first_name` et `guardian_name` (« Tom, votre compte Rugbeo est à vous · Sophie vous a transmis… », notés par `handover_child`, migration 0026) ; sinon mot de passe oublié.

Les modèles sont vérifiés avec le moteur de Supabase (Go `html/template`) pour chaque situation : aucune accolade ne reste dans l'e-mail reçu.

**Tests automatiques** : Brevo envoie pour de vrai depuis la base de test ; `tests/lib.js` bloque donc inscription, renvoi et mot de passe oublié pendant les tests.

Ne pas modifier les morceaux `{{ … }}` : Supabase les remplit (`{{ .ConfirmationURL }}` = le lien).

Couleurs : celles de `docs/charte-couleurs.md`, écrites en dur car les messageries ne lisent pas les variables CSS. Pas d’image dans les e-mails (souvent bloquées par les messageries) : le logo (poteaux en H et ballon ovale) est dessiné en HTML.

Page pratique pour copier les 6 modèles (sujet, contenu, aperçu, suivi test / production) : https://claude.ai/artifact/UZz36o8hrJxPQBprfXnvVE

## Envoi (SMTP) : Brevo, depuis le 3 décembre 2026

Authentication → Emails → SMTP Settings (production, et la même chose sur la base de test) :

| Champ | Valeur |
|---|---|
| Sender email | contact.rugbeo@gmail.com (déclaré comme expéditeur dans Brevo › Paramètres › Expéditeurs, domaine, IP) |
| Sender name | Rugbeo |
| Host | smtp-relay.brevo.com |
| Port | 587 |
| Username | la « Connexion » de Brevo › Paramètres › SMTP et API (`…@smtp-brevo.com`) |
| Password | une clé SMTP Brevo (générée dans SMTP et API). Jamais dans le dépôt ni dans une conversation. |

Ne pas remettre smtp.gmail.com : Gmail n'envoie qu'au nom du compte connecté et limite les envois.
Une erreur d'envoi (« Error sending recovery email ») se lit dans les journaux Auth de Supabase (code 535 = identifiant ou clé refusés).

**À faire plus tard** : un nom de domaine (rugbeo.fr) authentifié dans Brevo (enregistrements DNS Brevo, DKIM, DMARC) et une adresse contact@rugbeo.fr, pour que les e-mails n'arrivent pas en spam.
