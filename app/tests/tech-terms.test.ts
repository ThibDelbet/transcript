import { describe, expect, it } from "vitest"
import { fixTechTerms } from "../shared/techTerms"

describe("fixTechTerms", () => {
  it("puts back Flutter terms heard as French words", () => {
    expect(fixTechTerms("c'est quoi un state foule sur flotteur")).toBe("c'est quoi un stateful sur Flutter")
    expect(fixTechTerms("la différence entre stat less et statefull widjets")).toBe("la différence entre stateless et stateful widgets")
    expect(fixTechTerms("tu utilises river pod ou set state")).toBe("tu utilises Riverpod ou setState")
    expect(fixTechTerms("un projet en riacte et simfoni")).toBe("un projet en React et Symfony")
  })

  it("leaves ordinary French alone", () => {
    const text = "Je suis développeur, j'aime les états et la foule ne me dérange pas."
    expect(fixTechTerms(text)).toBe(text)
  })
})
