# Scénario de test NVDA : connexion et pointage (KAN-46)

**Statut : validé.** Test fait par Latif le 21 décembre 2026, aucun problème signalé. Le résultat est global : le détail par étape n'a pas été noté.

| Testeur | Date | Version de NVDA | Navigateur |
|---|---|---|---|
| Latif | 21/12/2026 | | |

## Préparation

1. Installer NVDA (gratuit) depuis nvaccess.org, puis le lancer avec `Ctrl + Alt + N`.
2. Lancer l'application avec `docker compose up -d` et ouvrir http://localhost:5173 dans Chrome ou Firefox.
3. Utiliser un compte **employé ou manager** : l'admin ne peut pas pointer.
4. Ouvrir la visionneuse de parole (menu NVDA > Outils) pour lire ce que NVDA annonce.
5. Ne pas utiliser la souris.

Touches utiles : `Tab` élément suivant, `H` titre suivant, `D` zone suivante, `Inser + T` titre de la page, `Ctrl` faire taire NVDA, `Inser + Q` quitter.

L'ordre exact des mots peut varier. Noter « OK » si l'information est bien donnée.

## Connexion

| # | Action | NVDA doit annoncer | Résultat |
|---|---|---|---|
| 1 | Ouvrir `/connexion`, puis `Inser + T` | « Connexion · Trinity Time » | |
| 2 | Appuyer sur `H` | Titre de niveau 1 « Connexion » | |
| 3 | Parcourir avec `Tab` | Lien Microsoft, champ email obligatoire, champ mot de passe obligatoire, bouton « Se connecter », lien « Mot de passe oublié ? » | |
| 4 | Valider le formulaire vide | Le champ email, son état invalide et son message d'erreur | |
| 5 | Saisir un email valide et un mauvais mot de passe, puis `Entrée` | « Email ou mot de passe incorrect. », puis le champ mot de passe | |
| 6 | Saisir les bons identifiants, puis `Entrée` | Titre de niveau 1 « Accueil » | |

## Pointage

| # | Action | NVDA doit annoncer | Résultat |
|---|---|---|---|
| 7 | Atteindre le bouton de pointage avec `Tab` | Bouton « Pointer mon arrivée » | |
| 8 | Appuyer sur `Entrée` | « Arrivée enregistrée à », suivi de l'heure | |
| 9 | Attendre 10 secondes sans rien toucher | Rien : l'horloge ne doit pas être lue chaque seconde | |
| 10 | `Inser + Tab` | Bouton « Pointer mon départ » : le focus n'a pas bougé | |
| 11 | Appuyer sur `Entrée` | « Départ enregistré à », suivi de l'heure | |
| 12 | Appuyer sur `H` jusqu'à « Pointages du jour », puis flèche bas | La liste avec l'arrivée, le départ et leurs heures | |
| 13 | Arrêter le backend (`docker compose stop backend`), puis pointer | « Pointage impossible pour le moment. Réessayez dans quelques instants. » | |
| 14 | Relancer le backend (`docker compose start backend`), attendre quelques secondes, puis se déconnecter | Titre de niveau 1 « Connexion » | |

## Problèmes constatés

| Étape | Ce que NVDA a dit | Gravité |
|---|---|---|
| | | |
