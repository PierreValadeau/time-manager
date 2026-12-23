# Scénario de test NVDA : connexion et pointage (KAN-46)

**Statut : validé.** Les 14 étapes passent (test du 23 décembre 2026, détail ci-dessous). Deux défauts mineurs ont été trouvés et corrigés (voir « Problèmes constatés »).

| Testeur | Date | Version de NVDA | Navigateur | Résultat |
|---|---|---|---|---|
| Latif | 21/12/2026 | non notée | non noté | Global, sans détail par étape |
| Ahmed | 23/12/2026 | 2026.3.3 | Chrome (Windows) | 14/14, détail ci-dessous |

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
| 1 | Ouvrir `/connexion`, puis `Inser + T` | « Connexion · Trinity Time » | OK : « Connexion · Trinity Time - Google Chrome » (Chrome ajoute son nom) |
| 2 | Appuyer sur `H` | Titre de niveau 1 « Connexion » | OK |
| 3 | Parcourir avec `Tab` | Lien Microsoft, champ email obligatoire, champ mot de passe obligatoire, bouton « Se connecter », lien « Mot de passe oublié ? » | OK, dans cet ordre, mot de passe annoncé « protégé » |
| 4 | Valider le formulaire vide | Le champ email, son état invalide et son message d'erreur | OK : « Email professionnel, obligatoire, entrée invalide, Saisissez votre email. » |
| 5 | Saisir un email valide et un mauvais mot de passe, puis `Entrée` | « Email ou mot de passe incorrect. », puis le champ mot de passe | OK : bouton annoncé « occupé » pendant la requête, puis le champ mot de passe, puis le message |
| 6 | Saisir les bons identifiants, puis `Entrée` | Titre de niveau 1 « Accueil » | OK : « Accueil, titre niveau 1 » |

## Pointage

| # | Action | NVDA doit annoncer | Résultat |
|---|---|---|---|
| 7 | Atteindre le bouton de pointage avec `Tab` | Bouton « Pointer mon arrivée » | OK |
| 8 | Appuyer sur `Entrée` | « Arrivée enregistrée à », suivi de l'heure | OK : « Arrivée enregistrée à 14:00 » |
| 9 | Attendre 10 secondes sans rien toucher | Rien : l'horloge ne doit pas être lue chaque seconde | OK : rien n'est lu tant qu'on ne touche à rien |
| 10 | `Inser + Tab` | Bouton « Pointer mon départ » : le focus n'a pas bougé | OK : en revenant sur la page, le focus est toujours sur le bouton, devenu « Pointer mon départ » |
| 11 | Appuyer sur `Entrée` | « Départ enregistré à », suivi de l'heure | OK : « Départ enregistré à 14:01 » |
| 12 | Appuyer sur `H` jusqu'à « Pointages du jour », puis flèche bas | La liste avec l'arrivée, le départ et leurs heures | OK : « liste de 2 éléments, Arrivée 14:00, Départ 14:01 » |
| 13 | Arrêter le backend (`docker compose stop backend`), puis pointer | « Pointage impossible pour le moment. Réessayez dans quelques instants. » | OK, suivi d'un bouton « Réessayer » |
| 14 | Relancer le backend (`docker compose start backend`), attendre quelques secondes, puis se déconnecter | Titre de niveau 1 « Connexion » | OK |

## Problèmes constatés

| Étape | Ce que NVDA a dit | Gravité |
|---|---|---|
| Lecture de l'accueil | « Mon compte : Camille DémoEmployé » : le nom et le rôle sont collés dans le lien du compte | Mineure, corrigée et revérifiée : « Camille Démo, Employé » (séparateur masqué dans `Layout.tsx`) |
| Lecture de l'accueil | « DépartEn cours » : le libellé et l'heure d'une session en cours sont collés | Mineure, corrigée et revérifiée : « Départ : 14:35 » (séparateur masqué dans `HomePage.tsx`) |
| 4 à 6 | Un champ corrigé reste annoncé « entrée invalide » jusqu'au prochain envoi | Remarque, comportement voulu : l'erreur est recalculée à l'envoi |
