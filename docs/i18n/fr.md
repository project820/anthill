# Anthill

[![English](../images/languages/en.svg)](../../README.md) [![한국어](../images/languages/ko.svg)](ko.md) [![日本語](../images/languages/ja.svg)](ja.md) [![简体中文](../images/languages/zh-Hans.svg)](zh-Hans.md) [![繁體中文](../images/languages/zh-Hant.svg)](zh-Hant.md) [![Español](../images/languages/es.svg)](es.md) ![Français](../images/languages/fr-on.svg)

**Un tableau blanc que vous dessinez à la voix et qui exécute les étapes tracées.** Reliez vos idées sous forme de nœuds. Codex, Claude Code et Grok suivent l’ordre que vous avez tracé. Anthill tourne sur votre Mac.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/fr/submarine-demo-dark.webp">
  <img src="../images/fr/submarine-demo-light.webp" alt="À la demande « Ajoute “Vérifier l’acompte” après “Vérifier le stock” », Submarine montre le nouveau nœud entre deux étapes, puis l’enregistre à la commande « Enregistre ».">
</picture>

*Cette démonstration utilise un dialogue préparé.*

[Dernière version 1.9.0](#dernière-version-190) · [Présentation](#présentation) · [Démarrage rapide](#démarrage-rapide) · [Submarine](#submarine) · [Suivre un tableau avec une discussion](#suivre-un-tableau-avec-une-discussion) · [Exécution sur un autre Mac](#exécuter-un-tableau-sur-un-autre-mac) · [Installation et démarrage](#installation-et-démarrage) · [Se connecter](#se-connecter)

## Dernière version 1.9.0
<!-- section: 최신 릴리스 1.9.0 -->

Dans une discussion avec Codex, Claude Code ou Grok, l’agent peut dessiner un schéma dans Anthill et en parler avec vous pendant que vous consultez le même tableau. Pour exécuter une commande sur l’ordinateur, le propriétaire confirme son identité avec son empreinte ou son téléphone.

![Écran Croquis des discussions. La liste de gauche regroupe les croquis par discussion. La barre du haut permet de changer de page ou de conserver un croquis.](../images/fr/v1.9.0-sketchbook.jpg)

- **La discussion vous propose un schéma.** Si plusieurs branches ou étapes s’entrecroisent, l’agent peut les dessiner dans Anthill. Les croquis d’une même discussion sont regroupés.
- **La discussion réagit quand vous modifiez le tableau.** Si vous changez un lien ou une étape, l’agent explique ce que cela signifie et vous demande si vous voulez continuer.
- **Confirmez votre identité à chaque approbation de commande.** Utilisez Touch ID sur Mac ou une clé d’accès sur votre téléphone.
- **Connectez les agents en un clic.** Enregistrez les outils et la compétence ensemble pour Codex, Claude Code et Grok Build. Dans le terminal, utilisez `anthill setup`.
- **Mettez aussi à jour les autres Mac qui exécutent vos tableaux.** Les versions antérieures ne peuvent pas afficher la fenêtre Touch ID.

[Notes complètes de la version 1.9.0](fr/releases/v1.9.0.md) · [Toutes les versions](https://github.com/project820/anthill/releases)

## Présentation
<!-- section: 제품 소개 -->

### Modifier le tableau à la voix et au pointeur
<!-- section: 말하고 가리켜 보드를 고친다 -->

Activez **Submarine** et dites « Ajoute “Vérifier l’acompte” après “Vérifier le stock” ». Pour désigner un nœud, pointez-le et dites « ici ». Vérifiez l’aperçu, puis dites « Enregistre » ou cliquez sur **Confirmer**.

![Aperçu dans l’application après l’ajout du nœud Vérifier l’acompte avec Submarine. Les boutons Annuler et Confirmer se trouvent en bas.](../../packages/web/src/intro/fr/submarine.webp)

*Capture de l’application avec un tableau et des réponses préparés pour la démonstration.*

### Exécuter les étapes dans l’ordre du tableau
<!-- section: 그린 순서대로 실행한다 -->

Créez et reliez des nœuds de travail avec Tab et Entrée. Décrivez le résultat attendu pour que l’IA propose des étapes et des responsables. Vous pouvez attribuer chaque étape à un agent ou à une personne.

Anthill suit les liens d’exécution du tableau et attend une décision à chaque étape d’approbation. Les commandes sur l’ordinateur s’exécutent lorsque le propriétaire confirme son identité et les approuve.

![Après la rédaction d’une présentation de librairie, l’étape de relecture attend une approbation.](../../packages/web/src/intro/fr/run.webp)

### Consulter le même schéma que l’agent
<!-- section: 대화와 같은 그림을 본다 -->

Si un schéma aide à comprendre une discussion avec Codex, Claude Code ou Grok, l’agent peut le dessiner sur un tableau. Si vous changez un lien, il explique ce que cela signifie et vous demande quoi faire ensuite. Voir [Suivre un tableau avec une discussion](#suivre-un-tableau-avec-une-discussion).

### Déclencher une exécution automatiquement
<!-- section: 정한 때에 알아서 실행한다 -->

Choisissez un déclencheur et un tableau pour lancer l’exécution en votre absence. Si une approbation est nécessaire, Anthill suspend l’exécution et vous prévient sur votre téléphone et votre Mac. Voir [Automatisations](#automatisations).

![Six automatisations affichées chacune sur une ligne, du déclencheur au résultat en passant par le tableau. Les couleurs et les icônes distinguent les résultats en attente d’approbation, en échec, en cours et terminés.](../images/fr/automation.webp)

*Capture de l’application avec un tableau et des réponses préparés pour la démonstration.*

### Choisir les livrables et l’apparence du tableau
<!-- section: 결과물과 보드 모양을 고른다 -->

Choisissez le type de livrable pour chaque étape.

- **Rédigez des textes et créez des tableaux de données.** Les tableaux s’exportent vers Excel.
- **Créez des présentations et des pages web.** Exportez les présentations en PPT et les pages web en HTML.
- **Créez des images et des cartes.** Vous pouvez aussi créer des vidéos.

Dans **Style**, choisissez le thème et le style du tableau. Vous pouvez aussi modifier la forme des nœuds et l’apparence des liens.

<img src="../../packages/web/src/skins/fr/blueprint.jpg" width="280" alt="Style Plan technique"> <img src="../../packages/web/src/skins/fr/editorial.jpg" width="280" alt="Style Éditorial">

## Démarrage rapide
<!-- section: 빠른 시작 -->

Vous pouvez modifier la **Langue de l’application** depuis l’écran de connexion ou la fenêtre **Nouveau tableau**. Au premier accès, Anthill suit la langue préférée du navigateur. Il utilise l’anglais si cette langue n’est pas prise en charge. Les navigateurs utilisés avant cette mise à jour conservent le coréen. Si aucun tableau n’existe encore, la fenêtre **Nouveau tableau** s’ouvre après la connexion.

Depuis un tableau, ouvrez **Paramètres → Affichage et langue → Langue de l’application**. Cet onglet s’ouvre en premier dans les paramètres. Le coréen, l’anglais, le japonais, le chinois simplifié et traditionnel, l’espagnol et le français sont disponibles. Vos tableaux et les textes en cours de rédaction sont conservés lorsque vous changez de langue.

Il vous faut macOS et Node 22.13 ou ultérieur. Récupérez le dépôt avec `git clone https://github.com/project820/anthill.git` et ouvrez sa racine avec `cd anthill`. Vous pouvez aussi télécharger le dépôt depuis GitHub et ouvrir le dossier extrait. Exécutez ces commandes à la racine.

```sh
npm install
npm run build
bin/aflow-deploy
```

[Ouvrez Anthill sur le Mac qui l’héberge](http://127.0.0.1:4848/). Le service démarre automatiquement à l’ouverture de votre session macOS. À la première ouverture, Anthill affiche son [écran de connexion](#se-connecter). La [présentation de l’application](http://127.0.0.1:4848/intro.html) est disponible après l’installation. Pour un lancement depuis le terminal, voir [Installation et démarrage](#installation-et-démarrage).

Pour utiliser l’IA, installez et connectez au moins un des trois outils, Codex, Claude Code ou Grok. Pour **Submarine**, connectez-vous à Claude Code. Les moteurs de production d’images et de vidéos ont leurs propres prérequis. Voir [Connexion des agents](#connexion-des-agents).

## Submarine
<!-- section: 서브마린 -->

Cliquez sur **Submarine** au-dessus du tableau. Le micro se met aussitôt à l’écoute. À la première activation, Anthill indique quelles données seront envoyées et à qui. Il vous demande ensuite votre accord.

| Action | Manipulation |
|---|---|
| Modifier | Dites ce qu’il faut faire et à quel endroit. Vous pouvez ajouter, supprimer, déplacer ou aligner des nœuds et des liens, ainsi que modifier les titres et le texte. |
| Pointer | Le pointeur devient une baguette. Cliquez sur le nœud, entourez-le ou agitez le pointeur dessus en disant « ici ». |
| Appliquer | Vérifiez l’aperçu, puis dites « Enregistre ». Vous pouvez aussi cliquer sur **Confirmer**. |
| Annuler une proposition | Dites « Annule » ou cliquez sur **Annuler**. |
| Annuler la dernière modification | Dites « Annule la dernière modification » ou utilisez **Annuler la dernière modification**. |
| Arrêter | Espace interrompt l’action et coupe le micro. « Arrête » interrompt l’action pendant que le micro continue d’écouter. |
| Saisir au clavier | Écrivez dans le champ de l’onglet **IA** à droite. |
| Retirer votre consentement | Utilisez **Retirer le consentement** dans l’onglet **IA**. Submarine se désactive. |

| Données | Destination |
|---|---|
| Voix | Le Mac qui héberge Anthill la transcrit localement. L’audio reste sur ce Mac pour la reconnaissance. |
| Texte du tableau, liens, disposition, éléments pointés et échanges récents avec Submarine et l’IA | Après votre accord, Anthill les envoie à Claude Sonnet 5.6 chez Anthropic via le compte Claude Code connecté sur ce Mac, avec la configuration par défaut. |
| Échanges avec Submarine | Ils restent visibles dans l’onglet **IA**. Si vous interrogez ensuite l’IA de cet onglet, ces échanges peuvent figurer dans le contexte récent envoyé à son modèle. |
| Contenu des groupes repliés et échanges antérieurs au repli | Submarine les exclut des prochains envois. Les données déjà envoyées restent chez le destinataire. Une demande directe à l’onglet **IA** inclut le contenu replié. |

**Préparer la saisie vocale.** Il faut macOS 26 ou ultérieur, les outils en ligne de commande de Xcode et le modèle de reconnaissance macOS de la région choisie sur le Mac qui héberge Anthill. Dans **Paramètres → Affichage et langue → Saisie vocale**, choisissez une région ou sélectionnez **Comme l’application**. Un choix de région explicite reste en place quand vous changez la langue de l’interface. Par exemple, vous pouvez garder les réponses de Submarine en français tout en lui parlant espagnol.

| Langue du modèle | Région de reconnaissance |
|---|---|
| Coréen | `ko-KR` |
| Anglais | `en-US` |
| Japonais | `ja-JP` |
| Chinois simplifié | `zh-CN` |
| Chinois traditionnel | `zh-TW` ou `zh-HK` |
| Espagnol | `es-ES` |
| Français | `fr-FR` |

Anthill vérifie le modèle de la région active sur le Mac serveur, même si le tableau s’exécute sur un autre Mac. Si le modèle manque, le [propriétaire](#se-connecter) ouvre **Options d’installation** dans **Nouveau tableau** ou dans **Paramètres → Affichage et langue**. Il vérifie le Mac et la région, puis confirme avec **Installer**. Changer de langue vérifie le modèle disponible. Vous pouvez utiliser directement un modèle déjà installé. L’installation est indisponible lorsque le partage est activé.

L’autorisation d’installer un modèle, l’accès du navigateur au micro, le consentement à l’envoi à l’IA et l’application d’une modification se confirment séparément. Si le micro est bloqué, vérifiez les permissions du site et **Réglages Système → Confidentialité et sécurité → Microphone** sur le Mac qui écoute.

Si l’installation est en cours, refusée ou impossible, saisissez votre demande dans l’onglet **IA**. Anthill indique la cause du blocage. La transcription vocale utilise le modèle de la région choisie sur le Mac serveur.

**Si la limite de réservation est atteinte.** macOS fixe cette limite. Elle était de 5 réservations sur le Mac de référence. Si **Réservation Anthill à libérer** apparaît, choisissez un modèle et cliquez sur **Vérifier la réservation**. Vérifiez le Mac et le modèle, puis cliquez sur **Libérer la réservation**. Seul le [propriétaire](#se-connecter) peut libérer la réservation. Anthill propose uniquement les réservations qu’il a lui-même obtenues depuis le dernier démarrage du serveur.

Libérer une réservation nécessite un accord explicite et peut imposer un nouveau téléchargement plus tard. L’installation du modèle souhaité demande une confirmation distincte.

L’inventaire macOS indique la disponibilité technique du modèle. La qualité de transcription dépend de la région, de l’accent et du micro. Un essai en conditions réelles reste à faire pour chaque région. Northpole est facultatif et réservé à la finalisation des énoncés en coréen.

**Accès et portée.** Submarine est disponible sur les tableaux privés. Pendant qu’il est actif, les conversations Codex ou Claude Code ont un accès en lecture seule à ce tableau. Lancez les exécutions, assignez les agents, créez les groupes et personnalisez les couleurs et les formes directement dans l’interface.

**Désactiver Submarine.** Démarrez le serveur avec `AFLOW_SUBMARINE=0`. En lancement automatique, ajoutez cette valeur à `EnvironmentVariables` dans `~/Library/LaunchAgents/com.local.agentic-flow.plist`. Exécutez ensuite `launchctl bootout gui/$(id -u)/com.local.agentic-flow`, puis `bin/aflow-deploy`. Les autres variables du tableau de configuration se règlent de la même façon.

## Concevoir et exécuter sur un même tableau
<!-- section: 보드 하나로 생각하고 실행하기 -->

Ouvrez **Nouveau tableau**, saisissez un sujet et démarrez sur un tableau vierge ou depuis un modèle. Reliez vos idées et exécutez directement les étapes que vous avez dessinées.

| Action | Manipulation |
|---|---|
| Ajouter un nœud | Tab crée le nœud suivant. Entrée crée un nœud au même niveau. Un double-clic dans le vide crée un nœud à cet endroit. |
| Ajouter une entrée ou une sortie | Sélectionnez un nœud, puis cliquez sur **Ajouter une entrée** ou **Ajouter une sortie** et donnez un nom au port. Double-cliquez sur le nom pour le modifier. |
| Définir une entrée ou une sortie | Dans **Propriétés**, ouvrez la section des entrées ou des sorties. Indiquez le nom, la description et le type de valeur. Glissez les ports pour les réordonner. À la suppression d’un port, ses liens passent au port voisin. |
| Nommer un lien | Double-cliquez sur le lien pour ouvrir **Nom** et **Signification**. Vous pouvez aussi le sélectionner et appuyer sur F2, ou choisir **Nommer le lien** dans le menu contextuel. Enregistrez avec Entrée ou en cliquant en dehors. Échap annule la saisie. La signification est visible par les personnes et l’IA. |
| Modifier un lien | Faites glisser ses extrémités vers les nouveaux points de raccordement. Faites glisser sa poignée vers l’espace entre nœuds à utiliser. Un clic droit sur la poignée rétablit le tracé automatique. Le menu du lien propose aussi **Rétablir le tracé automatique** après un ajustement manuel. |
| Grouper | Sélectionnez plusieurs nœuds en faisant glisser le bouton gauche de la souris, puis appuyez sur ⌘G. Un groupe peut aussi avoir des entrées et des sorties. |
| Épingler une position | Cliquez sur l’épingle du nœud ou du groupe. La réorganisation et l’ajout de voisins conservent la position. Déplacer un groupe déplace aussi ses nœuds épinglés. |
| Réorganiser | **Réorganiser** (⌘L) aligne le dessin sélectionné ou le tableau entier. |
| Développer une idée | Dans l’onglet **IA**, développez, évaluez ou précisez votre sélection. Pour un texte long, utilisez **Dessiner** pour voir ensemble le texte original et sa structure. |
| Exécuter | Dans **Exécuter**, décrivez le résultat et cliquez sur **Planifier**. Vous pouvez aussi assigner vous-même chaque étape puis cliquer sur **Exécuter**. Anthill ajoute automatiquement le début et la fin. |

Le clic droit ouvre le menu de l’élément pointé. Le menu d’un lien propose **Confirmé** (trait plein), **Provisoire** (tirets) et **Référence** (pointillés). Pour déplacer la vue, maintenez le bouton de la molette en faisant glisser la souris.

Anthill vous avertit avant d’enregistrer si quelqu’un a modifié le même champ entre-temps. **Ajouter un commentaire** ouvre un espace distinct. Dans **Propriétés**, vous pouvez aussi modifier le **Nom du lien** et sa condition. Pour un lien qui sort d’une étape d’approbation, **En cas d’approbation** et **En cas de refus** sont les libellés affichés. Les valeurs enregistrées restent inchangées.

Les anciens tableaux d’exécution s’ouvrent dans le même éditeur avec leurs nœuds et liens. Voir [les règles des nœuds et des liens](fr/node-model.md).

Une question posée depuis une sélection enregistre l’élément et sa révision. Pour un lien, les deux extrémités sont aussi enregistrées. L’épingle fixe le sujet de la conversation. Le modèle reçoit également le contexte du tableau et les échanges récents.

L’élément épinglé reste le sujet lorsque vous pointez ailleurs. **Utiliser la sélection actuelle** change le sujet et **Dissocier** le libère. **Sélectionner à nouveau** revient à la cible d’une réponse précédente.

Dans **Propriétés**, ouvrez **Consigner une question ou une décision**. Une question ajoutée s’affiche à gauche. Si une preuve liée à la décision change, vous pouvez revoir la décision. L’approbation d’une exécution passe par l’onglet **Exécuter**.

Le fond suit par défaut le mode clair ou sombre du bureau. Les couleurs et thèmes choisis sont conservés. Pour revenir au réglage automatique, cliquez dans le vide, puis ouvrez **Style → Thème → Suivre le système**.

`npm run lab` lance un tableau de développement isolé sur le port 4957, avec des données fictives. `npm start` ouvre les tableaux privés sur ce Mac.

## Automatisations
<!-- section: 자동화 -->

Ouvrez **Automatisations** dans la liste à gauche. Pour présélectionner le tableau actif, ouvrez **Exécuter** dans le tableau et cliquez sur **Automatiser ce tableau**.

| Déclencheur | Comportement |
|---|---|
| À l’heure prévue | Choisissez tous les jours, les jours ouvrés, certains jours, chaque mois, chaque heure, toutes les quelques minutes ou une seule fois. Anthill affiche la prochaine exécution. |
| À l’arrivée d’un fichier dans un dossier | Anthill transmet les nouveaux fichiers arrivés après l’activation. Un fichier est prêt après 10 secondes sans changement. Les fichiers existants, masqués ou en cours de téléchargement sont ignorés. Un fichier initialement vide compte comme nouveau quand il reçoit du contenu. Seul le [propriétaire](#se-connecter) peut choisir le dossier. |
| À la fin d’un autre tableau | Anthill transmet le résultat de l’exécution la plus récemment terminée du tableau précédent. Un tableau précédent terminé avec l’état **Ignorée** ne déclenche rien. Les déclenchements en boucle sont interdits. |

Un nœud de décision suit la branche qui correspond à sa condition. Si cette branche ne contient aucun travail, le résultat porte l’état **Ignorée**.

La vue en flux relie sur une ligne le déclencheur, le tableau et son résultat. La vue en liste présente la prochaine échéance et les huit derniers résultats. Le choix de vue est mémorisé sur chaque appareil.

| État | Signification |
|---|---|
| En cours | Un point bleu pulse et le numéro de l’étape s’affiche. |
| En attente d’approbation | Une personne doit intervenir. Cliquez sur **Examiner** pour consulter la demande, puis choisissez **Approuver** ou **Refuser**. |
| Échec | La cause est affichée. Après correction, **Relancer** réutilise les fichiers reçus ou le résultat du tableau précédent. |
| Terminée | L’exécution est allée jusqu’au bout. |
| Ignorée | Il n’y avait rien à faire ou une exécution précédente était encore en cours. |
| Arrêtée | Une personne a arrêté l’exécution. |

- **Échéances manquées.** Après un arrêt ou une veille du Mac, Anthill effectue un seul rattrapage. Même si plusieurs échéances ont été manquées, il note la dernière.
- **Chevauchement.** Si l’automatisation d’un tableau tourne encore, l’échéance suivante est ignorée et le motif est consigné. Les nouveaux fichiers sont mis en attente et transmis par lots de 20 au maximum. Pour traiter à nouveau un fichier déjà pris en compte, déposez-le sous un autre nom.
- **Fichiers arrivés pendant une interruption.** Après le réveil du Mac ou le redémarrage d’Anthill, le délai de 10 secondes repart de zéro pour éviter de transmettre un fichier inachevé.
- **Reprise d’une exécution.** Après un arrêt d’Anthill, une étape IA reprend depuis le début. Si la même étape IA est interrompue deux fois, Anthill s’arrête et indique pourquoi. Pour une commande interrompue, il vous demande de vérifier son résultat avant de poursuivre.
- **Limite des déclenchements en chaîne.** Après 20 démarrages en 1 heure déclenchés par des fichiers ou des tableaux, l’automatisation se désactive et vous avertit. Les lancements manuels sont exclus. La limite évite notamment les boucles si le tableau écrit dans le dossier qu’il surveille.
- **Suppression.** La suppression retire aussi ses autorisations préalables. L’exécution en cours continue. Pour l’interrompre, ouvrez son tableau.

La **Langue de sortie** est enregistrée dans chaque automatisation. Elle suit la langue de l’application à la création, sauf si vous choisissez une autre langue. Les automatisations plus anciennes sans langue enregistrée gardent le coréen. Un changement dans les paramètres de l’application ne modifie ni les heures ni la langue des exécutions programmées. Modifier la langue de l’automatisation s’applique aux prochains lancements. Une exécution déjà lancée garde sa langue, même après reprise.

Les commandes peuvent recevoir les fichiers surveillés. Les copies conservent le contenu reçu, même si les originaux changent ensuite.

| Valeurs utilisables dans une commande | Contenu |
|---|---|
| `{{inputs.file}}`, `{{inputs.files}}` | Chemins des copies au moment de la réception. Modifier ou déplacer les copies laisse les originaux intacts. |
| `{{inputs.original}}`, `{{inputs.originals}}` | Chemins des originaux. Utilisez-les pour déplacer les fichiers traités vers un autre dossier. |

### Autoriser à l’avance
<!-- section: 미리 허용 -->

Les étapes d’approbation et de commande demandent une décision, y compris pendant une exécution automatique. Dépliez l’automatisation et ouvrez **Étapes à approuver**. Pour chaque étape choisie, cliquez sur **Préautoriser**. Examinez la commande, le dossier de travail, les fichiers contrôlés et les actions suivantes. Seul le [propriétaire](#se-connecter) peut préautoriser ces étapes. Il doit [confirmer son identité](#appareils-dapprobation) à chaque fois.

Les commandes déjà autorisées via **Toujours autoriser cette commande** dans le tableau passent aussi dans l’automatisation.

Une autorisation préalable ne vaut que pour le contenu examiné dans cette automatisation. Les étapes qui envoient des données à l’extérieur portent une indication distincte.

- Modifier la commande, le script ou le dossier annule l’autorisation. Pour une étape d’approbation, changer la suite jusqu’à la prochaine étape d’approbation annule aussi l’autorisation. Le chemin suivi après un refus est exclu de cette vérification.
- Anthill indique l’élément modifié. Rétablir le contenu autorisé rétablit l’autorisation. **Retirer l’autorisation précédente** impose une nouvelle demande, même après rétablissement.
- Modifier les valeurs d’entrée, le type de déclencheur, le dossier surveillé ou le tableau surveillé annule toutes les autorisations préalables de l’automatisation. Cela vaut aussi pour les exécutions en cours. Si seuls l’heure ou le rythme de répétition changent, les autorisations restent valables.
- Si un invité approuve un résultat pendant une exécution, Anthill demande de nouveau l’accord du propriétaire, même pour les étapes préautorisées.
- Les commandes dont le code exécuté ou le nom des options change à chaque fois exigent une approbation au moment de l’exécution.
- Une valeur substituée qui commence par `-` ou désigne un fichier sous la forme `@nom` redéclenche une demande même après autorisation.

La vérification couvre le programme et le script exécutés. Les changements dans les autres fichiers chargés par le script échappent à ce contrôle.

### Recevoir des notifications
<!-- section: 알림 받기 -->

Dans **Automatisations → Notifications**, activez **Notifications sur cet appareil**. Autorisez les notifications dans le navigateur. Vous recevrez les demandes d’approbation et les signalements de problème. Activez les notifications de fin séparément pour chaque automatisation.

Ouvrir une notification déplie l’automatisation concernée. En cas de coupure réseau, Anthill réessaie pendant quatre heures. Il remplace les notifications anciennes par la nouvelle et écarte celles dont le problème est résolu ou le tableau supprimé.

| Appareil | Configuration |
|---|---|
| Mac qui héberge Anthill | Ouvrez Anthill dans un navigateur compatible comme Safari, Chrome ou Firefox, puis activez les notifications. |
| iPhone ou iPad | iOS 16.4 ou ultérieur est requis. Dans Safari, choisissez **Partager → Sur l’écran d’accueil**. Ouvrez Anthill depuis l’écran d’accueil pour activer les notifications. |
| Autre appareil | Ouvrez l’adresse HTTPS configurée avec Tailscale, puis activez les notifications sur cet appareil. |

Chaque inscription utilise la langue choisie sur l’appareil pour les messages de notification. Le nom du tableau reste tel qu’il a été saisi. Le choix de langue des notifications est indépendant de la langue des livrables.

Les notifications transitent par les services d’Apple, Google, Mozilla ou Microsoft. Le nom et l’état du tableau sont chiffrés sur le Mac serveur et déchiffrés sur l’appareil destinataire.

## Exécuter un tableau sur un autre Mac
<!-- section: 다른 Mac에서 보드 실행하기 -->

Mettez à jour Anthill sur le Mac chargé de l’exécution avant de lancer une automatisation ou de choisir une autre langue que le coréen. Les versions antérieures peuvent terminer les tâches en cours et accepter les exécutions manuelles en coréen. Pour utiliser ce Mac comme [appareil d’approbation](#appareils-dapprobation), il faut la version 1.9.0 ou une version ultérieure.

Tous les tableaux restent sur le Mac serveur. Pour chaque tableau, choisissez le Mac qui l’exécute. Un serveur toujours allumé exécute les tableaux qui lui sont confiés même quand votre portable est fermé. Confiez au portable les tableaux qui utilisent ses dossiers ou ses comptes IA. Tant qu’aucun autre Mac n’est ajouté, le serveur exécute tous les tableaux.

### Rendre le serveur accessible à un autre Mac
<!-- section: 서버를 다른 Mac에서 열리게 하기 -->

Installez [Tailscale](https://tailscale.com) sur les deux Mac et connectez-les au même tailnet. Sur le Mac serveur, procédez dans cet ordre.

1. Exécutez `tailscale serve --bg --https=4848 http://127.0.0.1:4848`. Si la commande `tailscale` est introuvable, remplacez-la par `/Applications/Tailscale.app/Contents/MacOS/Tailscale`. N’utilisez pas `funnel`, qui expose le serveur à Internet.
2. Renseignez l’adresse HTTPS du serveur dans `AFLOW_TAILNET_ORIGIN`, au format `https://nom.ts.net:4848`.
3. Pour limiter l’accès, renseignez `AFLOW_TAILNET_USERS` avec les adresses e-mail de connexion Tailscale autorisées, séparées par des virgules. Seuls les appareils de ces personnes pourront ouvrir Anthill. Si la variable est absente, toute personne connectée au même tailnet peut accéder aux tableaux personnels. Consultez les [règles d’accès](#se-connecter) pour les comptes Google et les invitations.

Pour un serveur lancé automatiquement, ajoutez ces variables comme indiqué dans [Désactiver Submarine](#submarine).

### Ajouter un Mac
<!-- section: Mac 추가하기 -->

Connectez-vous en tant que [propriétaire](#se-connecter). Les deux Mac doivent utiliser le compte Tailscale du propriétaire. Ajoutez uniquement vos propres Mac, car chacun reçoit chaque jour une copie de tous les tableaux et fichiers du serveur.

1. Téléchargez Anthill sur le Mac à ajouter.
2. Sur le serveur, ouvrez **Paramètres → Connexions → Mac d’exécution**, puis cliquez sur **Ajouter un Mac**. Sur le nouveau Mac, ouvrez le dossier téléchargé dans le terminal et collez la commande affichée. Elle installe les fichiers nécessaires et connecte le Mac.

Une fois connecté, le Mac apparaît sur le schéma sous son nom d’ordinateur. Renommez-le depuis le même écran si nécessaire. Le service démarre à chaque ouverture de session macOS. Ouvrez les tableaux à l’adresse du serveur. Le Mac d’exécution n’a pas d’interface séparée.

| Commande | Effet |
|---|---|
| `bin/aflow-machine join <adresse-du-serveur>` | Connecte le Mac et configure son démarrage automatique. Sur un Mac déjà connecté, remplace la version installée. Ajoutez `--new` pour l’inscrire comme nouveau Mac. |
| `bin/aflow-machine status` | Affiche l’état du service et son journal récent. |
| `bin/aflow-machine leave` | Arrête le service et supprime la connexion locale. Le dossier de données reste en place. Pour retirer le Mac de la liste, cliquez sur **Retirer** dans les paramètres du serveur. |

Les Mac consacrés à l’exécution ne se mettent pas à jour automatiquement. Après une mise à jour du serveur, récupérez la nouvelle version du dépôt sur chaque Mac d’exécution, lancez `npm install`, puis relancez `bin/aflow-machine join <adresse-du-serveur>`.

### Choisir où exécuter un tableau
<!-- section: 실행할 곳 고르기 -->

Après l’ajout d’un autre Mac, le [propriétaire](#se-connecter) voit **Exécuter sur** dans l’onglet **Exécuter** du tableau. Sans autre Mac, le serveur exécute le tableau. Attendez la fin de l’exécution avant de changer de Mac.

- **Modèles, compétences et commandes.** Anthill utilise les modèles et compétences disponibles sur le Mac choisi. Les commandes s’y exécutent également.
- **Dossier lié.** Un tableau lié à un dossier s’exécute sur le Mac qui détient ce dossier. Dans **Connecter un dossier du Mac**, choisissez d’abord **Mac où se trouve le dossier**.
- **Automatisation déclenchée par un dossier.** Anthill surveille le dossier sur le Mac choisi. Si vous changez de Mac, l’automatisation se désactive et en indique la raison. Sélectionnez à nouveau le dossier sur le Mac de destination.
- **Ordinateur d’exécution.** La liste à gauche indique l’ordinateur assigné par une icône de portable, de bureau ou de nuage. Pour un autre Mac, elle affiche aussi son nom et indique s’il est hors ligne. L’écran **Automatisations** affiche également le Mac assigné et son état.
- **Ordinateur de stockage.** L’ordinateur qui héberge les tableaux s’affiche en bas à gauche.

### En cas de déconnexion ou d’arrêt
<!-- section: 연결이 끊기거나 꺼지면 -->

| Situation | Comportement |
|---|---|
| Le Mac d’exécution perd la connexion au serveur en cours de tâche. | Le Mac poursuit le travail. Dès la reconnexion, il transmet les résultats au serveur. |
| Le Mac d’exécution est éteint à l’heure prévue. | L’exécution affiche **En attente de démarrage**. Elle démarre une seule fois quand le Mac revient en ligne. Les tableaux qui tournent sur le serveur s’exécutent à l’heure prévue. |
| Le Mac d’exécution s’éteint pendant une tâche. | Anthill reprend après le redémarrage. L’étape IA repart du début. Pour une commande interrompue, Anthill vous demande de confirmer son résultat avant de poursuivre, sans relancer la commande. |
| Vous arrêtez une exécution confiée à un Mac éteint. | L’exécution affiche **Arrêt en cours** jusqu’à la reconnexion du Mac. Une exécution pas encore commencée s’arrête immédiatement. |
| Vous lancez ou approuvez une exécution sur un Mac éteint. | Anthill refuse l’action et en indique la raison. |
| Vous retirez un Mac depuis les paramètres. | Ses exécutions en cours échouent et les dossiers sont dissociés. Le serveur reprend les tableaux. Si le Mac est hors ligne au moment de son retrait, il peut poursuivre l’étape commencée jusqu’à sa reconnexion. |

**Avant de remettre une ancienne copie des données sur un Mac d’exécution, retirez ce Mac des paramètres du serveur.** Une restauration pendant qu’il exécute un tableau peut répéter une commande externe déjà envoyée.

Après un redémarrage du Mac, Anthill se lance à l’ouverture de session. Si FileVault est activé, quelqu’un doit ouvrir la session après chaque redémarrage.

### Sauvegarder et restaurer
<!-- section: 백업과 되살리기 -->

Une fois par jour, chaque Mac ajouté copie les tableaux et fichiers du serveur vers `~/.local/share/agentic-flow-machine/data/backup`. Le Mac conserve les 14 derniers jours de tableaux dans des dossiers datés. Les fichiers joints et les images sont stockés à côté, dans les dossiers communs `files` et `images`.

La restauration nécessite le dossier daté ainsi que `files` et `images`. Gardez-les ensemble. Si le nombre de tableaux tombe en dessous de la moitié de celui de la sauvegarde précédente, Anthill conserve les anciennes sauvegardes. Cette sauvegarde quotidienne nécessite au moins un Mac ajouté.

```sh
bin/aflow-restore <dossier-daté-de-la-sauvegarde> <nouveau-dossier-de-données>
```

Remplacez les deux éléments entre chevrons par vos chemins. Si un chemin contient des espaces, placez-le entre guillemets.

- **Données restaurées.** La commande écrit dans un nouveau dossier et préserve les données d’origine. Arrêtez l’instance en cours, puis redémarrez Anthill en indiquant le nouveau dossier dans `AFLOW_DATA`.
- **Exécutions.** Les exécutions en cours ou en attente au moment de la sauvegarde sont annulées pour éviter de répéter des opérations.
- **Automatisations.** Elles sont toutes désactivées par défaut. Ajoutez `--keep-automations` pour garder actives celles déclenchées par un horaire ou la fin d’un tableau. Les échéances manquées sont ignorées. Les automatisations déclenchées par un dossier restent désactivées.
- **Notifications.** Réactivez-les sur chaque appareil.
- Réinscrivez le Mac qui conserve les tableaux comme [appareil d’approbation](#appareils-dapprobation). Les autres Mac et les téléphones restent inscrits.

## Prendre en main Anthill
<!-- section: 처음 쓸 때 -->

Ouvrez l’aide avec **?** en haut à droite ou **Tutoriel** dans **Nouveau tableau**.

| Rubrique | Fonction |
|---|---|
| Poser une question | Décrivez ce que vous voulez faire. L’IA indique où et comment procéder. Elle signale les fonctions indisponibles et propose l’option la plus proche. Elle utilise le modèle choisi dans **Paramètres → Modèles → Mon modèle**. Elle reçoit votre question, les échanges précédents et le guide, sans le contenu du tableau. |
| Tutoriel | Un tableau d’exercice permet d’ajouter et de nommer des nœuds, de composer des étapes, de les exécuter, de les approuver, d’annoter et de consulter l’historique. Choisissez votre point de départ. Le tutoriel utilise des exemples préparés et fonctionne sans appel à l’IA. |
| Ce que vous pouvez faire | Retrouvez les fonctions principales et leur emplacement. |
| Raccourcis | Consultez les gestes à la souris et les commandes clavier. |
| Vérifier les connexions | Anthill vérifie l’installation et la connexion de Codex, Claude Code, Grok et OpenCodex sur ce Mac. Un seul des trois premiers suffit. OpenCodex est facultatif. Anthill affiche les commandes à copier si une étape manque. **Enregistrer** ajoute le MCP Anthill et la compétence aux paramètres utilisateur de Codex, Claude Code et Grok Build. Les réglages ajoutés manuellement sont conservés. Si le partage est actif, une clé d’invitation est requise et Anthill affiche la commande à exécuter dans le terminal. |

Les éditeurs invités voient uniquement **Ce que vous pouvez faire** et **Raccourcis**.

Après vous être connecté, choisissez la langue dans **Nouveau tableau** même si aucun tableau n’existe encore. Lorsque vous cliquez sur **Paramètres**, le premier onglet, **Affichage et langue**, s’ouvre directement. Choisissez **Langue de l’application** pour changer la langue immédiatement.

À la première visite, Anthill choisit une langue compatible dans les préférences du navigateur. Il choisit l’anglais si aucune ne convient. Un navigateur qui a déjà servi avant l’ajout du réglage conserve le coréen jusqu’à votre premier choix. Le navigateur mémorise séparément la langue de l’application et la **Saisie vocale**.

La langue de l’application sert de langue par défaut aux réponses de l’IA, aux nouveaux noms de nœuds proposés et aux livrables lancés manuellement. Pour une demande manuelle, précisez la langue du résultat ou le nom exact à conserver si nécessaire. Changer la langue de l’interface préserve les textes que vous avez saisis et les décisions d’approbation enregistrées. Les horaires et la **Langue de sortie** des automatisations restent ceux enregistrés pour chacune.

Pour supprimer un tableau, cliquez sur **⋯ → Supprimer le tableau** dans la liste à gauche. L’action supprime aussi ses nœuds, ses annotations, ses conversations et son historique d’exécution. Anthill demande une confirmation, car cette suppression est irréversible.

En bas à gauche, Anthill affiche sa version et l’état de la connexion. Le texte est neutre en ligne, jaune en cours de synchronisation ou de connexion, et rouge hors ligne. Le point de votre profil en haut à droite est vert en ligne, jaune pendant la connexion et rouge hors ligne.

## Règles de fonctionnement et comparaison avec les sessions
<!-- section: 운영 규칙과 세션 대조 -->

Reliez un dossier avec **Connecter un dossier du Mac**, dans la barre latérale. Vous pourrez accéder aux règles et à la carte du travail. Le nom du tableau ouvre l’éditeur. **Règles du projet** ouvre une vue en lecture seule qui reprend le thème actuel. **Modifier le tableau** revient au dessin enregistré.

1. Sélectionnez Codex ou Claude Code. Choisissez un document et un sous-titre, ou recherchez une règle.
2. Sélectionnez une session à gauche. Cliquez sur une règle ou un lien pour voir l’extrait d’origine et les preuves à droite.
3. Choisissez **Uniquement les règles avec une activité liée**. Dans **Trace d’activité**, consultez les appels et résultats observés dans l’ordre où ils ont été consignés.

Les flèches en pointillés indiquent l’ordre des points numérotés consécutifs d’une section. Un lien en pointillés entre un document et un point représente une relation d’inclusion.

| Outil | Instructions globales | Racine du projet |
|---|---|---|
| Codex | `~/.codex/AGENTS.md`, `AGENTS.override.md` | `AGENTS.md`, `AGENTS.override.md`, `PROJECT.md` |
| Claude Code | `~/.claude/CLAUDE.md` | `CLAUDE.md`, `.claude/CLAUDE.md`, `PROJECT.md` |

Si `CODEX_HOME` ou `CLAUDE_CONFIG_DIR` est un chemin absolu, Anthill lit les instructions globales à cet emplacement. La recherche s’arrête au dossier du projet. Vérifiez séparément les documents et leurs révisions réellement transmis à la session.

Anthill compare le document actuel au journal. Pour une règle qui dit d’exécuter `npm test`, un appel suivi d’un résultat réussi est indiqué comme « Conforme ». Un appel à un outil explicitement interdit est indiqué comme « Non conforme ». Ces indications portent sur la comparaison documentaire. Les instructions reçues par la session à l’époque nécessitent une vérification séparée.

Les marqueurs `[Codex]` et `[Claude Code]` signalent les règles propres à chaque outil. Une condition ambiguë ou une preuve insuffisante donne un résultat indéterminé. Les noms d’outils dans le code et les rôles des sous-tâches servent de repères.

La comparaison exige un projet connecté avec les droits du propriétaire. Anthill lit jusqu’à 128 KiB par fichier d’instructions et jusqu’à 120 candidats. Les 8 MiB les plus récents permettent d’afficher jusqu’à 120 sessions.

Pour une lecture au milieu d’un gros journal, Anthill affiche la position en octets. Il écarte les passages dont le dossier est indéterminé. La comparaison utilise les règles et les traces locales, sans appel à un modèle.

## Insérer un lien vers un autre tableau
<!-- section: 다른 보드 링크 -->

Réutilisez un tableau existant en l’insérant comme un groupe lié. Le groupe suit les modifications de l’original.

| Action | Manipulation |
|---|---|
| Insérer le lien | Faites glisser un tableau depuis la liste à gauche. Vous pouvez aussi faire un clic droit dans le vide et choisir **Lien vers le tableau**. |
| Modifier l’original | Faites un clic droit sur le lien et choisissez **Modifier l’original**. Les modifications sont enregistrées dans l’original et répercutées sur tous les liens. |
| Déplacer, replier ou relier | Manipulez le lien comme un groupe. Un geste à l’intérieur sélectionne le groupe lié entier. |
| Retirer | Faites un clic droit et choisissez **Retirer le lien**. L’original reste disponible. |

Une bordure extérieure pointillée, une bordure intérieure pleine et une icône distinguent les tableaux liés. Une bordure orange et un message signalent un original inaccessible. Anthill interdit les liens circulaires.

L’exécution inclut les étapes du tableau lié. Elles tournent dans le dossier Mac du tableau qui contient le lien. Le titre et le contenu de l’original restent hors du contexte envoyé à l’IA de droite et à Submarine. Les éditeurs invités ne voient pas cet original.

## Référencer un autre tableau
<!-- section: 다른 보드 참조 -->

Pour citer un élément source, ouvrez **Propriétés → Référencer un autre tableau**. Anthill enregistre le titre et la révision d’origine, ainsi que les identifiants du tableau et du nœud. La référence indique la source sans copier la commande du nœud d’origine.

La référence se trouve dans les métadonnées de la description et apparaît séparément dans l’éditeur. **Ouvrir le nœud source** affiche la version actuelle du tableau source.

**Ajouter le tableau entier sous forme de nœud** permet de référencer un tableau d’un autre projet. Une fois le nœud sélectionné, Anthill affiche le titre actuel et le nombre de nœuds. **Ouvrir le tableau source** mène à la source, puis le retour ramène à la référence. Les tâches internes ne se lancent pas automatiquement.

## Carte du travail
<!-- section: 작업 지도 -->

Dans votre projet, ouvrez **Carte du travail** pour suivre les échanges et les décisions. **Utiliser la carte** explique les deux vues.

En l’absence de notes de travail, la **Carte des sessions** s’ouvre d’abord. Elle montre automatiquement l’activité de Codex et de Claude Code dans le dossier lié. Recherchez par titre ou choisissez une conversation à gauche pour voir l’activité récente et les traces associées.

Les liens relient les sessions parentes à leurs sous-tâches observées dans le même projet. Les conversations indépendantes sont affichées séparément. **Réponse reçue** indique le dernier état observé.

Anthill privilégie les titres enregistrés dans Codex et Claude Code. Pour une sous-tâche sans titre, il affiche le rôle et l’alias. À défaut, il affiche un identifiant court.

Si le projet contient des notes, **Notes de travail** s’ouvre en premier. Consignez vous-même les décisions importantes et leurs raisons. Anthill ne déduit pas les décisions du texte des conversations.

1. Choisissez une session et cliquez sur **Consigner cette session**. Le titre, la source et les sessions associées sont préremplis. Pour saisir une note indépendante, cliquez sur **Ajouter une note** en haut.
2. Saisissez la décision et sa raison, puis cliquez sur **Enregistrer la note**. Dans une note ultérieure, ouvrez **Lier des notes précédentes** et choisissez une note pour faire apparaître une flèche sur la carte.
3. Avec **Reprendre depuis le début**, passez les événements en revue. **Revenir à la note la plus récente** sélectionne la note non terminée la plus récente, ou la dernière note si elles sont toutes terminées.
4. Dans **Chronologie**, recherchez un nombre ou un mot dont vous vous souvenez. **Copier ce contexte** permet de reprendre le résumé du travail choisi dans une conversation.

**Modifier le tableau** revient au canevas. Le journal conserve son propre contenu et laisse les nœuds d’exécution et l’état des approbations intacts.

La lecture et l’édition des notes exigent les droits du propriétaire. Après déconnexion, reconnectez le même chemin pour retrouver les notes.

## Projets et édition rapide
<!-- section: 프로젝트와 빠른 편집 -->

Dans la barre latérale, ouvrez **Connecter un dossier du Mac**. Si vous avez ajouté un Mac d’exécution, choisissez **Mac où se trouve le dossier**, puis le projet Codex ou Claude Code. Seul le [propriétaire](#se-connecter) peut connecter un dossier. Chaque dossier est affiché une seule fois. À la première connexion, Anthill crée un tableau par défaut et ouvre les règles de fonctionnement.

Lorsque le tableau est associé à un dossier, l’IA y lit ses fichiers et les commandes approuvées s’y exécutent. Un tableau sans dossier utilise le répertoire de l’application. Attendez la fin de l’exécution pour modifier le dossier lié. Un changement de dossier rend nécessaire une nouvelle approbation des commandes, y compris des commandes toujours autorisées. Si le dossier disparaît, l’étape s’arrête et Anthill en indique la raison.

Les projets déjà reliés conservent leurs tableaux. Cliquez sur **Choisir un autre dossier** si votre projet est absent de la liste.

**Nouveau projet**, au-dessus de la liste, crée un projet sans dossier. Pour regrouper des tableaux existants, cliquez sur **Sélectionner**, cochez les tableaux, puis choisissez **Regrouper dans un projet**. **Regrouper les tableaux** ouvre le même écran quand aucun projet n’existe. Nommez un nouveau projet ou choisissez un projet existant. Chaque tableau garde son contenu.

**Nouveau tableau** ajoute un tableau au projet actif. **Paramètres du tableau** permet de déplacer un tableau ou de changer celui par défaut. Le projet associé au sous-dossier le plus précis a priorité. Si un dossier n’a plus de tableau par défaut, une nouvelle session n’en sélectionne aucun automatiquement.

Le serveur local continue de sauvegarder quand vous fermez le navigateur. À partir des journaux Codex et Claude Code du projet lié, Anthill agrège le nombre d’événements par session ainsi que les types et heures des 12 activités les plus récentes. La base d’activité exclut le corps des messages et les arguments des outils. Elle omet aussi les entrées dont le journal d’origine manque ou dont la taille dépasse 4 MiB. Le premier raccordement peut prendre du temps, car l’historique est lu par lots. Déconnecter un projet arrête sa surveillance propre. Un projet parent connecté continue à couvrir son périmètre.

Le lanceur MCP transmet son dossier de départ via `AFLOW_PROJECT`. Pour un client dont le répertoire de lancement est fixe, précisez la variable dans la configuration MCP du projet. Reconnectez le MCP dans les sessions déjà ouvertes pour y retrouver les nouveaux outils.

- **Ajout depuis l’onglet IA.** Saisissez `/nœud` suivi du titre souhaité, par exemple `/nœud Vérification`. Le nœud est ajouté par rapport à la sélection ou reste indépendant si rien n’est sélectionné. Une demande d’ajout claire affiche l’ajout direct avant l’envoi.
- **Édition par MCP.** `node_add` résout l’emplacement et le raccordement en une opération. `quick_edit` change le titre, la description ou le responsable. Si l’emplacement est ambigu, donnez l’identifiant du nœud ou du lien visé.
- **Services reliés.** Décrivez la tâche dans le nœud d’intégration. Configurez les accès et l’exécution séparément auprès du service externe.

## Auteur et historique
<!-- section: 만든 사람과 이력 -->

Sélectionnez un nœud ou un lien pour voir son auteur et sa dernière modification dans **Propriétés**. **Nœuds reliés** affiche les nœuds raccordés et permet d’y accéder. **Historique des modifications** indique jusqu’à 200 changements avec leur auteur. Les déplacements seuls sont comptés sans détail individuel.

Les modifications dans l’interface sont attribuées au nom du compte connecté. Pendant le partage, celles du propriétaire s’affichent sous « Propriétaire ». Le [propriétaire](#se-connecter) active le partage dans **Discussion → Collaborer avec d’autres personnes** et crée une clé d’invitation par personne. Il doit [confirmer son identité](#appareils-dapprobation) à l’activation du partage et à la création d’une clé. En mode partagé, seuls le propriétaire et les personnes munies d’une clé d’invitation peuvent ouvrir les tableaux de ce serveur. Les invités voient l’historique à partir de leur invitation. La participation depuis un autre Mac reste indisponible pour les personnes invitées.

Pendant le partage, les discussions avec Codex, Claude Code et Grok exigent aussi une clé d’invitation. Cette clé permet de modifier et d’annoter les tableaux auxquels la personne est invitée. Elle ne permet ni de créer ou d’exécuter un tableau, ni d’écouter le chat web.

Pour mettre fin au partage, le propriétaire l’arrête sur tous les tableaux puis clique sur **Revenir au mode personnel** dans l’onglet **Discussion**. Les anciennes clés sont révoquées définitivement. Les discussions sont conservées et réapparaissent si le partage est réactivé. Dans **Vérifier les connexions**, enregistrez de nouveau les programmes configurés avec une clé d’invitation.

## Suivre un tableau avec une discussion
<!-- section: 대화와 함께 보기 -->

Dans les discussions avec Codex, Claude Code et Grok, l’agent peut dessiner des tableaux et voir vos modifications. Commencez par [connecter les agents](#connexion-des-agents). Si les outils manquent dans une discussion déjà ouverte, reconnectez MCP.

### Croquis des discussions
<!-- section: 대화 그림 -->

Quand une discussion comporte plusieurs branches ou étapes, l’agent demande une fois : « Voulez-vous que je vous dessine un schéma dans Anthill ? » Si vous refusez, il ne vous le propose plus dans cette discussion. Vous pouvez désactiver cette option dans **Paramètres → Connexions → Autoriser les suggestions de schémas**. Vous pouvez toujours demander un schéma.

| Ce que vous voulez faire | Comment faire |
|---|---|
| Voir les croquis | Dans la liste de gauche, choisissez une discussion sous **Croquis des discussions**. Les croquis d’une même discussion sont regroupés. Changez de page dans la barre du haut. |
| Conserver un croquis | Cliquez sur **Conserver** dans la barre du haut. Vous pouvez le mettre directement dans un projet. Le déplacer dans un projet, l’épingler ou créer un lien vers lui depuis un autre tableau le conserve aussi. |
| Supprimer les croquis | Dans le menu ⋯ de la barre du haut, choisissez **Supprimer les croquis de cette discussion**. Les tableaux conservés restent disponibles. |

Vous pouvez consulter et modifier les croquis que vous n’avez pas conservés. Conservez-les pour les exécuter, les automatiser, les partager ou les relier à un dossier du Mac. Les carnets que vous n’avez pas ouverts depuis 30 jours sont rangés sous **Anciens carnets** et restent disponibles.

### Collaborer
<!-- section: 함께 보기 -->

Cliquez sur **Collaborer** dans la barre du haut et copiez le texte de connexion dans la discussion. Vous pouvez aussi dire : « Regardons ce tableau ensemble. »

- Si vous modifiez un lien, une étape, un responsable ou un texte, l’agent explique le sens et les effets du changement, puis demande s’il faut continuer. Il ne réagit pas si vous changez seulement la position, la taille, la couleur ou l’état replié d’un élément.
- L’agent reçoit une notification 5 secondes après la dernière modification. Si vous continuez à modifier le tableau, il en reçoit une par minute. Si vous revenez à l’état initial, aucune notification n’est envoyée.
- Les programmes qui suivent le tableau apparaissent en haut à droite. Cliquez sur l’un d’eux pour afficher **Ne plus suivre**.
- Quand la même discussion produit un nouveau croquis, l’affichage passe à cette page.
- Les notifications envoyées à la discussion contiennent uniquement les identifiants des éléments modifiés. L’agent lit le tableau pour consulter les changements.
- Tant que le partage est actif, l’agent n’intervient pas de lui-même. Il lit les modifications à votre prochain message.

Pour Claude Code et Grok, la discussion lance `anthill watch` pour transmettre les notifications. Codex utilise `codex queue`.

### Lire le tableau avec les outils
<!-- section: 도구로 읽기 -->

- `board_sync(flow_id)` mémorise la structure initiale pour chaque discussion. Les appels suivants renvoient les lignes modifiées et les identifiants supprimés. Le texte des nœuds et des liens est limité à 320 caractères. Une empreinte signale les changements de commande ou de schéma de sortie. Consultez les détails avec `flow_get`. Ajoutez `follow: true` pour suivre le tableau.
- Ajoutez `sketch: true` à `flow_create` pour créer un croquis de discussion.
- Utilisez `point` pour désigner un élément du canevas. Avec `wait_s`, attendez un changement pendant 120 secondes au maximum. Les programmes compatibles avec les abonnements s’abonnent à `anthill://board/{flow_id}`.
- `flow_edit` et `flow_apply_ops` nécessitent le `base_rev` actuel. Si la révision diffère, le serveur renvoie 409.
- Utilisez `board_leave` pour vous déconnecter. Les discussions sans abonnement expirent après 15 minutes sans appel. Une discussion peut se connecter à 8 tableaux au maximum.

Vous pouvez aussi commencer avec **Créer un tableau à partir d’une conversation** dans l’onglet **IA**. Préparez la demande à partir de messages sélectionnés ou d’une conversation collée. Vérifiez la demande avant de l’envoyer, puis examinez l’aperçu de la proposition avant de l’appliquer.

Pour rester compatibles avec les installations existantes, le serveur MCP et la compétence gardent le nom `agentic-flow`. Les scripts gardent leurs noms en `aflow-*`.

## Installation et démarrage
<!-- section: 켜기 -->

Vérifiez que Node 22.13 ou ultérieur est disponible avec `node --version`. Au besoin, installez-le depuis [nodejs.org](https://nodejs.org). À la racine du dépôt, installez les dépendances et compilez l’interface une première fois.

```sh
# Depuis la racine du dépôt.
npm install
npm run build
```

Pour un lancement manuel, démarrez ensuite le serveur.

```sh
./scripts/aflow-server
```

`npm start` fait la même chose. Pour un démarrage à l’ouverture de la session macOS, exécutez `bin/aflow-deploy` après `npm run build`. Le script copie l’application vers `~/.local/share/agentic-flow/app` et crée, si nécessaire, le service de démarrage macOS. Arrêtez d’abord l’instance d’Anthill en cours d’exécution.

Pour afficher les messages d’installation en français, utilisez `AFLOW_LOCALE=fr bin/aflow-deploy`. `AFLOW_LOCALE` a priorité sur les paramètres de langue du terminal pour cette commande. Sans valeur explicite, le script consulte `LC_ALL`, puis `LC_MESSAGES` et `LANG`. Ce choix est indépendant de la langue de l’application.

Arrêtez d’abord toute instance déjà lancée. Si le port 4848 est occupé par Anthill lancé depuis le terminal, arrêtez ce processus avec Ctrl+C. Pour une interface manquante, relancez `npm run build` depuis la racine. Si le service est installé mais reste inaccessible, consultez `~/Library/Logs/agentic-flow.log`.

Au premier lancement automatique, Anthill copie vos tableaux et fichiers dans `~/.local/share/agentic-flow/data`. Il conserve les originaux et préserve les tableaux qui se trouvent déjà dans la destination. Voir [Mises à jour](#mises-à-jour).

Pour désactiver le démarrage automatique, exécutez `launchctl bootout gui/$(id -u)/com.local.agentic-flow`, puis supprimez `~/Library/LaunchAgents/com.local.agentic-flow.plist`. Vos tableaux restent dans le dossier de données.

### Se connecter
<!-- section: 로그인 -->

L’écran de connexion apparaît à l’ouverture d’Anthill. Après 90 jours sans activité, reconnectez-vous.

- **Continuer avec Google**. Utilisez votre compte Google. La personne qui installe Anthill n’a aucune inscription à faire auprès de Google.
- **Continuer en tant que [nom]**. Connectez-vous en un clic avec le compte macOS de l’ordinateur serveur ou avec le compte Tailscale de votre appareil.

Seul le propriétaire peut choisir le Mac d’exécution, connecter des dossiers, approuver des commandes, préautoriser des étapes et partager des tableaux. Anthill détermine ce rôle dans l’ordre suivant.

1. Les adresses e-mail renseignées dans `AFLOW_OWNERS`.
2. Le compte Tailscale du Mac serveur si `AFLOW_TAILNET_ORIGIN` est défini.
3. Le premier compte Google à se connecter sur le Mac serveur si aucun des deux critères précédents ne s’applique.

Le bouton qui permet de continuer avec le compte de l’appareil sur le Mac serveur donne toujours les droits du propriétaire. Les autres comptes Google peuvent se connecter s’ils figurent dans `AFLOW_TAILNET_USERS`. En l’absence de liste, ils ne peuvent se connecter que depuis un appareil du même tailnet. En mode partagé, les invités cliquent sur **J’ai une invitation**, saisissent leur clé d’invitation puis choisissent **Rejoindre**.

Pour quitter votre session, ouvrez votre profil en haut à droite ou allez dans **Paramètres → Compte**, puis cliquez sur **Se déconnecter**.

La connexion Google passe par `https://anthill-login.vercel.app`. Ce service transmet le nom, l’adresse e-mail et l’URL de la photo fournis par Google à l’instance Anthill d’origine. Il ne conserve pas ces données et ne reçoit aucun contenu des tableaux. La première fois que vous utilisez une adresse Anthill, vérifiez-la et confirmez-la. Pour héberger votre propre service, consultez le [serveur de connexion](fr/login.md) et indiquez son adresse dans `AFLOW_LOGIN_URL`.

### Appareils d’approbation
<!-- section: 승인 기기 -->

À chaque approbation de commande, confirmez votre identité sur un appareil inscrit. Sur Mac, une fenêtre Touch ID s’affiche. Sur téléphone, utilisez une clé d’accès. Un Mac sans Touch ID demande son mot de passe.

| Action | Confirmation d’identité |
|---|---|
| Approuver une commande, choisir **Toujours autoriser cette commande**, utiliser **Préautoriser** pour une automatisation, activer le partage, créer une clé d’invitation ou ajouter ou retirer un appareil d’approbation | À chaque fois |
| Approuver un résultat | Une fois toutes les 12 heures par écran. Sans appareil d’approbation inscrit, aucune confirmation n’est demandée. |
| Exécuter une commande toujours autorisée ou une automatisation préautorisée | Aucune confirmation |

Inscrivez un appareil lors de la première approbation d’une commande. Vous pouvez aussi ajouter ou retirer des appareils dans **Paramètres → Compte → Appareils d’approbation**.

- Inscrivez le premier appareil depuis le Mac qui conserve les tableaux. Dans les 15 minutes suivant le premier démarrage de la version 1.9.0, vous pouvez aussi le faire depuis un autre Mac déjà connecté.
- Après ce délai, confirmez votre identité sur un appareil inscrit pour en ajouter un autre. Si aucun appareil ne permet de confirmer, exécutez `anthill confirm open` sur le Mac qui conserve les tableaux. Vous avez 15 minutes pour inscrire un appareil. Vérifiez ensuite la liste.
- La fenêtre Touch ID nécessite les outils en ligne de commande de Xcode. S’ils manquent, Anthill affiche la commande d’installation.
- Pour inscrire votre téléphone, ouvrez Anthill sur celui-ci avec son [adresse Tailscale](#rendre-le-serveur-accessible-à-un-autre-mac).

Un autre programme qui imite les requêtes du navigateur a quand même besoin de cette confirmation pour approuver une commande. Cette protection a des limites.

- Elle n’empêche pas les programmes exécutés sous le même compte utilisateur macOS de modifier le code ou les données d’Anthill. Un programme capable de lire le fichier de la clé de connexion peut se faire passer pour ce Mac ou afficher une fenêtre dont le texte diffère.
- La fenêtre d’approbation d’un résultat ne permet pas à elle seule de savoir qui l’a ouverte. Cette confirmation ne lance aucune commande.
- Lisez le texte de la fenêtre et utilisez votre empreinte uniquement si le texte correspond à l’action que vous avez demandée.

### Mises à jour
<!-- section: 업데이트 -->

Lorsqu’Anthill démarre automatiquement, il vérifie la branche `main` toutes les heures. Une nouvelle version est téléchargée, installée et essayée en arrière-plan. **Nouvelle version** apparaît lorsqu’elle est prête. Cliquez sur **Redémarrer maintenant** pour l’activer. Pour forcer la recherche, ouvrez **Paramètres → Mises à jour → Vérifier maintenant**.

- **Essai.** Avant le redémarrage, Anthill ouvre une copie des tableaux avec la nouvelle version. Il conserve la version en cours si la copie ne s’ouvre pas.
- **Modifications en cours.** Si un texte reste à enregistrer ou à envoyer, Anthill vous demande de le vérifier avant de redémarrer. Enregistrez ou envoyez ce texte, puis relancez le redémarrage.
- **Sauvegarde.** Juste avant le changement, Anthill copie les données vers `~/.local/share/agentic-flow/update/data-before`. Seule la dernière copie est conservée.
- **Retour à la version précédente.** Après quatre échecs de démarrage consécutifs, Anthill relance la version précédente. La restauration des données reste manuelle. Au besoin, arrêtez le serveur et copiez le contenu de `data-before` dans `data`.
- **Exécution en cours.** Anthill demande une confirmation supplémentaire avant de redémarrer. Les étapes IA interrompues repartent du début. Pour une commande interrompue, vérifiez le résultat avant de poursuivre.
- **Accès à GitHub.** Le git de ce Mac doit pouvoir lire le dépôt avec des identifiants GitHub.
- **Version locale.** Une version déployée avec des modifications non commitées ou des commits absents de `main` reste en place. Une fois intégrée à `main`, relancez `bin/aflow-deploy` pour réactiver les mises à jour.
- **Désactivation.** Une instance lancée avec `npm start` conserve sa version. Pour désactiver la recherche en démarrage automatique, ajoutez `AFLOW_UPDATE=0` à la configuration du service.
- **Erreur de préparation.** Consultez l’état dans **Mises à jour** et le journal `~/Library/Logs/agentic-flow.log`.

[Ouvrez Anthill](http://127.0.0.1:4848/) pour modifier un tableau privé. Un autre onglet charge aussi l’historique des idées et le flux d’exécution. Dans une annotation ou une discussion, `@` permet de sélectionner un destinataire. Anthill n’envoie le message au modèle qu’au clic sur **Demander une réponse à [nom de l’agent]**.

Dans **Paramètres → Modèles → Modèles pour les mentions**, choisissez le modèle des réponses aux mentions. Les valeurs par défaut sont `gpt-6.1-terra` pour @Codex, `opus` pour @Claude et le modèle par défaut du CLI pour @Grok. Si `gpt-6.1-terra` est absent de la liste Codex, @Codex emploie son modèle par défaut. Le bouton d’envoi et la réponse indiquent le modèle. Claude et Grok affichent le modèle qui a effectivement répondu. Codex affiche celui demandé ou, si aucun modèle n’a été choisi, celui utilisé.

Le serveur écoute uniquement sur l’adresse locale du Mac, `127.0.0.1`. Utilisez-le sur un ordinateur personnel de confiance. D’autres programmes du même ordinateur peuvent reproduire les requêtes du navigateur pour lire et modifier les tableaux. Pour approuver des commandes, il faut aussi [confirmer son identité](#appareils-dapprobation). N’exposez pas ce serveur à l’extérieur par proxy ou tunnel. Anthill traite les requêtes qui passent par `ssh -L` ou un autre proxy comme si le propriétaire les envoyait depuis le Mac serveur. Utilisez Tailscale Serve et `AFLOW_TAILNET_ORIGIN` uniquement pour y accéder depuis vos propres appareils. Conservez les restrictions d’accès d’une installation partagée déjà protégée.

Seul le [propriétaire](#se-connecter) peut relier des dossiers de projet et approuver les commandes.

`aflow.db` contient les tableaux. Les dossiers voisins `files` et `images` contiennent les pièces jointes et les images produites. En démarrage manuel, ils se trouvent dans `data` sous le répertoire de l’application. En démarrage automatique, ils se trouvent dans `~/.local/share/agentic-flow/data`. Pour sauvegarder, arrêtez le serveur et copiez le dossier entier. Les Mac d’exécution ajoutés réalisent aussi une [sauvegarde quotidienne](#sauvegarder-et-restaurer). Un second serveur refuse de démarrer sur le même dossier de données.

Toutes les variables de démarrage ci-dessous sont facultatives.

| Variable d’environnement | Rôle | Valeur par défaut |
|---|---|---|
| `AFLOW_PORT` | Port d’écoute | `4848` |
| `AFLOW_HOST` | Adresse d’écoute locale à ce Mac | `127.0.0.1` |
| `AFLOW_DATA` | Dossier des tableaux et des fichiers | `data` sous le répertoire de l’application |
| `AFLOW_NODE` | Chemin de l’exécutable Node | Détection automatique |
| `AFLOW_OWNERS` | Adresses e-mail des propriétaires de cette instance, séparées par des virgules | Ordre indiqué dans [Se connecter](#se-connecter) |
| `AFLOW_LOGIN_URL` | Adresse du service de connexion avec Google. Utilisez `0` pour désactiver cette connexion | `https://anthill-login.vercel.app` |
| `AFLOW_OPENCODEX_URL` | Adresse OpenCodex. Si elle est définie, Anthill passe par OpenCodex tant que les paramètres ne fixent pas un autre choix | `http://127.0.0.1:10100/v1` |
| `AFLOW_ASSISTANT_AGENT` | Premier agent utilisé par l’assistant | `codex` |
| `AFLOW_UPDATE` | `0` désactive la recherche de mises à jour | Activée |
| `AFLOW_SUBMARINE` | `0` désactive Submarine | Activé |
| `AFLOW_SUBMARINE_TALK_MODEL` | Modèle de dialogue de Submarine. Le préfixe `anthropic/` utilise Claude Code. Les autres valeurs utilisent OpenCodex. Un changement entraîne une nouvelle demande de consentement | `anthropic/claude-sonnet-5-6` |
| `AFLOW_TAILNET_ORIGIN` | Adresse Tailscale serve pour vos autres appareils, au format `https://nom.ts.net:port`. Omettez le port pour 443. Sans `AFLOW_TAILNET_USERS`, toute personne connectée au même tailnet peut ouvrir et modifier les tableaux privés | Aucune |
| `AFLOW_TAILNET_USERS` | Adresses e-mail de connexion Tailscale autorisées, séparées par des virgules | Tous les membres du tailnet |
| `AFLOW_NAME` | Nom du serveur dans **Exécuter sur** | Nom de ce Mac |
| `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GROK_HOME` | Autre emplacement des données de chaque outil | Dossier par défaut de chaque outil |

Pour la finalisation des énoncés coréens, vous pouvez configurer un modèle Northpole acquis séparément. La reconnaissance macOS s’applique par défaut. Les poids du modèle ne sont pas inclus dans le dépôt.

| Variable d’environnement | Rôle |
|---|---|
| `AFLOW_NORTHPOLE_DELIVERY` | Dossier du catalogue de modèles. Sa présence active la lecture des variables suivantes. |
| `AFLOW_NORTHPOLE_ROOT` | Dossier des fichiers du modèle. |
| `AFLOW_NORTHPOLE_PYTHON` | Chemin absolu du Python qui exécute le modèle. |
| `AFLOW_NORTHPOLE_PYTHONPATH` | Répertoires de modules supplémentaires séparés par `:`. Facultatif. |
| `AFLOW_NORTHPOLE_MODEL` | Modèle choisi. Par défaut, `nano`. |
| `AFLOW_NORTHPOLE_TRIAL` | Empreinte sha256 des poids si vous utilisez une version avant sa recommandation officielle. Facultatif. |

Pour le MCP inscrit dans une conversation, utilisez `AFLOW_URL` pour l’adresse d’Anthill, `AFLOW_ACTOR` pour le nom consigné, `AFLOW_EDITOR_TOKEN` pour la clé d’invitation en mode partagé et `AFLOW_PROJECT` pour le dossier de travail. Pour le détail du choix de langue, voir [Connexion des agents](#connexion-des-agents).

Vous pouvez ouvrir le même tableau dans plusieurs fenêtres. Les autres fenêtres s’affichent comme « Moi (autre fenêtre) » et les modifications se synchronisent en temps réel.

## Raccourcis et commandes de l’éditeur
<!-- section: 화면에서 하는 일 -->

| Action | Manipulation |
|---|---|
| Ajouter un nœud enfant | Appuyez sur Tab depuis un nœud sélectionné ou pendant la saisie d’un titre. Chaque pression descend d’un niveau. |
| Ajouter un nœud au même niveau | Appuyez sur Entrée depuis un nœud sélectionné ou pendant la saisie d’un nouveau titre. |
| Sélectionner un nœud | Les touches fléchées sélectionnent le nœud voisin dans la direction voulue. |
| Valider un nouveau titre | Appuyez sur Maj+Entrée. ↑ ou ↓ valide aussi le titre et passe à un autre nœud. ← ou → change de nœud seulement au début ou à la fin du titre. |
| Remplacer directement un titre | Sélectionnez le nœud avec les flèches, puis tapez. Entrée valide la saisie et Échap l’annule. |
| Modifier un titre existant | Double-cliquez ou appuyez sur F2. Validez avec Entrée. |
| Nommer un lien ou modifier sa signification | Double-cliquez sur le lien ou sélectionnez-le et appuyez sur F2. Le menu contextuel propose aussi **Nommer le lien**. |
| Annuler la saisie du titre | Appuyez sur Échap. Le nœud déjà créé reste en place. |
| Réorganiser | Appuyez sur Cmd+L ou cliquez sur **Réorganiser** en haut. Anthill aligne le dessin relié aux nœuds sélectionnés, ou tout le tableau en l’absence de sélection. |
| Choisir le type du nœud, son agent ou son format de sortie | Ouvrez **Propriétés** à droite. |
| Demander une modification | Sélectionnez un nœud ou un lien, puis ouvrez **Commentaires**. |
| Exécuter ou approuver | Ouvrez **Exécuter**. |
| Sélectionner plusieurs nœuds | Faites glisser le bouton gauche depuis le vide ou utilisez Cmd+clic. |
| Déplacer la vue | Maintenez le bouton de la molette en faisant glisser. Sur le pavé tactile, maintenez Espace en faisant glisser. |
| Annuler ou rétablir une action | Utilisez Cmd+Z pour annuler et Cmd+Y ou Maj+Cmd+Z pour rétablir. |
| Créer un nœud à un endroit précis | Double-cliquez dans le vide ou faites glisser un lien jusqu’au point voulu. |
| Grouper ou dégrouper | Sélectionnez plusieurs nœuds et faites un clic droit, puis choisissez **Grouper** (Cmd+G). Pour dégrouper, utilisez Maj+Cmd+G. |
| Ajouter un élément à un groupe ou l’en retirer | Faites glisser le nœud dedans ou dehors. Vous pouvez imbriquer des groupes. |
| Replier ou déplier un groupe | Cliquez sur la flèche devant son titre. |
| Fusionner les branches | Dans **Propriétés**, choisissez **Fusionner les branches** dans **Qui s’en charge ?**. |
| Choisir le thème, le fond, la grille, les types de liens ou les styles | Désélectionnez les éléments et ouvrez **Style**. |

## Modes de flux et disposition
<!-- section: 플로우 모드와 배치 -->

- **`agentic`** représente un flux à exécuter. Un nouveau document contient un début et une fin.
- **`concept`** sert à organiser des concepts et leurs relations. Dans le navigateur, partez d’un sujet ou d’un exemple. L’API existante crée un seul nœud de sujet si vous ne précisez aucun exemple. Le serveur valide la structure du document.
- **Disposition.** L’éditeur réutilise les coordonnées enregistrées. Les anciens tableaux à disposition automatique (`auto`) retrouvent leurs positions à l’ouverture et les enregistrent à la première modification.

## Assistant de flux
<!-- section: 플로우 어시스턴트 -->

Envoyez une description pour créer un brouillon ou organiser des nœuds et des liens déjà esquissés. L’assistant demande les précisions nécessaires et propose des modifications. Vérifiez la proposition, puis choisissez **Appliquer** ou **Refuser**.

L’assistant peut appeler les CLI de Codex et Claude Code. Son réglage initial est `codex`. Si seul Claude Code est disponible, il utilise `claude`. Modifiez ce réglage avec `AFLOW_ASSISTANT_AGENT`. L’agent, le modèle et le niveau de raisonnement enregistrés par `PUT /api/settings` persistent après redémarrage du serveur.

Anthill interroge les CLI pour la liste des modèles. Il utilise `codex debug models` pour Codex et `grok models` pour Grok. Il transmet les données de connexion et garde les réglages personnels hors de cet appel. La liste est mise en cache pendant 10 minutes. **Vérifier à nouveau**, dans **Vérifier les connexions**, la recharge.

Choisissez le mode de **Connexion à Codex** dans **Paramètres → Connexions**. **Codex CLI** est le réglage par défaut. Avec **OpenCodex**, Codex utilise cette passerelle et vous pouvez choisir les modèles des fournisseurs qui y sont raccordés. Claude et Grok utilisent toujours leurs propres CLI.

Si vous choisissez le modèle Codex par défaut, Anthill reprend le modèle et la connexion du fichier `config.toml` de Codex. Il passe par OpenCodex si ce fichier le désigne. Les anciens tableaux ou réglages qui utilisent déjà un modèle OpenCodex sélectionnent OpenCodex au premier démarrage. En cas d’indisponibilité d’OpenCodex, les demandes compatibles utilisent Codex CLI. Une étape qui exige un modèle propre à OpenCodex échoue immédiatement avec une explication.

Les étapes Grok peuvent utiliser des outils de lecture de fichiers ou la recherche web. Grok lit les compétences sélectionnées pour l’étape. Le shell, MCP et les règles personnelles sont exclus. Grok peut consulter les images jointes, y compris dans une étape de recherche web. Le CLI Grok ne propose aucun niveau « Maximum ». Si un modèle refuse « Très élevé », Anthill utilise le niveau le plus élevé qu’il accepte.

Définissez l’adresse OpenCodex avec `AFLOW_OPENCODEX_URL`. L’adresse par défaut est `http://127.0.0.1:10100/v1`. Claude Code prend en charge des alias de modèles. [Configuration des modèles de Claude Code](https://code.claude.com/docs/en/model-config#model-aliases)

| Outil MCP | Action |
|---|---|
| `assistant_wait` | Attend une demande manuelle depuis le chat web. |
| `assistant_pending` | Lit les demandes en attente et le contexte du document. |
| `assistant_reply` | Soumet une réponse, avec une question ou une proposition de modification facultative. |
| `assistant_read` | Lit la conversation et l’état des propositions. |

`GET /api/flows/:id/assistant` lit la conversation. `POST` sur la même route envoie une demande. Connectez-vous dans l’application pour solliciter un agent ou effacer une conversation. Une proposition incompatible avec une modification ultérieure du même champ reçoit l’état `stale`. [API HTTP dans la spécification (en anglais)](en/SPEC.md#12-http-api-prefix-api)

## Apparence et signification
<!-- section: 모양과 의미 -->

- **Nœuds.** Choisissez parmi 11 formes, dont le rectangle, le rectangle arrondi, la capsule, le cercle, le losange, l’hexagone, le parallélogramme, le document, le cylindre, la note et la bulle. Réglez aussi le remplissage, la couleur et l’épaisseur de la bordure, l’ombre, la largeur et la mise en forme du texte. Les autres valeurs suivent le thème.
- **Thèmes.** Anthill propose 30 thèmes, dont 10 clairs, 10 sombres et 10 issus de palettes externes. Ces dernières reprennent Okabe-Ito, Tableau 10, d3 Category10, ColorBrewer Set1 et Dark2, IBM Carbon, GitHub Primer, deux variantes de Solarized et Gruvbox. La couleur de fond du canevas se règle séparément.
- **Liens.** Ils sont toujours courbes. Réglez leur couleur, leur épaisseur (1–8), leur motif et le sens des flèches. Les motifs comprennent le trait plein, les tirets, les pointillés, le trait mixte et les tirets longs. Le champ **Signification** est destiné aux personnes comme au modèle.
- **Types de liens.** La légende indique leur rôle. Désactivez **Parcours d’exécution** pour un type de lien réservé à l’explication. Le moteur suit les types dont ce réglage est activé.
- **Ports.** Ajoutez autant d’entrées et de sorties que nécessaire. Indiquez leur nom, leur définition et leur type par schéma JSON. Pour une décision ou une approbation, associez une valeur de condition à chaque port de sortie utile.
- **Interface.** Elle suit le mode clair ou sombre de macOS. Les polices sont Montserrat et Pretendard.

## Connexion des agents
<!-- section: 에이전트 연결 -->

Après avoir démarré le serveur, cliquez sur **Enregistrer** dans **Paramètres → Connexions** ou **? → Vérifier les connexions**. Les outils MCP et la compétence sont connectés ensemble. Dans le terminal, utilisez la commande ci-dessous. Si vous connectez un autre Mac, exécutez-la dans le terminal de ce Mac.

```sh
anthill setup
```

| Commande | Rôle |
|---|---|
| `anthill setup` | Enregistre Codex, Claude Code et Grok Build. Utilisez `--host codex` pour choisir un client, `--dry-run` pour voir les changements prévus ou `--remove` pour retirer l’enregistrement. |
| `anthill doctor` | Affiche l’état du serveur, des enregistrements et des compétences sans rien modifier. |
| `anthill open [board-id]` | Ouvre l’application. |
| `anthill confirm open` | Ouvre l’inscription des [appareils d’approbation](#appareils-dapprobation) pendant 15 minutes. |
| `anthill version` | Affiche la version. |

`bin/aflow-deploy` et `bin/aflow-machine join` installent la commande `anthill` dans `~/.local/bin`. Elle est aussi installée quand vous passez à la version 1.9.0 ou ultérieure depuis l’application. Si la commande est introuvable, lancez `bin/anthill` depuis le dépôt. Les autres réglages existants et les compétences que vous avez créées restent en place. Les enregistrements d’Anthill dont l’exécutable a disparu sont remplacés.

| Agent | Emplacement de l’enregistrement | Compétence |
|---|---|---|
| Codex | Paramètres utilisateur. Pour un projet de confiance, `.codex/config.toml` | `~/.agents/skills/agentic-flow` |
| Claude Code | Paramètres utilisateur. Par projet, `.mcp.json` | `~/.claude/skills/agentic-flow` |
| Grok Build | Paramètres utilisateur | `~/.agents/skills/agentic-flow` |

Pour un raccordement manuel, indiquez `./scripts/aflow-mcp` comme commande stdio. `AFLOW_URL` est facultative. Sans cette variable, un Mac d’exécution utilise l’adresse de son serveur associé. Sur un Mac non associé, la valeur par défaut est `http://127.0.0.1:4848`. `AFLOW_ACTOR` est facultative et vaut `agent` par défaut.

Le processus MCP a son propre réglage `AFLOW_LOCALE`, indépendant de la langue de l’application et du terminal. Indiquez explicitement `ko`, `en`, `ja`, `zh-Hans`, `zh-Hant`, `es` ou `fr`. Si la valeur est absente ou différente de ces codes, le MCP utilise `ko`.

```sh
claude mcp add --scope user agentic-flow -e AFLOW_ACTOR=claude -- "$PWD/scripts/aflow-mcp"
codex mcp add agentic-flow --env AFLOW_ACTOR=codex -- "$PWD/scripts/aflow-mcp"
grok mcp add --scope user -e AFLOW_ACTOR=grok agentic-flow -- "$PWD/scripts/aflow-mcp"
```

Exemples de demandes à envoyer à un agent.

- « Dessine un flux de préparation de réunion dans agentic flow. »
- « Exécute le flux de préparation de réunion dans agentic flow. »
- « Examine le nœud sélectionné dans le navigateur. »
- « Dessine-moi cette structure dans Anthill. »
- « Regardons ce tableau ensemble. »
- « Passe en mode écoute pour répondre aux demandes du chat web. »

`flow_focus` lit la sélection du navigateur et `flow_get` son contexte. Proposez une modification à vérifier dans les commentaires. Pour une modification directe, utilisez `flow_edit`. En mode écoute, choisissez la réponse manuelle dans le navigateur et appelez `assistant_wait` en boucle. Si le client MCP impose un délai court, donnez à `timeout_s` une valeur inférieure à ce délai.

Au lancement depuis **Exécuter**, Anthill appelle directement `codex exec` ou `claude -p` pour les étapes confiées à ces agents. Le [propriétaire](#se-connecter) doit [confirmer son identité](#appareils-dapprobation) pour approuver les commandes de l’ordinateur. Les étapes d’agent s’exécutent dans un environnement isolé en lecture seule. Anthill ne transmet au CLI que les variables d’environnement nécessaires à l’authentification.

Le nœud actif et l’onglet **Exécuter** affichent les activités signalées par le CLI, comme le raisonnement, une recherche web et ses termes, la lecture ou la rédaction. Anthill affiche cette progression sans l’enregistrer. Dans **Paramètres → Affichage et langue → Lueur du nœud actif**, réglez l’intensité de 0 à 200 %. Ce choix reste dans le navigateur.

Les animations utilisent les composants sous licence MIT [thinking-orbs](https://libraries.dev/orbs), [Thinking Orbs](https://21st.dev/@yogesharc/components/thinking-orbs) pour l’état de connexion, [border-beam](https://libraries.dev/beam) et [metal-fx](https://libraries.dev/metal).

Par défaut, les étapes d’agent excluent les instructions et réglages personnels tels que `CLAUDE.md`, `AGENTS.md`, les hooks et MCP. Codex utilise un `CODEX_HOME` temporaire avec les données de connexion. Claude Code utilise `--safe-mode`. Une étape avec une compétence sélectionnée utilise les réglages d’origine. Une étape Codex sans modèle choisi lit aussi `config.toml`. La recherche web et la lecture des fichiers du Mac sont séparées. Une étape avec une compétence n’accède pas au web.

Sans schéma de sortie, le résultat comprend une conclusion, les chiffres clés, le corps structuré et les sources. La structure est définie dans `packages/core/src/answer.ts`. Cliquez sur le résultat pour ouvrir sa carte sur le tableau et choisir la vue texte, document ou infographie. Le résultat s’exporte dans Word. Le document et l’infographie s’exportent aussi en HTML et PNG.

Choisissez le **Livrable** dans **Propriétés**. **Planifier** propose le type adapté à votre demande.

| Livrable | Contenu et export | Moteur |
|---|---|---|
| Image | Photo, illustration ou peinture. Jusqu’à 12 images. | Codex (GPT Image) ou Grok Imagine |
| Carte | Image avec titre et texte intégrés à l’affichage. Jusqu’à 12 cartes. Un fond uni est possible. | Même moteur que pour les images |
| Vidéo | Extrait d’environ 6 secondes. Jusqu’à 4 extraits. | Grok Imagine |
| Tableau de données | Tableau consultable et triable, avec graphiques. Export Excel et CSV. | Modèle de l’étape |
| Options | Comparaison et recommandation. Choisissez une option à l’étape d’approbation suivante. | Modèle de l’étape |
| Présentation | Diapositives et notes de présentation. Export PPT. | Modèle de l’étape |
| Page web | Une page interactive. Export HTML. | Modèle de l’étape |
| Fichier | Code, agenda (.ics), sous-titres, configuration, SVG ou autres fichiers texte. Export ZIP. | Modèle de l’étape |

Pour les livrables du tableau de données au fichier, le modèle remplit les champs et Anthill les affiche ou les exporte. Voir `packages/core/src/works.ts`. Chaque format garde aussi une version textuelle. L’étape suivante reçoit le résultat complet.

Si un fichier manque ou si un JSON, un agenda ou un script est invalide, Anthill le détecte et demande une correction. Si le problème persiste, le résultat le signale. Voir `packages/server/src/flaws.ts`. Cette vérification s’effectue sans exécuter le code produit.

Une page produite s’exécute dans un cadre `sandbox="allow-scripts"`. La CSP lui interdit de charger des adresses externes. Les SVG sont affichés comme images. Les cellules du tableau sont enregistrées sans formules.

Dans **Propriétés**, activez **Traiter chaque élément séparément** pour appliquer une étape d’agent à chaque entrée d’une liste ou d’un tableau reçu. Anthill traite jusqu’à 6 entrées en parallèle et 40 au total, puis réunit les résultats. Il indique le nom des entrées non traitées.

Le modèle définit les scènes et le moteur les dessine. Voir `packages/core/src/cards.ts` et `packages/server/src/images.ts`. Les fichiers restent sous `<dossier de données>/images/<exécution>` et s’enregistrent en PNG, au format d’origine ou en ZIP. Pour utiliser Grok, installez le CLI Grok et exécutez `grok login`. Le mode de confidentialité de Grok désactive la vidéo. Dans **Paramètres**, choisissez le modèle de **Planifier** et d’**Affiner avec l’IA**, ainsi que le moteur d’image par défaut.

Les nœuds d’agent et les nœuds de décision par modèle acceptent `model`, `effort` et `skills`. Pour `skills`, utilisez les noms renvoyés par `GET /api/skills`. Une étape MCP manuelle et un adaptateur automatique reçoivent les mêmes chemins de compétences.

Pour une étape de commande (`task`), le propriétaire vérifie la ligne de commande et [confirme son identité](#appareils-dapprobation) pour l’approuver, quelle que soit la personne qui a créé l’étape. Même si un agent modifie et lance le flux, les commandes attendent l’approbation. **Toujours autoriser cette commande** mémorise la ligne de commande exacte. Un changement des valeurs qui modifie cette ligne entraîne une nouvelle demande. Révoquez les autorisations dans **Exécuter → Commandes toujours autorisées**. Les commandes marquées **Action externe (approbation requise)** ne peuvent pas être autorisées définitivement. Elles demandent une approbation à chaque passage.

## Joindre et exporter des fichiers
<!-- section: 파일 넣고 받기 -->

Faites glisser une photo, un document, un tableau ou du code sur le canevas. Vous pouvez aussi coller le fichier ou utiliser le trombone. Déposez-le sur un nœud pour l’y attacher. Les étapes reliées reçoivent le texte et les images. Une étape de génération d’image peut utiliser une photo directement reliée comme référence pour représenter la même personne ou le même objet.

| Fichier joint | Données lues |
|---|---|
| Fichier texte | Tout le contenu, y compris les anciens encodages du coréen. |
| docx, xlsx, pptx, hwp, hwpx, odt, ods, epub, doc, rtf | Texte, tableaux et jusqu’à 8 images du document. |
| PDF | Texte. Si le texte est rare, les 12 premières pages sont traitées comme des images. |
| Photo, dont HEIC | Image. Pour une grande photo, le côté le plus long est ramené à 2 000 px. |
| zip, tar, gz | Liste des fichiers et texte contenu dans l’archive. |
| SQLite, plist | Structure des tables, 30 premières lignes et réglages. |
| Vidéo | 8 images réparties sur la durée. ffmpeg est requis. |

Anthill indique pourquoi il ne peut pas lire un fichier. L’audio et les anciens formats xls et ppt sont exclus. La limite est de 200 Mo par fichier. Pour traiter les fichiers un à un, attachez-les au même nœud et activez **Traiter chaque élément séparément** sur l’étape suivante.

Les livrables de type **Fichier** peuvent s’enregistrer au format docx, xlsx, pptx ou pdf. L’export PDF est disponible sur macOS.

## Utiliser un tableau comme outil
<!-- section: 보드를 도구로 쓰기 -->

Un nœud **Rédiger soi-même** accepte aussi les entrées **Choisir**, **Échelle** et **Fichier**. Anthill convertit la valeur retenue en texte pour l’étape suivante. L’onglet **Exécuter** réunit ces entrées dans un formulaire.

- **Préréglages.** Nommez et enregistrez les valeurs courantes pour les rappeler ensemble.
- **Verrouillage et tirage aléatoire.** Les valeurs verrouillées sont préservées lors du rappel d’un préréglage ou d’un tirage aléatoire.
- **Créer séparément pour chaque sélection.** Si vous sélectionnez plusieurs valeurs pour une même entrée, Anthill produit un résultat par valeur en parallèle.
- **Format d’image.** Si le nom d’un choix est un rapport tel que 9:16, l’image est produite dans ces proportions.

Décrivez un générateur ou un studio à paramètres variables et cliquez sur **Planifier**. Anthill prépare le tableau correspondant et indique les limites ou les adaptations avant de les appliquer.

## Structurer un texte long sur un tableau
<!-- section: 긴 글을 보드로 펼치기 -->

Collez une longue consigne ou un cahier des charges dans **Nouveau tableau** ou sur le canevas, puis cliquez sur **Structurer sur le tableau**. Anthill découpe d’abord le texte en groupes et en nœuds sans appel au modèle. Le modèle peut ensuite ajouter des branches, des noms et des relations. Si le modèle ne répond pas, le tableau conserve le texte source.

- **Texte d’origine.** Seul le texte existant est découpé. La recomposition d’un tableau intact reproduit exactement le texte source.
- **Détaillé.** Ajoute environ 280 éléments.
- **Très détaillé.** Ajoute environ 1 400 éléments. Les nœuds ajoutés portent un repère.

Toute modification ou suppression d’une valeur dans un nœud se répercute aussitôt dans le résultat. Le symbole ⇄ indique une valeur que vous pouvez modifier. Sélectionnez un groupe pour afficher et copier le texte recomposé. Chaque groupe transmet son texte à l’étape suivante. Même avec 2 000 nœuds, le nombre d’appels au modèle dépend du nombre d’étapes. Quand vous dézoomez, le nom du groupe reste visible. Cliquez dessus pour vous en rapprocher.

## Types de nœuds
<!-- section: 노드 종류 -->

| Type | Rôle |
|---|---|
| `agent` | Un agent exécute l’étape. Sa sortie doit respecter le schéma JSON pour poursuivre. |
| `task` | Anthill exécute la commande après approbation humaine. Une action externe demande une approbation à chaque fois. En cas d’échec d’une action externe, Anthill demande une vérification humaine avant toute suite. |
| `decision` | Choisit un chemin selon une règle, par exemple `steps.check.output.found`, ou le jugement d’un agent. |
| `approval` | Une personne approuve ou refuse. |
| `gate` | Porte logique. OR attend l’arrivée d’un chemin entrant. AND attend la fin de tous les chemins actifs. Une porte passe directement à la suite sans étape d’agent. |
| `group` | Contient un sous-flux. Les connexions passent par les ports et suivent les règles internes. Les positions internes sont relatives au coin supérieur gauche du groupe. |
| `note` | Contient un commentaire descriptif, exclu de l’exécution. |
| `draft` | Sujet d’un tableau de concepts ou nœud dont le type reste à définir. Un brouillon dans le chemin d’exécution bloque le démarrage. |

## Développement
<!-- section: 개발 -->

```sh
npm test           # Tests core, server, web, mcp et cli
npm run typecheck  # Vérification de tous les types
npm run dev:web    # Serveur de développement web sur le port 5173
```

Pour le développement web, lancez le serveur Anthill séparément avec `AFLOW_DEV_ORIGIN=http://localhost:5173`. Ouvrez l’interface sur [http://localhost:5173](http://localhost:5173).

[Spécification des interfaces (en anglais)](en/SPEC.md)

## Licence
<!-- section: 라이선스 -->

Anthill est proposé sous la [PolyForm Strict License 1.0.0](../../LICENSE.md). Le code source est consultable, mais ce n’est pas un logiciel open source.

- Vous pouvez utiliser Anthill à des fins non commerciales, par exemple pour des projets personnels, l’étude et la recherche. Les organismes cités dans la licence, comme les écoles, les institutions publiques et les associations caritatives, peuvent aussi l’utiliser.
- Vous ne pouvez pas modifier Anthill, créer un autre logiciel à partir de celui-ci ni le distribuer.
- Pour une utilisation commerciale, comme le travail d’une entreprise, demandez d’abord l’autorisation à [project820](https://github.com/project820).
- Le code et les polices de tiers conservent leur propre licence. `packages/web/src/thinkingOrbs.tsx` est sous licence MIT.

En cas de différence entre ce résumé et le texte original en anglais, l’original prévaut.
