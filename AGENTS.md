# HFR MPStorage Inspector

Userscript de lecture et d'analyse du MPStorage v0.1 de forum.hardware.fr.

## Règles

- **Lecture par défaut.** `hfrGet` ne lit que `forum1.php`, `forum2.php` et `message.php`, avec `cat=prive`.
- **Deux écritures possibles**, uniquement sur clic et après confirmation. Tout passe par `request`, seul `fetch` du script. Des tests le vérifient.
  - `writeProfile`, appelée seulement par `savePointer`, sur les mots-clés d'alerte du profil, pour l'emplacement du stockage (`mps1:<post>:<numreponse>`).
  - `writeStorage`, appelée seulement par `replaceStorage`, sur un MP au titre du stockage, si l'utilisateur a activé la suppression dans les options. Le contenu affiché doit être encore celui du MP, et il est relu après.
- **Une suppression ne réécrit pas le JSON** : `removeItems` coupe dans le texte. `JSON.stringify` changerait les échappements, et HFR tronque un message aux caractères hors utf8mb3 (emoji).
- **Ne jamais charger la bibliothèque `MPStorage.user.js`** : elle écrase un document invalide dès qu'elle le lit.
- **Le contenu du stockage n'est pas fiable** : nœuds texte uniquement, liens vers les sujets du forum seulement (`forum2.php`, `/hfr/`).
- **L'export de structure ne contient aucune donnée personnelle**, noms de clés compris.
- **La mémoire locale ne garde que l'emplacement des MP de stockage et les titres des DT qui ont une position**, par compte (cookie `md_user`), jamais le stockage. Seule exception : les copies locales, que l'utilisateur doit activer dans les options.
- **Aucune capture réelle dans le dépôt** : les tests utilisent des données inventées.
- Code et commits en anglais, interface et documentation en français.
- Commits au format Conventional Commits : `feat(profile): …`, `fix(inbox): …`, `docs: …`, `test: …`.
- À chaque changement de comportement : `@version`, `VERSION`, `package.json`, le changelog de l'en-tête et `CHANGELOG.md`.

## Pièges de HFR

- Au-delà de la dernière page, la boîte est vide et son pager nomme des pages qui n'existent pas.
- Les numéros du pager sont tantôt des liens `a.cHeader`, tantôt des `span` cryptés. La bibliothèque d'origine ne compte que les `.cHeader`.
- Déconnecté, HFR répond 200 avec un message d'erreur.
- La page d'un MP contient aussi un `#content_form`, vide : seul celui de `message.php` porte le document.
- Mots-clés du profil : 25 caractères au plus, coupés sans erreur. Une écriture efface ceux qui ne sont pas renvoyés, et HFR change l'ordre des mots dans un mot-clé.

## Ajouter un script

La table `NAMESPACES` décrit chaque clé de l'entrée 0.1 : scripts, libellé, champs connus. Un champ absent de la table est masqué dans l'export de structure.

Pour une vue lisible : une fonction pure `decode…`, testée, puis une entrée dans `VIEWS`.
