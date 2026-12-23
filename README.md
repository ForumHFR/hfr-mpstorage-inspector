# [HFR] MPStorage Inspector

Userscript pour [forum.hardware.fr](https://forum.hardware.fr) qui montre ce que contient votre **MPStorage** : le MP au titre étrange (`a2bcc09b796b8c6fab77058ff8446c34`) dans lequel DTCloud, ListeNoire LaMer, HFR4K et d'autres outils enregistrent leurs données.

> **Par défaut, aucun MP n'est modifié**, et rien n'est envoyé ailleurs que sur le forum. Le script ouvre votre MP de stockage, comme vous le feriez vous-même. Il n'écrit que si vous le demandez : l'emplacement de ce MP dans votre profil, et la suppression d'entrées du stockage si vous l'activez dans les options.

## Installation

1. Installer [Tampermonkey](https://www.tampermonkey.net/) ou [Violentmonkey](https://violentmonkey.github.io/)
2. [Cliquer ici pour installer le script](https://github.com/ForumHFR/hfr-mpstorage-inspector/raw/refs/heads/master/hfr-mpstorage-inspector.user.js)
3. Aller sur le forum, connecté, puis cliquer sur **MPStorage** dans le fil d'Ariane, en haut de page

Aucune lecture ne se lance tant que vous n'avez pas cliqué. Le menu de l'extension propose aussi **Inspecter MPStorage**, utile si le bouton est masqué.

L'inspecteur s'ouvre dans la page, sous le fil d'Ariane, avec les couleurs de votre forum. **Options**, dans sa barre de titre, permet de l'afficher par-dessus la page et de changer la place du bouton.

La première fois, le script parcourt toute la boîte de MP, puis il retient où sont les MP de stockage (numéro, page, date) et les titres des DT qui ont une position enregistrée, dans le stockage de l'extension et séparément pour chaque compte. Le stockage lui-même est relu à chaque ouverture, et n'est pas conservé.

**Emplacement dans le profil, en option.** L'inspecteur peut enregistrer où est votre MP de stockage dans les mots-clés de « Mes notifications », par exemple `mps1:1234567:1234567890`. Sur un autre navigateur, il l'ouvre alors directement, sans parcourir la boîte. Vos alertes sont conservées, et vous pouvez le retirer à tout moment. Les autres scripts ne connaissent pas encore cet emplacement.

**Suppression d'entrées, en option.** Une fois activée dans **Options**, vous pouvez retirer des positions de DT ou des pseudos de la liste noire. L'inspecteur télécharge d'abord l'ancien contenu, demande confirmation, vérifie le résultat, et peut remettre l'ancien contenu tant qu'il reste ouvert. Fermez vos autres onglets du forum avant : DTCloud, HFR4K et SuperFavs gardent une copie du stockage et peuvent la réécrire. Les drapeaux de Multi MP sont dans son extension : l'inspecteur n'y a pas accès.

**Copies locales, en option.** Dans **Options**, vous pouvez garder une copie du stockage à chaque changement, au cas où un script l'effacerait. Les 10 dernières restent dans l'extension, sur ce navigateur. Vous pouvez les comparer, les télécharger ou les supprimer. L'inspecteur ne les remet pas sur le forum.

 **Reparcourir la boîte** relance une recherche complète.

## Ce qu'il montre

- **Les MP de stockage**, en parcourant toute la boîte. S'il y en a plusieurs, un tableau les compare et indique lequel les scripts et Redface 2 choisiraient.
- **La santé du document** : JSON valide ou non, taille, et surtout s'il risque d'être remis à zéro. La bibliothèque MPStorage écrase par un document vide tout contenu qu'elle ne sait pas lire.
- **Les clés**, avec les scripts connus pour les écrire, le nombre d'éléments et la dernière écriture.
- **Les positions de lecture des DT**, avec leur titre, un lien direct et les incohérences.
- **La liste noire**, triée, avec les doublons.
- **Les marque-pages, les super-favoris et les réglages de HFR4K.**
- **Les changements depuis une sauvegarde** : ce qui a été ajouté, modifié ou perdu.
- **L'écart avec Multi MP**, qui garde ses drapeaux dans l'extension sans les partager.
- **Un stockage à l'abandon** : l'âge de chaque clé, et une alerte si les positions DT ne bougent plus.
- **Le contenu**, en arbre et en texte brut.

## Partager sans se dévoiler

Le texte brut contient des pseudos, des MP et des sujets : gardez-le pour vous.

**Voir la structure à partager** produit une version sans vos données : seulement les types, les nombres et les tailles. Les noms de clés inconnus y sont masqués, sauf ceux de premier niveau, qui identifient les scripts. Relisez-la avant de la publier.

## Développement

```
npm ci
npm test
```

Un seul fichier livré, `hfr-mpstorage-inspector.user.js`, testé tel quel avec jsdom. Voir [AGENTS.md](AGENTS.md) et [CHANGELOG.md](CHANGELOG.md).

Licence MIT.
