# Audit d'accessibilité de Trinity Time (KAN-46)

Audit du 21 décembre 2026, sur `develop` après l'ajout de la page Mon compte (#51). Référentiel : WCAG 2.2, niveau AA.

## En bref

- **Aucune erreur axe** de niveau A ou AA, avant comme après les corrections.
- axe ne voit pas tout : le parcours au clavier a révélé **3 problèmes majeurs**, tous corrigés.
- **11 constats mineurs** : 9 corrigés, 2 restants. Deux des corrigés ont été trouvés avec la modale de confirmation (KAN-66).
- **Test avec le lecteur d'écran NVDA** sur la connexion et le pointage : validé, voir le [scénario](nvda-test-plan.md).

## Méthode

1. **axe dans Chromium** sur 40 écrans et états (erreurs de formulaire, en poste, confirmation de suppression, rôle admin...), en 1280 px et 320 px de large.
2. **Parcours complet à la touche Tab** sur chacun : ordre, focus visible, éléments inaccessibles, pièges.
3. **Actions réelles**, surtout au clavier : où va le focus après une connexion, un changement de page, une suppression ? Que contiennent les zones annoncées aux lecteurs d'écran ?
4. **Affichage à 320 px**, puis avec l'espacement de texte élargi du critère 1.4.12.

Pour ces quatre étapes, l'API était simulée et le navigateur était Chromium. Les corrections ont ensuite été vérifiées sur l'application réelle (voir plus bas).

## Déjà bon avant l'audit

- Ordre de tabulation logique, focus toujours visible, aucun piège au clavier.
- Labels, erreurs reliées aux champs, titres et zones de page corrects.
- Pointage : l'heure enregistrée et les erreurs sont annoncées, le focus reste sur le bouton.
- Aucun débordement à 320 px avec l'espacement normal.

## Constats majeurs, corrigés

| Constat | Avant | Après | Critère |
|---|---|---|---|
| Changement de page | Le focus restait sur le lien, ou était perdu après une connexion, une création ou une suppression d'équipe | Le focus va sur le titre de la nouvelle page | 2.4.3 |
| Correction d'une session invalide | Le focus restait sur le bouton, rien n'était annoncé, et une arrivée vide était signalée sur « Départ » | Le focus va sur le premier champ en erreur, chaque champ a son propre message | 3.3.1 |
| Recherche d'équipes | Le résultat n'était pas annoncé | « 1 équipe trouvée », « Aucune équipe trouvée »... | 4.1.3 |

## Constats mineurs

| Constat | État | Critère |
|---|---|---|
| Textes de chargement non annoncés | Corrigé | 4.1.3 |
| Changement de période non annoncé (Mes heures, Mon équipe) | Corrigé | 4.1.3 |
| Écrans de vérification de la session sans titre ni zone principale | Corrigé | Bonne pratique |
| Accueil : débordement de 18 px à 320 px avec un espacement de texte élargi | Corrigé | 1.4.12 |
| Lien de mot de passe expiré : le titre de l'onglet ne correspondait pas à la page | Corrigé | 2.4.2 |
| Messages de confirmation affichés 2,6 s seulement | **À décider** : composant partagé `ToastProvider` | Confort de lecture |
| NVDA lit « Camille DémoEmployé » dans le lien du compte (nom et rôle collés) | Corrigé et revérifié avec NVDA | 1.3.1 |
| NVDA lit « DépartEn cours » dans les pointages du jour (libellé et valeur collés) | Corrigé et revérifié avec NVDA | 1.3.1 |
| Bouton principal survolé dans une carte : contraste de 3,96:1 au lieu de 4,5:1 (trouvé avec KAN-66) | Corrigé | 1.4.3 |
| Pages plus hautes que l'écran avec un tableau (équipe, Mes heures, Mon équipe, Congés) : tout le document défilait en plus du contenu (trouvé avec KAN-66) | Corrigé | Confort de lecture |
| Page Bas sans effet au premier chargement, tant que le focus n'est pas dans la page | **Restant** : lié à la structure du layout | Confort au clavier |

## Vérification sur l'application réelle

Après les corrections, 25 points ont été contrôlés au clavier dans Chrome, avec le vrai backend et un compte manager. Le parcours a été piloté par un outil d'automatisation du navigateur.

| Partie | Points | Résultat |
|---|---|---|
| Connexion et mot de passe oublié | 7 | OK |
| Pointage | 5 | OK |
| Navigation entre les pages | 3 | OK |
| Mes heures | 1 | OK |
| Équipes : création, recherche, modification, suppression | 6 | OK |
| Mon compte | 2 | OK |
| Déconnexion | 1 | OK |

Réserve : le focus sur « Accueil » juste après la connexion n'a pas été observé pendant ce parcours, car la connexion a été faite à la main. Il est couvert par le test automatique.

Le test avec un lecteur d'écran a été fait séparément, à la main, avec NVDA : 14 étapes sur 14 réussies, détail dans le [scénario](nvda-test-plan.md).

## Points restants par ticket

| Ticket | À vérifier |
|---|---|
| KAN-40, pages utilisateurs | Mergé après l'audit : les 3 pages sont dans l'audit axe et ont leurs tests au clavier. Pas encore passées à NVDA |
| KAN-68, congés | Mergé après l'audit : la page est dans l'audit axe, ses textes de chargement sont annoncés. Pas encore passée à NVDA |
| KAN-66, modale accessible | Développée : les 3 suppressions (son compte, un utilisateur, une équipe) l'utilisent. Focus, Échap et 320 px testés dans `frontend/e2e/dialog.spec.ts`, sous Chromium |

Pour une nouvelle page affichée dans `Layout` ou `AuthLayout`, le focus sur le titre est automatique. Il reste à l'ajouter à la liste `PAGES` de `frontend/e2e/a11y.spec.ts`.

## Éviter les régressions

`frontend/e2e/keyboard.spec.ts` rejoue 6 parcours au clavier en version ordinateur et mobile, dont connexion, pointage et déconnexion sans souris. La CI le lance sur chaque PR avec l'audit axe. Sur l'ancien code, les 6 parcours échouaient.

`frontend/e2e/dialog.spec.ts` teste la modale de confirmation dans les deux mêmes versions : focus à l'ouverture et à la fermeture, page inaccessible derrière, Échap, requête en cours, erreur et affichage à 320 px.
