# [HFR] MPStorage Inspector

Userscript pour [forum.hardware.fr](https://forum.hardware.fr) qui montre ce que contient votre **MPStorage** : le MP au titre étrange (`a2bcc09b796b8c6fab77058ff8446c34`) dans lequel DTCloud, ListeNoire LaMer, HFR4K et d'autres outils enregistrent leurs données.

> **Lecture seule.** Le script ne modifie rien sur le forum et n'envoie rien ailleurs. Il ouvre votre MP de stockage, comme vous le feriez vous-même.

## Installation

1. Installer [Tampermonkey](https://www.tampermonkey.net/) ou [Violentmonkey](https://violentmonkey.github.io/)
2. [Cliquer ici pour installer le script](https://github.com/ForumHFR/hfr-mpstorage-inspector/raw/refs/heads/master/hfr-mpstorage-inspector.user.js)
3. Aller sur le forum, connecté, puis choisir **Inspecter MPStorage** dans le menu de l'extension

Rien ne se lance tant que vous n'avez pas choisi cette commande.

La première fois, le script parcourt toute la boîte de MP, puis il retient où sont les MP de stockage (numéro, page, date), dans le stockage de l'extension et séparément pour chaque compte. Le contenu, lui, n'est jamais conservé : il est relu à chaque ouverture. **Reparcourir la boîte** relance une recherche complète.

## Ce qu'il montre

- **Les MP de stockage**, en parcourant toute la boîte. S'il y en a plusieurs, un tableau les compare et indique lequel les scripts et Redface 2 choisiraient.
- **La santé du document** : JSON valide ou non, taille, et surtout s'il risque d'être remis à zéro. La bibliothèque MPStorage écrase par un document vide tout contenu qu'elle ne sait pas lire.
- **Les clés**, avec les scripts connus pour les écrire, le nombre d'éléments et la dernière écriture.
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
