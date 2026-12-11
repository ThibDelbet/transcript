<p align="center"><img src="docs/logo.png" width="128" alt="Transcript AI"></p>

<h1 align="center">Transcript AI</h1>

<p align="center">L'assistant d'entretien qui écoute, transcrit et te souffle la réponse à dire, dès que la question est posée.</p>

Transcript AI est une app de bureau Electron. Une petite barre d'outils reste au-dessus de tes fenêtres pendant un appel. L'app transcrit sur ton ordinateur ce que disent tes interlocuteurs et toi, sépare les voix, et affiche une réponse courte, rédigée pour être lue à voix haute.

- **Transcription locale** avec NVIDIA Nemotron : l'audio ne quitte jamais l'ordinateur.
- **Séparation des voix** avec NVIDIA Sortformer : « Intervenant 1 », « Intervenant 2 »…
- **Réponse dès la fin de la question**, même si la personne enchaîne sans pause.
- **Réponses à lire à l'oral** : une phrase d'accroche en gras, puis deux phrases courtes.
- **Ton CV en un clic** : l'IA en tire ton profil, et les réponses parlent de ton vrai parcours.
- **Questions suggérées**, et rapport de réunion dans le fichier de la séance.
- **Mode furtif** : les fenêtres n'apparaissent ni dans un partage d'écran ni dans une capture.

Les réponses passent par ta propre clé API : Claude par défaut, ou OpenAI, OpenRouter, Ollama en local. Il n'y a ni compte ni serveur intermédiaire.

## Prérequis

- **macOS 13 ou plus récent**, Apple Silicon ou Intel, **ou Windows 10 ou 11** en 64 bits, voir [Sur Windows](#sur-windows). Linux se construit aussi, sans être testé.
- **Node.js 22 ou plus récent**, avec npm.
- **Une clé API Anthropic**, à créer sur [console.anthropic.com](https://console.anthropic.com).
- **Environ 1 Go d'espace disque** pour les deux modèles locaux.

## Démarrer le projet

```sh
git clone <url-de-ton-depot> transcript-ai
cd transcript-ai/app
npm install
npm run fetch:asr
cp .env.example .env.local
```

`npm run fetch:asr` télécharge la bibliothèque native de transcription, [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp), dans `app/vendor/`. Cette étape ne se fait qu'une fois.

Ouvre ensuite `app/.env.local` et colle ta clé :

```sh
ANTHROPIC_API_KEY=sk-ant-...
CLAUDE_MODEL=claude-opus-5-5
```

Ton CV s'ajoute ensuite dans l'app, voir [Premier lancement](#premier-lancement). Tu peux aussi l'écrire dans un fichier, que git ignore comme `.env.local` :

```sh
cp profile.example.md profile.local.md
```

`app/profile.local.md` remplit ton profil au démarrage, quand il est vide.

Lance l'app :

```sh
npm run dev
```

La barre d'outils apparaît en haut de l'écran. L'app n'a pas d'icône dans le Dock : elle vit dans la barre des menus.

## Premier lancement

1. **Les modèles se téléchargent tout seuls** en arrière-plan depuis Hugging Face : Nemotron, environ 560 Mo, puis Sortformer, environ 140 Mo. Le premier « Écouter » attend la fin du téléchargement.
2. **macOS demande l'accès au micro** au premier « Écouter ». Accepte.
3. **Pour entendre l'autre côté de l'appel**, autorise « Enregistrement de l'écran et de l'audio système » dans Réglages Système, Confidentialité et sécurité. En développement, l'autorisation s'applique à Electron. Relance l'app après l'avoir donnée.
4. **La clé de `.env.local` est relue à chaque démarrage.** Elle est ensuite chiffrée dans le trousseau macOS. Tu peux aussi la changer depuis le menu de la barre des menus, « Clé API… ».
5. **Ajoute ton CV**, avec le bouton « Ajouter ton CV » au centre des réponses, ou celui de la barre d'outils marqué d'une pastille jaune. Choisis un PDF, un fichier Word ou un fichier texte. L'IA en tire ton profil : expériences, projets, compétences, sans tes coordonnées. Chaque réponse s'appuie dessus. Sans clé API, le texte du CV sert tel quel.

## Sur Windows

À chaque push sur `main`, GitHub construit l'app sur une vraie machine Windows. Il teste ensuite l'app packagée : les fenêtres, les clics à la souris, la clé API, la transcription et la séparation des voix.

**Installer l'app :**

1. Sur GitHub, onglet **Actions**, workflow **Windows** : ouvre le dernier run réussi.
2. En bas de la page, section **Artifacts**, télécharge **transcript-ai-windows**, puis décompresse-le.
3. Lance `Transcript-AI-Setup-<version>.exe`. `Transcript-AI-<version>-portable.exe` fonctionne aussi, sans installation.

L'app n'est pas signée, donc Windows affiche « Windows a protégé votre ordinateur ». Clique sur **Informations complémentaires**, puis **Exécuter quand même**.

**Ta clé et ton CV** s'ajoutent dans l'app. Au premier lancement, la barre d'outils affiche deux boutons marqués d'une pastille jaune : la clé ouvre le formulaire de clé API, le CV ouvre le choix du fichier.

**Depuis les sources**, dans PowerShell, avec Git et Node.js 22 ou plus récent :

```powershell
git clone https://github.com/ThibDelbet/transcript.git transcript-ai
cd transcript-ai\app
npm install
npm run fetch:asr
copy .env.example .env.local
npm run dev
```

La suite est la même que sur Mac. `npm run dist:win` construit l'installeur dans `app\release\`.

**Ce qui change par rapport à macOS :**

- **Les raccourcis** utilisent `Ctrl` au lieu de `Cmd`.
- **L'icône de l'app** est dans la zone de notification, à côté de l'horloge, parfois derrière la flèche `^`. Un clic affiche la barre d'outils. Un clic droit ouvre le menu, avec « Clé API… » et le dossier des journaux.
- **Le micro** : dans Paramètres Windows, Confidentialité et sécurité, Microphone, active « Autoriser les applications de bureau à accéder à votre microphone ».
- **Le son de l'appel** ne demande aucune autorisation. L'app enregistre la sortie audio par défaut de Windows, même un casque.
- **Le mode furtif** demande Windows 10 version 2004 ou plus récent.

## Utilisation

Clique sur **Écouter**, puis laisse l'onglet **Réponses** ouvert. Chaque question entendue reçoit sa réponse, sous forme de carte : en haut, qui a posé la question et ce qu'il a dit, puis la réponse à lire. Chaque voix garde sa couleur, dans les réponses comme dans la transcription. Le bouton **Répondre**, en bas du panneau, répond tout de suite à la dernière phrase entendue.

Dans l'onglet **Transcription**, le bouton **Copier** copie toute la conversation, avec qui a dit quoi. Une fois l'écoute arrêtée, il copie la dernière conversation.

| Raccourci | Action |
|---|---|
| `Cmd+Espace` | Afficher et centrer la barre d'outils |
| `Cmd+B` | Masquer ou afficher toutes les fenêtres |
| `Cmd+L` | Écouter, mettre en pause, reprendre |
| `Cmd+Maj+C` | Ouvrir ou fermer les réponses |
| `Cmd+flèches` | Déplacer la barre d'outils |

Sur Windows, `Ctrl` remplace `Cmd`. `Cmd+Espace` peut entrer en conflit avec Spotlight. Quand une autre app a déjà pris un raccourci, le panneau le signale, et tu en choisis un autre dans `settings.json`.

Les réglages courants sont dans l'onglet **Paramètres** du panneau :

- **Réponse automatique** : « Lorsqu'une question est posée », le réglage par défaut, ne répond qu'aux questions de l'autre côté de l'appel et ignore ton micro. « Après chaque pause » répond à toutes les phrases, y compris les tiennes : pratique pour tester seul en parlant dans le micro.
- **Longueur des réponses** : Court, Moyen ou Automatique.
- **Langue de la réunion** et **langue des réponses**, parmi 28 langues.
- **Mode furtif**, activé par défaut.

Pendant un vrai entretien, **porte un casque**. Sinon, le micro réentend l'interlocuteur par les haut-parleurs. L'app reconnaît cet écho et ne lui répond pas, mais il apparaît dans la transcription.

## Personnaliser

**Ton profil.** Dans Paramètres, la ligne « Ton profil » permet de le modifier, par exemple pour ajouter le poste visé, de le remplacer par un autre CV ou de le retirer.

**Les consignes.** La consigne par défaut est `DEFAULT_SYSTEM_PROMPT`, dans [app/shared/types.ts](app/shared/types.ts) : langue, domaine, style oral. Une fois enregistrée, elle vit aussi dans `settings.json`.

**Les raccourcis**, dans `settings.json`, à la clé `shortcuts`.

**Un autre fournisseur d'IA** : menu de la barre des menus, « Clé API… ». Le formulaire propose Claude, OpenAI, OpenRouter et Ollama, ou n'importe quelle adresse compatible OpenAI. Une fois un autre fournisseur choisi, la clé Anthropic de `.env.local` ne le remplace plus au démarrage.

## Où sont les fichiers

| Quoi | Où, sur macOS |
|---|---|
| Réglages | `~/Library/Application Support/Transcript AI/settings.json` |
| Réunions | `~/Library/Application Support/Transcript AI/meetings.json` |
| Modèles locaux | `~/Library/Application Support/Transcript AI/models/` |
| Journal | `~/Library/Application Support/Transcript AI/logs/transcript-ai.log` |
| Transcriptions | `~/Documents/Transcript AI/`, un fichier `.txt` par séance, avec le rapport en tête |

Sur Windows, les quatre premiers sont dans `%APPDATA%\Transcript AI\`, et les transcriptions dans `Documents\Transcript AI\`.

Si tu utilisais l'ancienne version, « Meetingly Perso », son profil et son dossier de transcriptions sont renommés automatiquement au premier lancement.

## Tests et vérifications

Toutes les commandes se lancent depuis `app/` :

| Commande | Vérifie |
|---|---|
| `npm test` | Les tests unitaires |
| `npm run typecheck` | Les types, interface et processus principal |
| `npm run smoke` | Le vrai démarrage d'Electron et des deux fenêtres |
| `npm run smoke:chat` | Un vrai aller-retour avec ta clé API |
| `npm run smoke:listen` | Une vraie séance d'écoute, micro et audio système |

Sur GitHub, le workflow **Windows** lance ces vérifications sur une vraie machine Windows, avec l'app packagée.

## Construire l'app

```sh
cd app
npm run dist
```

Le fichier `.dmg` arrive dans `app/release/`. Sans certificat de développeur Apple, l'app n'est pas signée : sur un autre Mac, il faut l'autoriser une fois dans Réglages Système, Confidentialité et sécurité, « Ouvrir quand même ». La version Windows se construit sur Windows avec `npm run dist:win`, ou par GitHub : voir [Sur Windows](#sur-windows).

Les icônes sont générées depuis `app/build/icon.svg` et `app/build/tray.svg` par `sh scripts/icons.sh`, qui a besoin de Google Chrome. Les traductions se régénèrent avec `node scripts/i18n.mjs extract`, puis `build`.

## Dépannage

- **« Ajoute ta clé API pour obtenir des réponses »** : la clé manque. Remplis `app/.env.local` ou passe par « Clé API… ».
- **« api.anthropic.com rejected the API key »** : la clé est révoquée ou fausse. Remplace-la dans `app/.env.local`, puis relance l'app.
- **Rien n'est transcrit de l'autre côté de l'appel** : l'autorisation d'enregistrement de l'audio système manque, ou l'app n'a pas été relancée après l'avoir donnée.
- **« Aucun texte dans ce PDF »** : c'est un CV scanné, une image sans texte. Exporte ton CV en PDF depuis Word, Google Docs ou Canva, ou choisis le fichier Word.
- **Windows, depuis les sources : la transcription ne démarre pas** : installe le « Microsoft Visual C++ Redistributable » x64, sur le site de Microsoft, puis relance l'app. L'installeur construit par GitHub l'embarque déjà.
- **Pour tout le reste**, le journal donne la cause : menu de la barre des menus, « Ouvrir le dossier des journaux ».

Le fonctionnement interne est décrit dans [docs/architecture.md](docs/architecture.md).

## Licence et origine

Transcript AI est distribué sous licence Apache 2.0, voir [LICENSE](LICENSE). C'est une version modifiée de [Meetingly](https://github.com/iskandaryv/meetingly-ai), également sous Apache 2.0. Les comptes, les forfaits, le serveur relais et la transcription cloud de l'original ont été retirés.

| Composant | Licence |
|---|---|
| [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) | MIT |
| NVIDIA Nemotron 3.5 ASR Streaming, transcription | NVIDIA OpenMDW 1.1 |
| NVIDIA Streaming Sortformer 4spk v2.1, séparation des voix | NVIDIA Open Model License |
