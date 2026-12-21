
const KNOWN = {
  '0111': '1022',
  '0403': '6898',
  '04CC': '0301',
  '0681': '0014',
  '0908': '02DC 02DD 02E6',
  '0E77': '0102 0103 0104 0111 0112 0113 0114 0115 0116 0117 0118 0119 011A 011B 011C 011D 011E 0121 0141 2001 2002 6910',
  '135E': '0020 0021 0022 0023 0024 0025 0026 0027 0028 0122 0123 0320 0322 0323 0325 0326 0329 032A 032B',
  '145C': '1330 1490',
  '147B': '2200 5120',
  '16D0': '0490 0491 0492',
  '16DE': '008E',
  '24D5': '0106',
  '28C2': '0002 0003 0004 0005 0006 0007 0008 000B 000C 000D 000E 000F 0010 0011 0012 0013 0014 0015 0017 001A 001C 001D 001E 001F 0020',
  '2A07': '0001 0002 0003 0004',
  '2D72': '0002',
  '36CE': '0001 0002 0005 0006 0007 0008',
  '7660': '0002 1000',
};

const TIMING = { '0E77:0111': [1000, 100], '145C:1330': [1000, 100] };

const known = new Set(Object.entries(KNOWN).flatMap(([vid, pids]) => pids.split(' ').map((pid) => `${vid}:${pid}`)));
export const KNX_PAIRS = Object.freeze([...known].map((k) => Object.freeze(k.split(':').map((h) => parseInt(h, 16)))));

const key = ({ vendorId, productId }) => [vendorId, productId].map((n) => Number(n).toString(16).toUpperCase().padStart(4, '0')).join(':');

export const isKnxHid = (device) => Boolean(device) && known.has(key(device));

export const timingOf = (device) => TIMING[key(device)]?.slice() ?? null;
