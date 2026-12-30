# Règles des nœuds et des liens

## Règles d’Anthill

### Tableau

- Un même tableau sert à organiser les idées et à les exécuter.
- Un nœud contient d’abord une idée. Il devient une tâche quand vous l’attribuez.
- Les anciens tableaux d’exécution sont convertis à l’ouverture. Leurs nœuds et leurs liens sont conservés.

### Nœuds et ports

- Le nombre d’entrées et de sorties est illimité. Chaque port possède un nom, une description et un type de valeur.
- Dans un flux horizontal, les entrées sont à gauche et les sorties à droite. Dans un flux vertical, elles sont respectivement en haut et en bas.
- Un port unique sans nom ne porte aucun libellé. S’il y en a plusieurs, ils sont numérotés, par exemple « Entrée 1 ».
- À la suppression d’un port, ses liens passent au port voisin. Les liens devenus identiques sont dédupliqués.
- Les ports dont le type est défini peuvent se relier s’ils ont le même type. Si l’un des ports n’a pas de type défini, le lien est autorisé.
- Chaque sortie d’une décision correspond à un résultat. Renommer la sortie renomme le résultat. Supprimer la sortie supprime les liens de ce résultat.
- Une approbation a deux sorties, approbation et refus. Si deux sorties nommées existent déjà, Anthill les utilise.

### Liens

- Vous contrôlez les deux extrémités et la poignée. Anthill calcule le reste du tracé.
- Si aucune carte ne gêne le passage, le lien forme une seule courbe en S quelle que soit la position de la poignée.
- Entre deux cartes, le lien passe au milieu de l’espace libre. Si un autre lien y passe déjà, Anthill le décale légèrement.
- La poignée détermine de quel côté de la carte passe le lien. Lorsque vous sélectionnez le lien, un trait pointillé passe par la poignée.
- La position de la poignée est enregistrée par rapport au milieu des deux extrémités. Quand vous déplacez un nœud, elle suit le déplacement et le lien recalcule son passage dans l’espace libre.
- Un lien qui revient en arrière décrit un détour aux angles arrondis.
- Au croisement de deux liens, le plus incliné franchit l’autre en demi-cercle. Lorsqu’un lien horizontal croise deux liens parallèles, il les franchit d’un seul pont. Au-delà de 250 liens, ces ponts sont masqués.
- Un lien qui rejoint directement un nœud interne à un groupe est tracé au-dessus du fond et de la barre de titre du groupe. Un petit cercle marque le passage de la bordure.
- La couleur des liens suit trois modes. Le mode automatique ajuste la couleur du thème pour atteindre un contraste d’au moins 4,5 avec le fond. Le mode couleurs des nœuds relie les couleurs des deux extrémités. Le mode couleur du thème reprend la couleur telle quelle.
- Si vous changez l’orientation du tableau, les poignées tournent avec lui. **Réorganiser** les efface.
- Un clic droit sur une poignée ou **Réorganiser** rétablit le tracé automatique. Un double-clic sur une poignée permet de modifier le nom du lien.

### Groupes

- Un groupe fonctionne comme un dossier. Le regroupement et la dissociation laissent les nœuds et liens internes en place.
- Faites glisser la barre de titre pour déplacer les nœuds du groupe. Vous pouvez aussi faire glisser des nœuds vers l’intérieur ou l’extérieur.
- Un groupe peut avoir des entrées et des sorties. Une fois replié, il se présente comme une seule carte.
- **Réorganiser** aligne en une seule rangée les nœuds individuels du groupe.

### Tableaux liés

- Un lien se présente comme un groupe qui pointe vers un autre tableau. L’original reste l’unique source de son contenu.
- Le contenu interne se modifie dans l’original. Dans le tableau courant, la sélection, le déplacement et le dépôt d’un lien s’appliquent au tableau lié dans son ensemble.
- Un tableau lié ne reçoit aucun port supplémentaire. Les liens entrants correspondent à toutes les premières étapes de l’original, et les liens sortants à toutes ses étapes finales.
- Si l’original s’agrandit, les nœuds voisins s’écartent. Leurs nouvelles positions sont enregistrées à la modification suivante.
- Anthill déplie jusqu’à six niveaux d’imbrication et 5 000 nœuds. Si un lien dépasse ces limites, il en indique la raison et le tableau ne peut pas s’exécuter.
- Si l’original utilise une autre orientation, son affichage adopte celle du tableau qui contient le lien. L’original reste intact.

### Épingles

- Les nœuds et groupes épinglés gardent leur place lorsque vous réorganisez le tableau, utilisez les flèches, faites glisser des éléments ou repliez et dépliez les voisins.
- Les autres nœuds s’écartent des éléments épinglés.
- La position épinglée est relative au groupe qui contient le nœud. Si vous déplacez le groupe, elle suit le groupe.
- Les épingles ne sont pas copiées quand vous dupliquez un groupe.

### Exécution

- L’onglet **Exécuter** s’ouvre sur un champ de texte. Décrivez le résultat attendu pour obtenir une proposition détaillant la tâche, le responsable et le modèle de chaque étape.
- **Affiner avec l’IA** reformule votre texte en objectifs et en conditions. L’IA pose jusqu’à trois questions pour obtenir les informations manquantes. Vous pouvez revenir au texte d’origine.
- Le tableau ne change qu’au moment où vous appliquez la proposition. Une seule annulation retire ensuite toutes les modifications de cette proposition.
- Sur un tableau sans flux relié, Anthill peut aussi créer les étapes. S’il existe déjà un flux, il configure les étapes existantes.
- Sélectionnez des nœuds en faisant glisser le pointeur, puis cliquez sur **Suggérer une structure** pour configurer uniquement ces nœuds.
- Anthill enregistre le texte saisi dans le tableau. Lors de l’exécution, toutes les étapes confiées à des agents le reçoivent comme objectif global.
- Une personne peut laisser un commentaire dans une étape qui lui demande une vérification. Ce commentaire devient le résultat de l’étape.
- Jusqu’à trois étapes d’agents indépendantes peuvent s’exécuter en parallèle.
- Toute personne connectée peut lancer et vérifier une exécution. Seul le propriétaire peut autoriser les commandes sur l’ordinateur.

- L’exécution suit le dessin du tableau. Les identifiants des nœuds et des liens correspondent, ce qui permet d’afficher la progression sur le même dessin.
- Anthill ajoute automatiquement le début et la fin, sauf si vous les avez dessinés vous-même.
- Si une étape du parcours d’exécution n’a pas de responsable, Anthill vous le signale d’abord dans **Exécuter**.
- Tous les liens qui divergent ou convergent aux ports d’un groupe font partie du parcours. Un lien raccordé directement à un groupe sans passer par un port correspond à toutes les premières étapes ou à toutes les étapes finales du groupe.
- Une étape qui reçoit plusieurs liens attend tous ceux qui peuvent encore l’atteindre.
- Un chemin de retour doit passer par une décision ou une approbation. Sinon, Anthill le signale avant de démarrer. La répétition est limitée à cinq passages par défaut. Vous pouvez modifier cette limite dans **Propriétés**.
- Une étape **Rédiger soi-même** transmet son texte à l’étape suivante. Anthill vous avertit avant de démarrer si ce texte est vide.
- Dès le lancement, les étapes confiées à des agents commencent.
- Les agents sont Codex, Claude Code et Grok. Les nœuds autrefois confiés à Antigravity sont conservés. Choisissez à nouveau un modèle avant l’exécution.
- Une note située sur le parcours est traversée sans action. Les idées et les notes sans connexion ne sont pas exécutées. Une étape attribuée s’exécute même sans lien.
- L’historique d’exécution exclut les passages privés provenant du texte d’origine, y compris ceux des tableaux liés.
- Dans un groupe qui se termine par une approbation, un lien sortant est suivi si l’étape est approuvée. Si le groupe se termine par une décision, le lien est suivi pour le résultat indiqué. Sans résultat explicite, il correspond à tous les résultats que les autres liens ne couvrent pas. S’il n’en reste aucun, il correspond au résultat de la première sortie.
- Le début et la fin d’un tableau lié deviennent des points de passage. Les tâches utilisent le dossier Mac du tableau qui contient le lien.

### Éditeurs invités

- Sur un tableau sans tâches, les éditeurs invités peuvent nommer et décrire les ports.
- Sur un tableau qui contient des tâches, ils ne peuvent modifier ni les ports, ni les groupes, ni les paramètres d’exécution.
- Ils ne peuvent ni ajouter ni retirer de liens vers des tableaux. Le titre et le contenu de l’original restent masqués.

### Liste des tableaux

- Un projet sert à regrouper des tableaux. Il peut exister sans dossier associé. Dissocier un projet conserve ses tableaux.
- Un tableau appartient à un seul projet à la fois. Les tableaux épinglés apparaissent en haut.
- La liste affiche jusqu’à 30 tableaux. Affichez la suite ou cherchez un tableau avec ⌘K. La recherche parcourt aussi le texte des nœuds.

## Emplacement du code

| Règle | Fichier |
|---|---|
| Ajout, nom, ordre et suppression des ports | `packages/web/src/portCommands.ts` |
| Ouverture des anciens tableaux | `packages/web/src/asBoard.ts` |
| Transformation d’une idée en tâche | `packages/web/src/work.ts` |
| Tracé des liens | `packages/web/src/branchCurve.ts` |
| Ponts et cercles de passage des bordures | `packages/web/src/wireHops.ts` |
| Sélection du modèle | `packages/web/src/modelChoice.ts` |
| Projets et recherche | `packages/server/src/shelf.ts`, `packages/web/src/shelf.ts` |
| Position, réorganisation et épingles | `packages/web/src/islands.ts` |
| Groupes | `packages/web/src/groupEdit.ts` |
| Dépliage des tableaux liés et filtrage des modifications à enregistrer | `packages/core/src/boardLinks.ts` |
| Lecture des tableaux liés et prévention des liens circulaires | `packages/server/src/board-links.ts`, `packages/web/src/boardLinks.ts` |
| Calcul du parcours d’exécution | `packages/core/src/runView.ts` |
| Modèles de tableaux | `packages/core/src/templates.ts` |
