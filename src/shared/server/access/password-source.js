import crypto from 'node:crypto';

export const PASSWORD_LENGTH = 20;
export const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
export const RANDOM_ENV = 'OPENKNX_PASSWORD_RANDOM';

export function randomPassword({ randomInt = crypto.randomInt } = {}) {
  let out = '';
  for (let i = 0; i < PASSWORD_LENGTH; i++) out += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  return out;
}

export const insecureFromEnv = (env = {}) => typeof env.OPENKNX_INSECURE === 'string' && /^(1|true|yes)$/i.test(env.OPENKNX_INSECURE.trim());

export const passwordGivenFromEnv = (env = {}) => (typeof env.OPENKNX_PASSWORD === 'string' ? env.OPENKNX_PASSWORD : '');

export const randomFromEnv = (env = {}) => typeof env[RANDOM_ENV] === 'string' && /^(1|true|yes)$/i.test(env[RANDOM_ENV].trim());

export const throttleOf = (source) => source !== 'random';

export function resolvePassword({ given = '', insecure = false, dev = false, generate = randomPassword } = {}) {
  if (dev) return { password: '', source: 'dev' };
  if (typeof given === 'string' && given !== '') return { password: given, source: 'given' };
  if (insecure) return { password: '', source: 'insecure' };
  return { password: generate(), source: 'random' };
}

export function passwordLines({ source, password = '', tool = 'The server' } = {}) {
  if (source === 'random') {
    return [
      `${tool}: password for this run (random, new at every start): ${password}`,
      `${tool}: to choose your own password use --password <password> or OPENKNX_PASSWORD; to run without one use --insecure or OPENKNX_INSECURE=1`,
    ];
  }
  if (source === 'insecure') return [`Warning: ${tool} runs WITHOUT a password (--insecure / OPENKNX_INSECURE): everybody who can reach the port has full access`];
  if (source === 'given') return [`${tool}: login with password active`];
  return [];
}
