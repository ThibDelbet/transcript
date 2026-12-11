# Architecture de Transcript AI

Ce document suit le chemin d'une question, du micro jusqu'à la réponse affichée. Les chemins de fichiers partent de `app/`.

## Vue d'ensemble

```
 Fenêtres (renderer React)              Processus principal (Electron)           Processus de transcription
 ┌──────────────────────────┐  IPC     ┌───────────────────────────────┐        ┌──────────────────────────┐
 │ Barre d'outils (main)    │ ───────▶ │ RecordingSession              │ audio  │ asr-worker               │
 │ Panneau (chat) :         │          │   découpe, pauses, écho       │ ─────▶ │   Nemotron, 2 flux       │
 │   capture micro + audio  │ ◀─────── │ ChatService                   │ ◀───── │   Sortformer, voix       │
 │   réponses, transcription│ événem.  │   réponses automatiques       │ textes └──────────────────────────┘
 └──────────────────────────┘          │ Llm ──▶ API Anthropic ou      │
                                       │         compatible OpenAI     │
                                       └───────────────────────────────┘
```

- **Deux fenêtres** : la barre d'outils, et le panneau attaché dessous, avec les onglets Réponses, Transcription et Paramètres. Voir `electron/windows/WindowManager.ts`. Le mode furtif les masque des captures avec la protection de contenu du système.
- **Le processus principal** tient tout l'état : réglages, séance, conversation. Les fenêtres n'en ont qu'une vue.
- **La transcription** tourne dans un processus utilitaire à part, `electron/asr-worker.ts`. Un plantage natif n'emporte pas l'app.
- **Les messages entre fenêtres et processus principal** sont tous déclarés dans `shared/ipc.ts`, la seule source de vérité. Le preload ne relaie que les canaux listés, et `electron/ipc/guard.ts` refuse un expéditeur inconnu.

## Capture audio

Le panneau capture le son, même caché : `src/lib/audio.ts` et `src/lib/capture.ts`.

- **Gauche** : le micro, c'est-à-dire toi.
- **Droite** : l'audio système, c'est-à-dire l'appel. Sur macOS, il passe par un « tap » CoreAudio que le processus principal accorde sans sélecteur, voir `installSystemAudioHandler` dans `electron/main.ts`. Sur Windows, c'est le loopback de Chromium sur la sortie audio par défaut, sans autorisation.

Les deux sont mélangés en un flux stéréo 16 kHz, 16 bits, envoyé au processus principal par paquets.

## Transcription

`electron/services/localAsr.ts` lance le processus de transcription, qui appelle [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) en FFI avec koffi.

- **Un flux Nemotron par canal**, avec 480 ms d'anticipation. Les blocs de silence numérique ne sont pas envoyés au modèle.
- **Une phrase se termine** après 0,7 s de silence derrière une ponctuation finale, après 1,5 s de silence sinon, ou au bout de 30 s.
- **Les termes techniques anglais** que le modèle écrit à la française, comme « flotteur » pour Flutter, sont corrigés par `shared/techTerms.ts`.

Les modèles sont téléchargés au premier lancement depuis Hugging Face et vérifiés par empreinte SHA-256, voir `electron/services/asrModel.ts`.

Sur Windows, la bibliothèque dépend du runtime Visual C++, absent d'un Windows neuf. Sur une machine Windows, `npm run fetch:asr` en copie les trois DLL à côté d'elle. Le build Windows les installe à côté de `Transcript AI.exe`, où Windows les cherche en premier. Le calcul se fait sur le CPU par défaut, prévisible sur toutes les machines.

## Séparation des voix

Sur l'audio système, plusieurs personnes peuvent parler : un jury, ou une vidéo d'entretien. Le module `electron/services/speakers.ts` contient la logique pure. Le processus de transcription lui fournit Sortformer.

1. **À la fin d'une phrase**, Sortformer analyse son audio. Chaque mot est attribué à la voix qui parlait à son horodatage. Les mots sont reconstitués depuis les jetons horodatés du modèle de transcription.
2. **Pendant une phrase longue**, la même analyse tourne chaque seconde. Dès qu'une autre voix parle depuis 1,2 s, les tours précédents sont envoyés tout de suite. Le flux de transcription continue sans coupure, pour garder son contexte.
3. **Les numéros restent stables pendant toute la séance.** Un extrait de chaque voix déjà entendue est placé devant l'audio analysé, et Sortformer la retrouve.
4. **Un bref parasite**, moins de trois mots en moins de 0,7 s, ne crée pas de nouveau tour.

Sans le modèle Sortformer, ou s'il échoue, la transcription fonctionne comme avant, sans séparation.

## Détection des questions et réponses

`electron/services/session.ts` assemble les phrases et émet trois événements :

- **`transcript`** : le texte en direct, affiché dans l'onglet Transcription.
- **`pause`** : les mots s'arrêtent 0,4 s en pleine phrase. La question est peut-être finie.
- **`utterance`** : une phrase terminée.

Le texte du micro qui répète l'audio système des 20 dernières secondes est marqué comme écho. C'est le micro qui entend les haut-parleurs.

`electron/services/chat.ts` décide quand répondre :

- **Sur une pause**, un filtre bon marché vérifie que le texte peut contenir une question : point d'interrogation, ou tournures comme « c'est quoi », « comment », « explique-moi ». Le modèle reçoit alors le texte, avec la consigne de répondre si la question est complète et d'écrire `[no-answer]` sinon.
- **Sur une phrase terminée**, le comportement dépend du réglage. « Lorsqu'une question est posée », par défaut, laisse le modèle trier et ignore le micro. « Après chaque pause » répond à tout.
- **Ce qui suit une question déjà traitée**, la fin de la phrase ou la réponse d'une autre voix, n'obtient une réponse que s'il pose quelque chose de nouveau.
- **L'écho n'obtient jamais de réponse.**

Le même appel décide et répond. L'app lit le début de la réponse en streaming : `[no-answer]` n'affiche rien, toute autre réponse s'affiche directement.

Chaque message entendu garde son auteur, `from` : le canal et la voix. Une réponse anticipée arrive avant que Sortformer ait identifié la voix, donc son intervenant est complété quand la phrase se termine, par l'événement `chat:updated`. Le panneau affiche chaque question et sa réponse dans une même carte, à la couleur de l'intervenant, voir `src/lib/speakers.ts`. Le modèle reçoit aussi qui a parlé dans l'historique.

## Prompts

Le message système est composé par `composeSystemPrompt`, dans `electron/services/chat.ts`, dans cet ordre :

1. **La consigne du prompt actif**, `DEFAULT_SYSTEM_PROMPT` par défaut.
2. **Ton profil**, les notes du prompt actif. Le bouton « Ajouter ton CV » le remplit, voir [Profil](#profil). `app/profile.local.md`, ignoré par git, remplit aussi un profil vide au démarrage quand l'app tourne depuis les sources.
3. **Le format des réponses**, `ANSWER_FORMAT` : une légende, une phrase en gras, puis des phrases courtes, une par ligne.
4. **La consigne de longueur**, `ANSWER_LENGTHS`.
5. **La langue des réponses.**

S'y ajoutent les 4 000 derniers caractères de la transcription et les 12 derniers messages. Ces valeurs sont dans `shared/types.ts`. Un prompt enregistré identique à un ancien défaut, listé dans `LEGACY_DEFAULT_SYSTEM_PROMPTS`, suit automatiquement le nouveau.

## Profil

Le bouton « Ajouter ton CV » demande un fichier au processus principal, avec la boîte de dialogue du système attachée au panneau.

1. **`electron/services/cv.ts` lit le fichier.** Un PDF passe par PDF.js, via unpdf. Un `.docx` est un zip : le texte vient de `word/document.xml`, lu sans dépendance. Le texte et le Markdown sont lus tels quels.
2. **`electron/services/profile.ts` fait écrire le profil par l'IA**, avec la consigne `PROFILE_INSTRUCTIONS` : un titre « Nom · poste », puis les expériences, projets, compétences et formations, dans la langue du CV, sans coordonnées. Sans clé API, ou si l'appel échoue, le texte du CV sert tel quel.
3. **Le profil devient les notes du prompt actif.** La progression arrive aux fenêtres par l'événement `profile:state`.

Dans Paramètres, la ligne « Ton profil » affiche la première ligne du profil, et permet de le modifier, de le remplacer ou de le retirer.

## Appels à l'IA

`electron/services/llm.ts` envoie chaque requête à la clé configurée :

- **L'API Anthropic**, par son SDK officiel, dans `electron/services/claude.ts`. L'effort est faible pour les réponses en direct, moyen pour l'analyse d'écran et les rapports. Le message système est mis en cache.
- **Toute API compatible OpenAI**, par le client OpenAI : OpenAI, OpenRouter, Ollama.

La clé est chiffrée dans le trousseau du système, voir `electron/services/secretBox.ts`. Elle ne quitte jamais le processus principal. `electron/services/ownKey.ts` la vérifie avec une petite requête avant de l'enregistrer.

## Autres fonctions

- **Questions suggérées**, `electron/services/suggestions.ts` : pendant l'écoute, si le réglage est actif.
- **Analyse d'écran** : désactivée, sans bouton ni raccourci. Un raccourci `screenshot` dans `settings.json` la réactive : une capture part au modèle avec le même message système.
- **Copie de la conversation** : le bouton « Copier » de l'onglet Transcription appelle `transcripts:copy`. Le processus principal copie la séance en cours, ou la dernière réunion enregistrée, une ligne par tour de parole, mise en forme par `shared/conversation.ts`.
- **Rapport de réunion**, `electron/services/reports.ts` : après « Terminer », un résumé est généré puis ajouté en tête du fichier `.txt` de la séance, par `electron/services/transcriptFiles.ts`.
- **Rendu des réponses**, `src/lib/markdown.ts` : un Markdown réduit et sûr, avec une légende discrète, une phrase d'accroche et une ligne par phrase.

## Données

| Fichier | Contenu |
|---|---|
| `settings.json` | Réglages, prompts, raccourcis, clé chiffrée. Normalisé et migré au chargement par `electron/services/settings.ts` |
| `meetings.json` | Les séances terminées, avec transcription et rapport |
| `models/` | Nemotron et Sortformer |
| `logs/transcript-ai.log` | Journal, clés masquées |
| `~/Documents/Transcript AI/` | Un `.txt` par séance, enregistré chaque minute pendant l'écoute |

Les quatre premiers sont dans le dossier de données de l'app : `~/Library/Application Support/Transcript AI/` sur macOS, `%APPDATA%\Transcript AI\` sur Windows.

## Tests

- **`npm test`** : les tests unitaires, dans `tests/`. Ils couvrent le découpage par voix, la détection des questions, l'écho, les réglages, le rendu, les fichiers de transcription et les clés.
- **`npm run smoke`** : lance le vrai Electron dans un profil temporaire et vérifie les fenêtres. Les modes sont décrits en tête de `electron/smoke.ts` : `chat`, `listen`, `asr`, `answers`, `ownkey`, `copy`, `hide`, `shots`… Avec `TAI_SMOKE_EXE`, ils lancent une app packagée.
- **Le workflow Windows**, `.github/workflows/windows.yml` : sur une vraie machine Windows, il construit les installeurs, puis lance ces modes sur l'app packagée. `hardware` y clique avec la vraie souris et tape au vrai clavier. `profile` importe un CV imprimé en PDF par Chromium. `asr` transcrit un dialogue à deux voix généré par la synthèse vocale de Windows.

Les variables d'environnement de développement commencent par `TAI_` :

- **`TAI_LOG_LEVEL`** : le niveau du journal.
- **`TAI_MODEL_DIR`** : le dossier des modèles.
- **`TAI_ASR_BACKEND`** : le moteur de calcul de la transcription.
- **`TAI_AUTOSTART=listen`** : écouter dès le lancement.
- **`TAI_SMOKE…`** : les tests de démarrage.
