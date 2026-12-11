/**
 * The on-device speech model hears English tech words inside French speech as French-sounding words
 * ("flotteur" for Flutter, "state foule" for stateful). These rules put the real terms back before the
 * transcript is shown and sent to the model. Kept conservative: only spellings that are not everyday French.
 */
const SOURCES: [string, string][] = [
  // Flutter, Dart
  [String.raw`(?:flotteur|flotter|flatter|flutteur|fluteur|flotteure|flutère|fleuteur)`, "Flutter"],
  [String.raw`state[\s-]?(?:full?e?|foule?|fool|foul|fulle)`, "stateful"],
  [String.raw`stat(?:e)?[\s-]?(?:less|lesse|lèsse|laisse)`, "stateless"],
  [String.raw`(?:stèt|stête|stéte)[\s-]?(?:full?|foule?)`, "stateful"],
  [String.raw`(?:stèt|stête|stéte)[\s-]?(?:less|lesse|laisse)`, "stateless"],
  [String.raw`(?:widjet|widjette|ouidjet|ouidget|widgette)(s?)`, "widget$1"],
  [String.raw`build[\s-]?context`, "BuildContext"],
  [String.raw`set[\s-]?state`, "setState"],
  [String.raw`futur(?:e)?[\s-]?builder`, "FutureBuilder"],
  [String.raw`stream[\s-]?builder`, "StreamBuilder"],
  [String.raw`(?:river[\s-]?pod|rivers?[\s-]?pode?|riverpode)`, "Riverpod"],
  [String.raw`go[\s-]router`, "go_router"],
  [String.raw`(?:hot[\s-]?reload|hot[\s-]?ri?load)`, "hot reload"],
  [String.raw`(?:hot[\s-]?restart)`, "hot restart"],
  [String.raw`null[\s-]?safety`, "null safety"],
  [String.raw`(?:isolette|aïsolate|aïsolète)(s?)`, "isolate$1"],
  [String.raw`plat[\s-]?form[\s-]?channel(s?)`, "platform channel$1"],
  [String.raw`(?:cubitt?e?|kioubit)`, "Cubit"],
  // Other stacks from the CV
  [String.raw`(?:riacte?|ri[\s-]?acte?)`, "React"],
  [String.raw`(?:simfoni|simfonie|symfoni|cymphonie)`, "Symfony"],
  [String.raw`java[\s-]script`, "JavaScript"],
  [String.raw`type[\s-]script`, "TypeScript"],
  [String.raw`node[\s-]?j\.?s`, "Node.js"],
  [String.raw`(?:kotline|cotlin|kotlinne)`, "Kotlin"],
  [String.raw`(?:jé[\s-]?double[\s-]?vé[\s-]?té|j\s?w\s?t)`, "JWT"]
]

/** Word boundaries that understand accented letters (JavaScript's \b does not). */
const RULES: [RegExp, string][] = SOURCES.map(([source, replacement]) => [
  new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${source})(?![\p{L}\p{N}_])`, "giu"),
  replacement
])

export function fixTechTerms(text: string): string {
  let out = text
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement)
  return out
}
