import { describe, expect, it } from "vitest";
import { operatorNameError, qualifiesAnsweredCall } from "@/lib/operator-identity";
describe("identificação pessoal", () => {
  it("aceita letras acentuadas, espaços e emojis variados", () => {
    for (const name of ["Igor Kravi", "João 🧑🏽‍💻", "Betânia ❤️", "José 👍🏽"]) expect(operatorNameError(name)).toBeNull();
  });
  it("recusa números e símbolos", () => {
    for (const name of ["Igor 2100", "Igor!", "Igor@", "Igor#", "Igor$", "Igor%", "👍", "", "Igor 1️⃣"]) expect(operatorNameError(name)).not.toBeNull();
  });
});
describe("ranking com mínimo de cinco segundos", () => {
  it("não conta antes de completar cinco segundos", () => expect(qualifiesAnsweredCall("incoming", 1000, 5999)).toBe(false));
  it("conta a partir de cinco segundos conectada", () => expect(qualifiesAnsweredCall("incoming", 1000, 6000)).toBe(true));
  it("não conta chamada sem conexão ou efetuada", () => {
    expect(qualifiesAnsweredCall("incoming", null, 10000)).toBe(false);
    expect(qualifiesAnsweredCall("outgoing", 1000, 10000)).toBe(false);
  });
});
