# Changelog

## 0.9.1 — 2026-12-23

- Un bouton ✕ sur chaque ligne supprime une entrée, avec la confirmation juste en dessous. « Sélectionner plusieurs lignes » affiche les cases
- Les cases sont alignées avec le texte, et la page ne bouge plus après une suppression
- L'ancien contenu n'est téléchargé qu'une fois, pas à chaque suppression

## 0.9.0 — 2026-12-23

- Peut supprimer des entrées du stockage, ligne par ligne : positions de DT et liste noire (#23). C'est désactivé par défaut, dans les options
- Chaque suppression est confirmée, l'ancien contenu est téléchargé avant, le résultat est vérifié, et un bouton remet l'ancien contenu
- Le reste du document n'est pas touché. Rien n'est écrit si le stockage a changé depuis son affichage

## 0.8.0 — 2026-12-23

- Lit l'emplacement du stockage dans le profil (mot-clé `mps1:` de « Mes notifications ») : sur un nouveau navigateur, le MP s'ouvre sans parcourir la boîte (#21)
- Peut enregistrer cet emplacement ou le retirer, sur clic et après confirmation, en conservant vos alertes. C'est la seule écriture du script : il ne modifie toujours aucun MP (#22)

## 0.7.2 — 2026-12-22

- Bouton « ↓ Sauvegarder » à côté du titre de chaque MP de stockage (#20)

## 0.7.1 — 2026-12-22

- Stockage en double : le dernier MP modifié et les MP sans données sont signalés, avec les étapes pour trouver le bon (#19)

## 0.7.0 — 2026-12-22

- Copies locales du stockage à chaque changement, en option, désactivée au départ : comparaison, téléchargement et suppression (#14)
- Un conseil accompagne les problèmes qui demandent une action (#15)
- Correction : les positions écrites par Redface 2 étaient signalées à tort comme « le lien enregistré mène ailleurs », et attribuées à DTCloud

## 0.6.0 — 2026-12-21

- Comparaison avec une sauvegarde : ce qui a été ajouté, modifié ou perdu, clé par clé (#7)
- Vue des marque-pages de ClaudeMarks et des super-favoris (#5)
- Vue des réglages de HFR4K, avec aperçu des couleurs (#6)

## 0.5.0 — 2026-12-21

- Options dans l'inspecteur : place du bouton et affichage, appliqués tout de suite (#13)
- Le menu de l'extension ne garde que « Inspecter MPStorage »

## 0.4.0 — 2026-12-21

- L'inspecteur s'affiche dans la page, sous le fil d'Ariane. L'affichage par-dessus reste possible, dans le menu de l'extension (#12)
- Il reprend les couleurs affichées par le forum : thème par défaut, thème personnalisé ou extension sombre comme RedBlack

## 0.3.1 — 2026-12-21

- Bouton au choix dans la barre du haut du forum, à gauche de « Recherche »

## 0.3.0 — 2026-12-21

- Comparaison des positions DT du MPStorage avec les drapeaux du script Multi MP, collés depuis Tampermonkey : absents, en avance ou en retard (#8)
- Place du bouton au choix dans le menu de l'extension : en haut, en bas parmi les liens du forum, ou masqué (#11)

## 0.2.0 — 2026-12-21

- Vue des positions de lecture des DT : titre, page, lien direct et script d'origine probable (#1)
- Positions DT à vérifier : doublons, numéro enregistré comme texte, lien qui mène ailleurs, DT absent de la boîte (#2)
- Vue de la liste noire : tri, dates, doublons, recherche (#3)
- Âge de la dernière écriture de chaque clé, et alerte quand les positions DT ne bougent plus depuis 30 jours (#4)
- Bouton « MPStorage » dans le fil d'Ariane du forum, masquable depuis le menu de l'extension, et lien GitHub dans le panneau (#10)
- Les titres des DT qui ont une position sont retenus avec l'emplacement des MP

## 0.1.1 — 2026-12-21

- Les MP trouvés sont retenus, par compte, dans le stockage de l'extension : la boîte n'est plus reparcourue à chaque ouverture, seul le contenu est relu
- Bouton « Reparcourir la boîte » pour chercher de nouveaux doublons

## 0.1.0 — 2026-12-21

Première version, en lecture seule.

- Parcours de toute la boîte de MP à la recherche des MP de stockage, y compris en double
- État de santé du document : JSON valide, taille, risque de remise à zéro par la bibliothèque MPStorage
- Comparaison des doublons, avec le MP que choisiraient les scripts et Redface 2
- Clés de l'entrée 0.1 avec les scripts connus pour les écrire, contenu en arbre et texte brut
- Copie et téléchargement du texte brut, et export de la structure sans données personnelles
