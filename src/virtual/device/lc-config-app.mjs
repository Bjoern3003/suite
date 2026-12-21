import { lcConfigAppCode, LC_APP_CODE_ADDRESS } from '../bridge/editor-core.mjs';

export { lcConfigAppCode, LC_APP_CODE_ADDRESS };

export function lcConfigAppPresent(mask, mem) {
  const code = lcConfigAppCode(mask);
  if (!code) return false;
  for (let i = 0; i < code.length; i++) if (mem[LC_APP_CODE_ADDRESS + i] !== code[i]) return false;
  return true;
}
