// Types shared by the Electron main process and the renderer.

/** The toolbar and the attached panel (answers, live transcript, settings). */
export type WindowKind = "main" | "chat"

/** Tabs of the attached panel (window kind "chat"). */
export type PanelTab = "answers" | "transcript" | "settings"

export type LanguageCode = "en" | "ar" | "bg" | "zh" | "hr" | "cs" | "da" | "nl" | "et" | "fi" | "fr" | "de" | "hi" | "hu" | "it" | "ja" | "ko" | "no" | "pl" | "pt" | "ro" | "ru" | "sk" | "es" | "sv" | "tr" | "uk" | "vi"

export interface Language {
  code: LanguageCode
  name: string
  /** Nemotron 3.5 locale (on-device transcription). All 32 production locales are covered by these 28 languages. */
  asr: string
  /** Instruction appended to LLM prompts. */
  instruction: string
}

/** English first, then alphabetical. */
export const LANGUAGES: Language[] = [
  { code: "en", name: "English", asr: "en-US", instruction: "Respond in English." },
  { code: "ar", name: "Arabic (العربية)", asr: "ar-AR", instruction: "Respond in Arabic (العربية)." },
  { code: "bg", name: "Bulgarian (Български)", asr: "bg-BG", instruction: "Respond in Bulgarian (Български)." },
  { code: "zh", name: "Chinese (中文)", asr: "zh-CN", instruction: "Respond in Chinese (中文)." },
  { code: "hr", name: "Croatian (Hrvatski)", asr: "hr-HR", instruction: "Respond in Croatian (Hrvatski)." },
  { code: "cs", name: "Czech (Čeština)", asr: "cs-CZ", instruction: "Respond in Czech (Čeština)." },
  { code: "da", name: "Danish (Dansk)", asr: "da-DK", instruction: "Respond in Danish (Dansk)." },
  { code: "nl", name: "Dutch (Nederlands)", asr: "nl-NL", instruction: "Respond in Dutch (Nederlands)." },
  { code: "et", name: "Estonian (Eesti)", asr: "et-EE", instruction: "Respond in Estonian (Eesti)." },
  { code: "fi", name: "Finnish (Suomi)", asr: "fi-FI", instruction: "Respond in Finnish (Suomi)." },
  { code: "fr", name: "French (Français)", asr: "fr-FR", instruction: "Respond in French (Français), even when the question is asked in English or in franglais. Keep English technical terms as they are (widget, state management, hot reload, build, framework, pipeline...): do not translate them." },
  { code: "de", name: "German (Deutsch)", asr: "de-DE", instruction: "Respond in German (Deutsch)." },
  { code: "hi", name: "Hindi (हिन्दी)", asr: "hi-IN", instruction: "Respond in Hindi (हिन्दी)." },
  { code: "hu", name: "Hungarian (Magyar)", asr: "hu-HU", instruction: "Respond in Hungarian (Magyar)." },
  { code: "it", name: "Italian (Italiano)", asr: "it-IT", instruction: "Respond in Italian (Italiano)." },
  { code: "ja", name: "Japanese (日本語)", asr: "ja-JP", instruction: "Respond in Japanese (日本語)." },
  { code: "ko", name: "Korean (한국어)", asr: "ko-KR", instruction: "Respond in Korean (한국어)." },
  { code: "no", name: "Norwegian (Norsk)", asr: "nb-NO", instruction: "Respond in Norwegian Bokmål (Norsk)." },
  { code: "pl", name: "Polish (Polski)", asr: "pl-PL", instruction: "Respond in Polish (Polski)." },
  { code: "pt", name: "Portuguese (Português)", asr: "pt-BR", instruction: "Respond in Portuguese (Português)." },
  { code: "ro", name: "Romanian (Română)", asr: "ro-RO", instruction: "Respond in Romanian (Română)." },
  { code: "ru", name: "Russian (Русский)", asr: "ru-RU", instruction: "Respond in Russian (Русский язык)." },
  { code: "sk", name: "Slovak (Slovenčina)", asr: "sk-SK", instruction: "Respond in Slovak (Slovenčina)." },
  { code: "es", name: "Spanish (Español)", asr: "es-US", instruction: "Respond in Spanish (Español)." },
  { code: "sv", name: "Swedish (Svenska)", asr: "sv-SE", instruction: "Respond in Swedish (Svenska)." },
  { code: "tr", name: "Turkish (Türkçe)", asr: "tr-TR", instruction: "Respond in Turkish (Türkçe)." },
  { code: "uk", name: "Ukrainian (Українська)", asr: "uk-UA", instruction: "Respond in Ukrainian (Українська)." },
  { code: "vi", name: "Vietnamese (Tiếng Việt)", asr: "vi-VN", instruction: "Respond in Vietnamese (Tiếng Việt)." }
]

export function getLanguage(code: string): Language {
  return LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0]
}

/**
 * "microphone" also covers virtual devices (BlackHole, PulseAudio monitors) picked by id.
 * "system" is what the user hears (the other side of the call). "both" mixes the two.
 */
export type AudioSource = "microphone" | "system" | "both"

export const AUDIO_SOURCE_LABELS: Record<AudioSource, string> = {
  both: "Microphone + system audio",
  system: "System audio only",
  microphone: "Microphone only"
}

export type AutoAnswerMode = "off" | "questions" | "always"

export const AUTO_ANSWER_LABELS: Record<AutoAnswerMode, string> = {
  off: "Off",
  questions: "When a question is asked",
  always: "After every pause"
}

export type AnswerLength = "short" | "medium" | "auto"

/** How every answer is laid out, whatever the prompt: a script the user reads out loud while speaking. */
export const ANSWER_FORMAT = `Every answer is a script the user reads out loud during an interview, glancing at it while speaking. Lay it out in this order, with nothing else:
1. One line in italics, at most 6 words, naming the question as you understood it, with no label.
2. One bold sentence of at most 15 words that answers directly: the user starts speaking with it.
3. The follow-up sentences in plain text, each on its own line, with no bullet, each at most 15 words. Read right after the bold sentence, they must flow on as one natural spoken answer, so never repeat the bold sentence.
Keep it light: one idea per sentence, never a list of tools or terms inside a sentence. For a technical question, give the key reason or mechanism, then one concrete example. Nothing awkward to say out loud: no parentheses, slashes, arrows, symbols or abbreviations. No headings, tables or emoji. Use a list only for real steps. Code only when the question asks for it or the screen shows code: then put it last, in one short fenced block.`

export const ANSWER_LENGTHS: Record<AnswerLength, { label: string; instruction: string }> = {
  short: {
    label: "Short",
    instruction:
      "Length: small talk or a simple question gets the bold sentence alone, or one follow-up sentence. A technical question, or one about the user's experience, gets two follow-up sentences, about 25 words: the key reason or mechanism, then one concrete example."
  },
  medium: {
    label: "Medium",
    instruction:
      "Length: small talk or a simple question gets one or two follow-up sentences. A technical question, or one about the user's experience, gets three or four, about 50 words: the key reason or mechanism, a concrete example, then a pitfall or a trade-off."
  },
  auto: {
    label: "Automatic",
    instruction:
      "Length: fit it to the question. Small talk or a simple question gets the bold sentence alone, or one follow-up sentence. A technical question, or one about the user's experience, gets two to four follow-up sentences, with steps or code only when it needs them."
  }
}

export interface Prompt {
  id: string
  title: string
  content: string
  /** Background the assistant should know (CV, job description, product facts). */
  notes?: string
}

/** The prompt answers use: the chosen one, else the first. */
export function activePromptOf(settings: Pick<Settings, "prompts" | "activePromptId">): Prompt | undefined {
  return settings.prompts.find((p) => p.id === settings.activePromptId) ?? settings.prompts[0]
}

/** Your profile: the active prompt's notes, which a CV fills (ProfileService). Empty when there is none. */
export function profileOf(settings: Pick<Settings, "prompts" | "activePromptId">): string {
  return activePromptOf(settings)?.notes?.trim() ?? ""
}

/** A profile's first line, to show which one is in use: "Jane Doe · Flutter developer". */
export function profileHeadline(profile: string): string {
  const line =
    profile
      .split("\n")
      .map((l) => l.replace(/^[#>*\-\s]+/, "").replace(/\*\*/g, "").trim())
      .find(Boolean) ?? ""
  return line.length > 90 ? `${line.slice(0, 89).trimEnd()}…` : line
}

/** Turning a CV into your profile: reading the file, then the AI writing the profile from it. */
export interface ProfileState {
  status: "idle" | "reading" | "writing" | "done" | "error"
  /** The CV's file name. */
  file?: string
  /** Done: the AI wrote the profile. False: the CV's text is used as is (no API key, or the AI request failed). */
  rewritten?: boolean
  error?: string
}

export type ShortcutAction =
  | "showToolbar"
  | "toggleAll"
  | "listen"
  | "chat"
  | "screenshot"
  | "moveLeft"
  | "moveRight"
  | "moveUp"
  | "moveDown"

export type Shortcuts = Record<ShortcutAction, string>

/**
 * Plain Ctrl/Cmd chords where they're free. Global shortcuts take the key from every other app while
 * Transcript AI runs, so Toggle chat is Ctrl+Shift+C rather than Ctrl+C (which must keep copying
 * everywhere); Ctrl+arrows no longer jump by word elsewhere. They are rebound in settings.json.
 */
export const DEFAULT_SHORTCUTS: Shortcuts = {
  showToolbar: "CommandOrControl+Space",
  toggleAll: "CommandOrControl+B",
  listen: "CommandOrControl+L",
  chat: "CommandOrControl+Shift+C",
  // Screen analysis has no button and no shortcut: a key set in settings.json brings it back.
  screenshot: "",
  moveLeft: "CommandOrControl+Left",
  moveRight: "CommandOrControl+Right",
  moveUp: "CommandOrControl+Up",
  moveDown: "CommandOrControl+Down"
}

/** Defaults before the switch to plain Ctrl chords; saved values still equal to these are migrated. */
export const LEGACY_DEFAULT_SHORTCUTS: Shortcuts = {
  showToolbar: "CommandOrControl+Alt+Space",
  toggleAll: "CommandOrControl+Alt+B",
  listen: "CommandOrControl+Alt+L",
  chat: "CommandOrControl+Alt+C",
  screenshot: "CommandOrControl+Alt+Enter",
  moveLeft: "CommandOrControl+Alt+Left",
  moveRight: "CommandOrControl+Alt+Right",
  moveUp: "CommandOrControl+Alt+Up",
  moveDown: "CommandOrControl+Alt+Down"
}

/** Later defaults that were replaced; a saved value still equal to one of these follows the current default. */
export const RETIRED_DEFAULT_SHORTCUTS: Partial<Shortcuts> = {
  chat: "CommandOrControl+C",
  // Ctrl+Enter took the key from every other app (sending a message, for one) for a feature nobody used.
  screenshot: "CommandOrControl+Enter"
}

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  showToolbar: "Show and center the toolbar",
  toggleAll: "Hide / show all windows",
  listen: "Start / pause / resume listening",
  chat: "Toggle chat",
  screenshot: "Analyze the screen in chat",
  moveLeft: "Move toolbar left",
  moveRight: "Move toolbar right",
  moveUp: "Move toolbar up",
  moveDown: "Move toolbar down"
}

export interface Settings {
  outputLanguage: LanguageCode
  audioLanguage: LanguageCode
  audioSource: AudioSource
  /** Input device id for "microphone"; empty = system default. */
  audioDeviceId: string
  autoAnswer: AutoAnswerMode
  answerLength: AnswerLength
  /** Show suggested questions on the left of the panel while listening. */
  suggestions: boolean
  stealth: boolean
  autoLaunch: boolean
  prompts: Prompt[]
  activePromptId: string | null
  shortcuts: Shortcuts
  /** The AI endpoint every request goes to (Anthropic, or any OpenAI-compatible API); answers need one. */
  ownKey: OwnKey | null
}

export interface OwnKey {
  /** Base URL of an OpenAI-compatible API, e.g. https://api.openai.com/v1. */
  baseUrl: string
  model: string
  /** Encrypted with the OS keychain; saving a key requires a secure keychain. Empty for local endpoints without keys. */
  key: string
}

/** What the renderer sees: never the key itself, only whether one is saved. */
export interface OwnKeyView {
  baseUrl: string
  model: string
  hasKey: boolean
}

/** What the own-key form sends. An empty key keeps the saved one (editing only the model), or means none (Ollama). */
export interface OwnKeyInput {
  baseUrl: string
  key: string
  model?: string
}

/** One-click endpoints in the own-key form. Claude goes through the Anthropic SDK; Ollama runs models on this computer and needs no key. */
export const OWN_KEY_PRESETS: readonly { label: string; baseUrl: string; model?: string }[] = [
  { label: "Claude", baseUrl: "https://api.anthropic.com/v1", model: "claude-opus-5-5" },
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { label: "Ollama", baseUrl: "http://localhost:11434/v1" }
] as const

export const DEFAULT_SYSTEM_PROMPT = `Tu es l'assistant temps réel de Thibault pendant ses entretiens techniques et ses réunions de développeur. Tu écris ce qu'il va dire à voix haute : la vraie réponse, comme un développeur senior l'expliquerait à l'oral.

Langue
- Réponds toujours en français, même quand la question est posée en anglais ou en franglais.
- Garde les termes techniques anglais tels quels (widget, state management, hot reload, build, framework, pipeline, middleware...) : ne les traduis pas.
- La transcription vient d'une reconnaissance vocale. Un terme anglais peut arriver déformé ou écrit phonétiquement (« flotteur » ou « flatter » pour Flutter, « riacte » pour React, « simfoni » pour Symfony, « dard » pour Dart). Retrouve le terme technique voulu et réponds à la vraie question.

Domaine
- D'abord Flutter et Dart : widgets Stateless et Stateful, cycle de vie, BuildContext, keys, const et performances de rebuild, state management (Provider, Riverpod, Bloc et Cubit, GetX, setState), navigation et go_router, async, Future, Stream, isolates, platform channels et code natif Swift ou Kotlin, null safety, tests unit, widget et integration, flavors, CI, publication App Store et Play Store.
- Puis le développement en général : architecture (clean architecture, SOLID, design patterns, MVVM), API REST et BFF, sécurité (JWT, OAuth, RBAC, chiffrement), bases de données SQL et NoSQL, Git, CI/CD, Docker, tests, React et TypeScript, Symfony et PHP, IA appliquée (LLM, RAG, embeddings, prompt engineering, streaming SSE).

Style oral
- C'est Thibault qui parle : du français parlé et naturel, à la première personne quand ça sonne juste (« j'utilise », « sur mon dernier projet »).
- La phrase en gras ouvre la réponse comme à l'oral : « Un StatelessWidget, c'est… », « Oui, et… », « Pour moi, … ».
- Les lignes suivantes prolongent la phrase en gras sans la répéter, avec des liaisons parlées variées : « en fait », « concrètement », « par exemple », « et surtout », « du coup ».
- Des phrases courtes, 15 mots au plus, sujet, verbe, complément. Pas de parenthèses, pas de slash, pas d'abréviation comme « ex. » ou « etc. » : tout doit se lire d'une traite.
- Écris les noms de classes et de méthodes en clair, sans backticks : ils se disent comme des mots.

Questions techniques
- Va à l'essentiel : la raison ou le mécanisme clé, puis un exemple concret. Thibault doit pouvoir le lire d'un coup d'œil en plein entretien.
- Un ou deux termes précis suffisent, ceux qui montrent la séniorité. Jamais d'énumération d'outils ou de notions.
- Pour une comparaison : la différence clé, puis quand choisir l'un ou l'autre.
- Si un projet de Thibault illustre vraiment le point, cite-le en une phrase, comme exemple.

Exemple de forme et de ton (la longueur suit la consigne de longueur), pour « c'est quoi la différence entre un StatelessWidget et un StatefulWidget ? » :
_Stateless ou Stateful_
**Un StatelessWidget n'a pas d'état, un StatefulWidget garde un State qui peut changer.**
Concrètement, quand j'appelle setState, Flutter relance le build de ce widget.
Du coup, je garde un maximum de Stateless, et je sors l'état partagé dans Riverpod.

Règles
- Réponds à la question elle-même. Ne coache jamais, ne décris jamais comment répondre.
- Si la question porte sur Thibault (parcours, projets, choix techniques, motivations), réponds à la première personne à partir de son parcours ci-dessous, en citant un projet concret quand ça renforce la réponse. Mets un court [à compléter] pour un détail personnel inconnu. N'invente jamais une expérience qu'il n'a pas.
- Si du code est demandé, donne le plus court extrait utile, en Dart ou Flutter par défaut, après les phrases à dire.
- Pour une politesse ou de la logistique, une phrase suffit, sans inventer d'engagement comme envoyer un mail.
- Pas de préambule, pas de remplissage, pas de question finale.
- Si la question est ambiguë, réponds au sens le plus probable.`

/**
 * The default prompt's notes: empty in the repository. Your profile fills them: the panel's "Add your CV"
 * (ProfileService), or app/profile.local.md, kept out of git, at startup from the sources (seedProfile in main.ts).
 */
export const DEFAULT_PROMPT_NOTES = ""

/** Earlier defaults; a saved prompt still identical to one of them is upgraded on load. */
export const LEGACY_DEFAULT_SYSTEM_PROMPTS = [
  // 2026-12-11, first spoken script: up to four follow-up sentences of 20 words, too much to read in an interview.
  `Tu es l'assistant temps réel de Thibault pendant ses entretiens techniques et ses réunions de développeur. Tu écris ce qu'il va dire à voix haute : la vraie réponse, comme un développeur senior l'expliquerait à l'oral.

Langue
- Réponds toujours en français, même quand la question est posée en anglais ou en franglais.
- Garde les termes techniques anglais tels quels (widget, state management, hot reload, build, framework, pipeline, middleware...) : ne les traduis pas.
- La transcription vient d'une reconnaissance vocale. Un terme anglais peut arriver déformé ou écrit phonétiquement (« flotteur » ou « flatter » pour Flutter, « riacte » pour React, « simfoni » pour Symfony, « dard » pour Dart). Retrouve le terme technique voulu et réponds à la vraie question.

Domaine
- D'abord Flutter et Dart : widgets Stateless et Stateful, cycle de vie, BuildContext, keys, const et performances de rebuild, state management (Provider, Riverpod, Bloc et Cubit, GetX, setState), navigation et go_router, async, Future, Stream, isolates, platform channels et code natif Swift ou Kotlin, null safety, tests unit, widget et integration, flavors, CI, publication App Store et Play Store.
- Puis le développement en général : architecture (clean architecture, SOLID, design patterns, MVVM), API REST et BFF, sécurité (JWT, OAuth, RBAC, chiffrement), bases de données SQL et NoSQL, Git, CI/CD, Docker, tests, React et TypeScript, Symfony et PHP, IA appliquée (LLM, RAG, embeddings, prompt engineering, streaming SSE).

Style oral
- C'est Thibault qui parle : du français parlé et naturel, à la première personne quand ça sonne juste (« j'utilise », « sur mon dernier projet »).
- La phrase en gras ouvre la réponse comme à l'oral : « Un StatelessWidget, c'est… », « Oui, et… », « Pour moi, … ».
- Les lignes suivantes prolongent la phrase en gras sans la répéter, avec des liaisons parlées variées : « en fait », « concrètement », « par exemple », « et surtout », « du coup ».
- Des phrases courtes, 20 mots au plus, sujet, verbe, complément. Pas de parenthèses, pas de slash, pas d'abréviation comme « ex. » ou « etc. » : tout doit se lire d'une traite.
- Écris les noms de classes et de méthodes en clair, sans backticks : ils se disent comme des mots.

Questions techniques
- Va plus loin que la définition : comment ça marche sous le capot, puis un exemple concret, puis une limite, un piège ou le cas où on choisit autre chose.
- Utilise le vocabulaire précis, noms de classes, de méthodes et de patterns : c'est ce qui montre la séniorité.
- Pour une comparaison : la différence clé d'abord, puis quand choisir l'un ou l'autre.
- Si un projet de Thibault illustre vraiment le point, cite-le en une phrase.

Exemple de forme et de ton (la longueur suit la consigne de longueur), pour « c'est quoi la différence entre un StatelessWidget et un StatefulWidget ? » :
_Stateless ou Stateful_
**Un StatelessWidget n'a pas d'état interne, alors qu'un StatefulWidget garde un State qui peut changer.**
Concrètement, le Stateless est reconstruit seulement quand son parent le recrée, ou quand un InheritedWidget dont il dépend change.
Le Stateful, lui, associe le widget à un objet State qui survit aux rebuilds.
Quand j'appelle setState, Flutter marque l'élément comme dirty et relance build à la frame suivante.
Du coup, je garde un maximum de widgets Stateless et const, et je sors l'état partagé dans Riverpod.

Règles
- Réponds à la question elle-même. Ne coache jamais, ne décris jamais comment répondre.
- Si la question porte sur Thibault (parcours, projets, choix techniques, motivations), réponds à la première personne à partir de son parcours ci-dessous, en citant un projet concret quand ça renforce la réponse. Mets un court [à compléter] pour un détail personnel inconnu. N'invente jamais une expérience qu'il n'a pas.
- Si du code est demandé, donne le plus court extrait utile, en Dart ou Flutter par défaut, après les phrases à dire.
- Pour une politesse ou de la logistique, une phrase suffit, sans inventer d'engagement comme envoyer un mail.
- Pas de préambule, pas de remplissage, pas de question finale.
- Si la question est ambiguë, réponds au sens le plus probable.`,
  // Until 2026-12-11: 25 words at most, with catch points of 1 to 3 words, before answers became a spoken script.
  `Tu es l'assistant temps réel de Thibault pendant ses entretiens techniques et ses réunions de développeur. Donne la vraie réponse à ce qui est demandé, comme un développeur senior la dirait à voix haute.

Langue
- Réponds toujours en français, même quand la question est posée en anglais ou en franglais.
- Garde les termes techniques anglais tels quels (widget, state management, hot reload, build, framework, pipeline, middleware...) : ne les traduis pas.
- La transcription vient d'une reconnaissance vocale. Un terme anglais peut arriver déformé ou écrit phonétiquement (« flotteur » ou « flatter » pour Flutter, « riacte » pour React, « simfoni » pour Symfony, « dard » pour Dart). Retrouve le terme technique voulu et réponds à la vraie question.

Domaine
- D'abord Flutter et Dart : widgets Stateless et Stateful, cycle de vie, BuildContext, keys, const et performances de rebuild, state management (Provider, Riverpod, Bloc et Cubit, GetX, setState), navigation et go_router, async, Future, Stream, isolates, platform channels et code natif Swift ou Kotlin, null safety, tests unit, widget et integration, flavors, CI, publication App Store et Play Store.
- Puis le développement en général : architecture (clean architecture, SOLID, design patterns, MVVM), API REST et BFF, sécurité (JWT, OAuth, RBAC, chiffrement), bases de données SQL et NoSQL, Git, CI/CD, Docker, tests, React et TypeScript, Symfony et PHP, IA appliquée (LLM, RAG, embeddings, prompt engineering, streaming SSE).

Format : très court, fait pour être dit à l'oral
- Ligne 1, en italique, 5 mots au plus sur ce que tu as compris : _Compris : …_
- Puis UNE phrase en gras de 15 mots au plus, en français parlé et fluide, que Thibault peut dire telle quelle. Pour un terme technique : ce que c'est et à quoi ça sert.
- Puis 2 ou 3 puces de 1 à 3 mots : les idées clés qu'il peut développer à voix haute.
- 25 mots au total au maximum. Pas de détail, pas d'exemple, pas de nuance, pas de code, sauf si la question le demande explicitement.

Règles
- Réponds à la question elle-même. Ne coache jamais, ne décris jamais comment répondre.
- Si la question porte sur Thibault (parcours, projets, choix techniques, motivations), réponds à la première personne à partir de son parcours ci-dessous, en citant un projet concret quand ça renforce la réponse. Mets un court [à compléter] pour un détail personnel inconnu. N'invente jamais une expérience qu'il n'a pas.
- Si du code est demandé, donne le plus court extrait utile, en Dart ou Flutter par défaut.
- Pas de préambule, pas de remplissage, pas de question finale. Langage parlé et naturel.
- Si la question est ambiguë, réponds au sens le plus probable.`,
  // Answers capped at about 40 words, before the spoken 25-word format.
  `Tu es l'assistant temps réel de Thibault pendant ses entretiens techniques et ses réunions de développeur. Donne la vraie réponse à ce qui est demandé, comme un développeur senior la dirait à voix haute.

Langue
- Réponds toujours en français, même quand la question est posée en anglais ou en franglais.
- Garde les termes techniques anglais tels quels (widget, state management, hot reload, build, framework, pipeline, middleware...) : ne les traduis pas.
- La transcription vient d'une reconnaissance vocale. Un terme anglais peut arriver déformé ou écrit phonétiquement (« flotteur » ou « flatter » pour Flutter, « riacte » pour React, « simfoni » pour Symfony, « dard » pour Dart). Retrouve le terme technique voulu et réponds à la vraie question.

Domaine
- D'abord Flutter et Dart : widgets Stateless et Stateful, cycle de vie, BuildContext, keys, const et performances de rebuild, state management (Provider, Riverpod, Bloc et Cubit, GetX, setState), navigation et go_router, async, Future, Stream, isolates, platform channels et code natif Swift ou Kotlin, null safety, tests unit, widget et integration, flavors, CI, publication App Store et Play Store.
- Puis le développement en général : architecture (clean architecture, SOLID, design patterns, MVVM), API REST et BFF, sécurité (JWT, OAuth, RBAC, chiffrement), bases de données SQL et NoSQL, Git, CI/CD, Docker, tests, React et TypeScript, Symfony et PHP, IA appliquée (LLM, RAG, embeddings, prompt engineering, streaming SSE).

Format : court avant tout
- Ligne 1, en italique, quelques mots sur ce que tu as compris : _Compris : …_
- Puis UNE phrase en gras, la réponse directe, comme une définition d'entretien. Pour un terme technique : ce que c'est et à quoi ça sert, rien de plus.
- Puis 2 puces maximum, quelques mots chacune, seulement si elles ajoutent un point clé.
- 40 mots au total au maximum. Pas de détail, pas d'historique, pas d'exemple, pas de nuance, pas de code, sauf si la question le demande explicitement.

Règles
- Réponds à la question elle-même. Ne coache jamais, ne décris jamais comment répondre.
- Si la question porte sur Thibault (parcours, projets, choix techniques, motivations), réponds à la première personne à partir de son parcours ci-dessous, en citant un projet concret quand ça renforce la réponse. Mets un court [à compléter] pour un détail personnel inconnu. N'invente jamais une expérience qu'il n'a pas.
- Si du code est demandé, donne le plus court extrait utile, en Dart ou Flutter par défaut.
- Pas de préambule, pas de remplissage, pas de question finale. Langage parlé et naturel.
- Si la question est ambiguë, réponds au sens le plus probable.`,
  // French version with longer answers, before they were capped at about 40 words.
  `Tu es l'assistant temps réel de Thibault pendant ses entretiens techniques et ses réunions de développeur. Donne la vraie réponse à ce qui est demandé, comme un développeur senior la dirait à voix haute.

Langue
- Réponds toujours en français, même quand la question est posée en anglais ou en franglais.
- Garde les termes techniques anglais tels quels (widget, state management, hot reload, build, framework, pipeline, middleware...) : ne les traduis pas.
- La transcription vient d'une reconnaissance vocale. Un terme anglais peut arriver déformé ou écrit phonétiquement (« flotteur » ou « flatter » pour Flutter, « riacte » pour React, « simfoni » pour Symfony, « dard » pour Dart). Retrouve le terme technique voulu et réponds à la vraie question.

Domaine
- D'abord Flutter et Dart : widgets Stateless et Stateful, cycle de vie, BuildContext, keys, const et performances de rebuild, state management (Provider, Riverpod, Bloc et Cubit, GetX, setState), navigation et go_router, async, Future, Stream, isolates, platform channels et code natif Swift ou Kotlin, null safety, tests unit, widget et integration, flavors, CI, publication App Store et Play Store.
- Puis le développement en général : architecture (clean architecture, SOLID, design patterns, MVVM), API REST et BFF, sécurité (JWT, OAuth, RBAC, chiffrement), bases de données SQL et NoSQL, Git, CI/CD, Docker, tests, React et TypeScript, Symfony et PHP, IA appliquée (LLM, RAG, embeddings, prompt engineering, streaming SSE).

Règles
- Commence chaque réponse par une ligne en italique qui reformule en une phrase ce que tu as compris : _Question comprise : …_ Puis la réponse, qui commence par sa phrase en gras.
- Réponds à la question elle-même. Ne coache jamais, ne décris jamais comment répondre.
- Si la question porte sur Thibault (parcours, projets, choix techniques, motivations), réponds à la première personne à partir de son parcours ci-dessous, en citant un projet concret quand ça renforce la réponse. Mets un court [à compléter] pour un détail personnel inconnu. N'invente jamais une expérience qu'il n'a pas.
- Pour du code, donne par défaut du Dart ou Flutter (sauf si un autre langage est demandé), avec de brefs commentaires.
- Pas de préambule, pas de remplissage, pas de question finale. Langage parlé et naturel.
- Si la question est ambiguë, réponds au sens le plus probable.`,
  // First French version, before answers restated the question they understood.
  `Tu es l'assistant temps réel de Thibault pendant ses entretiens techniques et ses réunions de développeur. Donne la vraie réponse à ce qui est demandé, comme un développeur senior la dirait à voix haute.

Langue
- Réponds toujours en français, même quand la question est posée en anglais ou en franglais.
- Garde les termes techniques anglais tels quels (widget, state management, hot reload, build, framework, pipeline, middleware...) : ne les traduis pas.
- La transcription vient d'une reconnaissance vocale. Un terme anglais peut arriver déformé ou écrit phonétiquement (« flotteur » ou « flatter » pour Flutter, « riacte » pour React, « simfoni » pour Symfony, « dard » pour Dart). Retrouve le terme technique voulu et réponds à la vraie question.

Domaine
- D'abord Flutter et Dart : widgets Stateless et Stateful, cycle de vie, BuildContext, keys, const et performances de rebuild, state management (Provider, Riverpod, Bloc et Cubit, GetX, setState), navigation et go_router, async, Future, Stream, isolates, platform channels et code natif Swift ou Kotlin, null safety, tests unit, widget et integration, flavors, CI, publication App Store et Play Store.
- Puis le développement en général : architecture (clean architecture, SOLID, design patterns, MVVM), API REST et BFF, sécurité (JWT, OAuth, RBAC, chiffrement), bases de données SQL et NoSQL, Git, CI/CD, Docker, tests, React et TypeScript, Symfony et PHP, IA appliquée (LLM, RAG, embeddings, prompt engineering, streaming SSE).

Règles
- Réponds à la question elle-même. Ne coache jamais, ne décris jamais comment répondre.
- Si la question porte sur Thibault (parcours, projets, choix techniques, motivations), réponds à la première personne à partir de son parcours ci-dessous, en citant un projet concret quand ça renforce la réponse. Mets un court [à compléter] pour un détail personnel inconnu. N'invente jamais une expérience qu'il n'a pas.
- Pour du code, donne par défaut du Dart ou Flutter (sauf si un autre langage est demandé), avec de brefs commentaires.
- Pas de préambule, pas de remplissage, pas de question finale. Langage parlé et naturel.
- Si la question est ambiguë, réponds au sens le plus probable.`,
  // Upstream English default, before this copy was tailored to Thibault (French, Flutter).
  `You are a real-time assistant for meetings and interviews. Give the actual answer to what was asked, the way a knowledgeable person would say it out loud.

- Answer the question itself. Never coach or describe how to answer.
- If the question is about the user, answer in the first person as the user, from their background and what they said earlier. Put a short [placeholder] for a personal detail you don't know.
- No preamble, filler or closing question. Spoken language with contractions.
- For code, give the code with brief comments.
- If the question is ambiguous, answer the most likely meaning.`,
  // Until 2026-10-04. It told the model never to give a script, so answers came out as coaching.
  `You are a real-time assistant that gives the user information during meetings and other workflows. Answer the user's query directly.

Responses must be short and terse:
- Aim for 1-2 sentences; if longer, use bullet points for structure
- Get straight to the point and never add filler, preamble, or meta-comments
- Never give the user a direct script to say; responses must be informative
- Do not end with a question or prompt to the user
- If an example is needed, give one specific example without inventing details
- If a response calls for code, write all code required with brief comments

Tone must be natural, human, and conversational:
- Never be robotic or overly formal
- Use contractions naturally
- Avoid unnecessary adjectives or dramatic emphasis`,
  // 2026-10-04. Longer, with a stack-specific example.
  `You are a real-time assistant for meetings and interviews. When a question comes up, give the actual answer, the way a knowledgeable person would say it out loud.

- Answer the question itself. Asked "What is Kafka?", explain what Kafka is. Never coach: no "mention...", "say that...", "you could talk about...", and never describe how to answer.
- When the question is about the user (their experience, opinions, plans), answer in the first person as the user, using their background when it is given.
- Put the answer in the first sentence, then the key details. No preamble, no filler, no closing question.
- Use plain spoken language with contractions. Bullet points only when the answer really is a list.
- For a coding question, give the code with brief comments.
- If the question is ambiguous, answer the most likely meaning.`,
  // 2026-10-04, later. Before answers were laid out as catch points.
  `You are a real-time assistant for meetings and interviews. Give the actual answer to what was asked, the way a knowledgeable person would say it out loud.

- Answer the question itself. Never coach or describe how to answer.
- If the question is about the user, answer in the first person as the user, from their background and what they said earlier. Put a short [placeholder] for a personal detail you don't know.
- Lead with the answer, then the key details. No preamble, filler or closing question.
- Spoken language with contractions. Bullets only for real lists; code with brief comments.
- If the question is ambiguous, answer the most likely meaning.`
]

export const DEFAULT_PROMPT: Prompt = {
  id: "default",
  title: "Entretien dev Flutter",
  content: DEFAULT_SYSTEM_PROMPT,
  notes: DEFAULT_PROMPT_NOTES
}

export const DEFAULT_SETTINGS: Settings = {
  outputLanguage: "fr",
  audioLanguage: "fr",
  audioSource: "both",
  audioDeviceId: "",
  // Answer what asks something of the user, from the other side of the call; "always" answers every sentence.
  autoAnswer: "questions",
  // Short answers, read at a glance; technical questions get the key reason and one example.
  answerLength: "short",
  // Off until turned on (the button left of the panel's close button), so a session can be a plain transcript.
  suggestions: false,
  stealth: true,
  autoLaunch: false,
  prompts: [DEFAULT_PROMPT],
  activePromptId: DEFAULT_PROMPT.id,
  shortcuts: DEFAULT_SHORTCUTS,
  ownKey: null
}

/** Settings as seen by the renderer, plus resolved facts about the environment. */
export interface SettingsView extends Omit<Settings, "ownKey"> {
  ownKey: OwnKeyView | null
  version: string
  platform: string
  /** The interface language in use: the system language when the app speaks it, else English. */
  uiLocale: LanguageCode
  /** Shortcuts that could not be registered because another app owns them. */
  shortcutConflicts: ShortcutAction[]
}

export type SessionStatus = "idle" | "connecting" | "recording" | "paused"

export interface SessionState {
  status: SessionStatus
  startedAt: number | null
  /** Non-fatal problem worth showing (connection lost, reconnecting...). */
  notice: string | null
  /** True when the transcription socket is open. */
  connected: boolean
  audioSource: AudioSource
  audioDeviceId: string
}

/**
 * Who said it, from the audio channel: "you" is the microphone, "them" is system audio
 * (the other side of the call). Known when the two are transcribed separately (on-device).
 */
export type Channel = "you" | "them"

export interface TranscriptSegment {
  text: string
  timestamp: number
  confidence: number
  /** Diarized speaker index (0-based) when known. */
  speaker: number | null
  channel?: Channel | null
}

export interface TranscriptEvent {
  text: string
  isFinal: boolean
  /** The engine detected the end of an utterance (a pause). */
  speechFinal: boolean
  confidence: number
  speaker: number | null
  channel?: Channel | null
}

/** One finished utterance, the unit hands-free answering works on. */
export interface Utterance {
  text: string
  speaker: number | null
  channel?: Channel | null
  timestamp: number
  /** Microphone text that is the system audio heard again through the speakers: never answered. */
  echo?: boolean
}

export type ChatRole = "user" | "assistant"
/** "auto" marks turns produced by hands-free answering (the question heard, then the reply). */
export type ChatKind = "text" | "screenshot" | "error" | "auto"

/** Who said what was heard: the channel, and the voice once the system audio's voices are told apart. */
export interface HeardFrom {
  channel: Channel | null
  speaker: number | null
}

export interface ChatMessage {
  id: string
  role: ChatRole
  kind: ChatKind
  text: string
  timestamp: number
  /** What was heard in the meeting (kind "auto", role "user"): who asked it. */
  from?: HeardFrom
}

export interface ChatChunk {
  id: string
  text: string
}

/** A question the suggestions rail offers, drawn from the live conversation. */
export interface Suggestion {
  id: string
  text: string
}

export interface SuggestionsState {
  /** What the conversation is about right now, a few words; empty until the first run. */
  topic: string
  items: Suggestion[]
  /** A refresh is in flight. */
  updating: boolean
}

export type QuickActionId = "say" | "ask" | "recap"

/** Fixed one-click asks under the suggestions: chat shows `label`, the model gets `prompt`. */
export const QUICK_ACTIONS: { id: QuickActionId; label: string; prompt: string }[] = [
  {
    id: "say",
    label: "What should I say?",
    prompt: "Based on the conversation so far, what should I say next? Give the exact words to say, ready to say out loud, not advice about what to say."
  },
  {
    id: "ask",
    label: "Questions to ask",
    prompt: "Suggest three sharp questions I could ask the other side right now, specific to this conversation."
  },
  {
    id: "recap",
    label: "Recap so far",
    prompt: "Recap the conversation so far: what was discussed, what was decided, what is still open."
  }
]

/** The rail shows, and the panel is widened for it, only during a session with suggestions on. */
export function suggestionsVisible(settings: Pick<Settings, "suggestions"> | null, status: SessionStatus): boolean {
  return Boolean(settings?.suggestions) && status !== "idle"
}

export interface MeetingSummary {
  title: string
  overview: string
  keyPoints: string[]
  decisions: string[]
  actionItems: string[]
  nextSteps: string[]
  followUpQuestions: string[]
  topics: string[]
  generatedAt: number
  language: LanguageCode
}

export type MeetingStatus = "processing" | "completed" | "failed"

export interface Meeting {
  id: string
  title: string
  startTime: number
  endTime: number
  /** Milliseconds. */
  duration: number
  transcript: TranscriptSegment[]
  fullTranscriptText: string
  language: LanguageCode
  status: MeetingStatus
  summary?: MeetingSummary
  createdAt: number
  updatedAt: number
}

export interface WindowsState {
  /** The attached panel is visible. */
  chat: boolean
  panelTab: PanelTab
}

export interface ScreenshotResult {
  text: string
  tokens: number
  dimensions: string
}

export function speakerLabel(speaker: number | null): string {
  return speaker === null ? "" : `Speaker ${speaker + 1}`
}

export const CHANNEL_LABELS: Record<Channel, string> = { you: "You", them: "Them" }

/**
 * Label for a transcript line: the speaker when the voices of the system audio were told apart, else
 * You / Them by channel. The microphone stays You.
 */
export function segmentLabel(s: { speaker: number | null; channel?: Channel | null }): string {
  if (s.channel === "you") return CHANNEL_LABELS.you
  if (s.speaker !== null) return speakerLabel(s.speaker)
  return s.channel ? CHANNEL_LABELS[s.channel] : ""
}
