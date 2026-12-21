
const isLetter = (c) => /\p{L}/u.test(c);
const isDigit = (c) => /\p{Nd}/u.test(c);
const isUpper = (c) => c !== c.toLowerCase() && c === c.toUpperCase();
const isLower = (c) => c !== c.toUpperCase() && c === c.toLowerCase();
const isLetterOrDigit = (c) => isLetter(c) || isDigit(c);

function classFactor(chars, pred) {
  const hit = chars.filter(pred);
  return 1 + (Math.max(new Set(hit).size, 1) - 1) / Math.max(hit.length, 1) ** 2;
}

export function weightedEntropy(password) {
  const chars = [...String(password ?? '')];
  const upper = chars.some(isUpper);
  const lower = chars.some(isLower);
  const digit = chars.some(isDigit);
  const special = chars.some((c) => !isLetterOrDigit(c)) || chars.some((c) => isLetter(c) && !isLower(c) && !isUpper(c));
  const alphabet = (upper ? 26 : 0) + (lower ? 26 : 0) + (digit ? 10 : 0) + (special ? 24 : 0);
  const entropy = alphabet ? Math.log2(alphabet) * chars.length : 0;
  const length = Math.atan(chars.length * 0.125) / Math.atan(1);
  const criteria = ([upper, lower, digit, special].filter(Boolean).length + 7) * 0.125;
  const variance = 0.2 * classFactor(chars, isUpper) + 0.2 * classFactor(chars, isLower) + 0.1 * classFactor(chars, isDigit) + 0.5 * classFactor(chars, (c) => !isLetterOrDigit(c));
  return entropy * length * criteria * variance;
}

export const STRENGTH_REFERENCE = weightedEntropy('Aa1!Aa1!');

export function passwordStrengthValue(password) {
  return Math.log2(4 * weightedEntropy(password) / STRENGTH_REFERENCE);
}

export function passwordStrengthLevel(value) {
  return value < 1 ? 'weak' : value < 2 ? 'okay' : value < 3 ? 'good' : 'verygood';
}

export function passwordStrengthWidth(value, width) {
  return Math.max(Math.min(Math.floor(value * width / 4), width), 2);
}
