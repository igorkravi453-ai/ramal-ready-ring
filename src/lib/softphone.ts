export const AUTO_ANSWER_PIN = "1234";
export const DND_ON_CODE = "*78";
export const DND_OFF_CODE = "*79";
export function canDisableAutoAnswer(pin: string) {
  return pin === AUTO_ANSWER_PIN;
}
