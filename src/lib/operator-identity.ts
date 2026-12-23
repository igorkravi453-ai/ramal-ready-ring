/** Names are personal identities, never extension numbers or punctuation. */
export function operatorNameError(value: string): string | null {
  const name = value.trim();
  if (!name) return "Informe seu nome para iniciar o plantão.";
  if (!/\p{L}/u.test(name) || /\p{N}/u.test(name) || /[^\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}\s\u200d\ufe0f]/u.test(name)) {
    return "Use somente seu nome (sem números ou símbolos). Emojis são permitidos.";
  }
  return null;
}

export function qualifiesAnsweredCall(direction: string, connectedAt: number | null, now: number): boolean {
  return direction === "incoming" && connectedAt !== null && now - connectedAt >= 5000;
}
