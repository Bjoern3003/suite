import { addinNameError } from '../../shared/core/addin-data.js';

export function paOfDevice(context) {
  const raw = context?.device?.addressRaw?.();
  return Number.isInteger(raw) && raw >= 0 && raw <= 0xffff ? raw : null;
}

export const bmpName = (pa, n) => `${pa}-Symbol_${n}_bmp`;
export const dataName = (pa, n) => `${pa}-Symbol_${n}_data`;
export const libName = (pa) => `${pa}-Lib`;
export const sentName = (pa) => {
  if (pa === null || pa === undefined || pa === '') return null;
  const name = `${pa}-Sent`;
  return addinNameError(name) === null ? name : null;
};

export function slotOfName(pa, name) {
  const m = new RegExp(`^${pa}-Symbol_(\\d+)_(?:bmp|data)$`).exec(String(name ?? ''));
  return m ? Number(m[1]) : null;
}
