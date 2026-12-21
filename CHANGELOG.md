# Changelog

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
