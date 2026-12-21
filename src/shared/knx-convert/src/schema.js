export const NS_PREFIX = 'http://knx.org/xml/project/';
export const ETS5_SCHEMA = 20;
export const ETS6_SCHEMA = 23;
export const SCHEMA_MIN_PRODUCT = 10;
export const SCHEMA_MIN_PROJECT = 12;
export const SCHEMA_MIN = SCHEMA_MIN_PROJECT;
export const SCHEMA_MAX = ETS6_SCHEMA;
export const SCHEMA_CHAIN = Object.freeze([12, 13, 14, 20, 21, 22, 23]);
export function nextSchema(n, chain = SCHEMA_CHAIN) {
  const i = chain.indexOf(Number(n));
  return i >= 0 && i < chain.length - 1 ? chain[i + 1] : null;
}
export const ns = (schema) => `${NS_PREFIX}${schema}`;

export const ETS6_HEAD = Object.freeze({ createdBy: 'ETS6', toolVersion: '6.4.8718.0' });

export const schemaOfXml = (text) => {
  const m = /xmlns="http:\/\/knx\.org\/xml\/project\/(\d+)"/.exec(String(text ?? '').slice(0, 3000));
  return m ? Number(m[1]) : null;
};

export const bumpNamespace = (text, to) => text.replace(
  /^([\s\S]{0,3000}?<KNX\b[^>]*?\bxmlns=")http:\/\/knx\.org\/xml\/project\/\d+(")/,
  (_, a, b) => `${a}${ns(to)}${b}`,
);

export const setToolHead = (text, head) => text.replace(
  /^([\s\S]{0,3000}?<KNX\b)([^>]*?)(\/?>)/,
  (_, a, attrs, c) => `${a}${attrs
    .replace(/(\bCreatedBy=")[^"]*(")/, `$1${head.createdBy}$2`)
    .replace(/(\bToolVersion=")[^"]*(")/, `$1${head.toolVersion}$2`)}${c}`,
);
