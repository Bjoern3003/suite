import { APP_TABLE_TEXT_12 } from './apphash-data-12.js';

const ADD_13 = [
  [' IPConfig IP String Tool .', [' IsSecureEnabled ISE Bool - .']],
  [' MaskVersion MV String - .', [
    ' MaxSecurityIndividualAddressEntries MSIAE UInt16 0 .',
    ' MaxSecurityKeyEntries MSKE UInt16 0 .',
    ' MaxSecurityLinkEntries MSLE UInt16 0 .',
    ' MaxTunnelingUserEntries MTUE UInt16 0 .',
    ' MaxUserEntries MUE UInt16 0 .',
  ]],
  [' ReplacesVersions RV String - .', [' TunnelingAddressIndices TAI String - .']],
];

function derive(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.startsWith('ApplicationProgram '));
  let end = lines.findIndex((l, i) => i > start && l && l[0] !== ' ');
  if (end < 0) end = lines.length;
  const block = lines.slice(start + 1, end);
  for (const [anchor, add] of ADD_13) {
    const i = block.indexOf(anchor);
    if (i < 0) throw new Error(`apphash-data-13: Anker „${anchor.trim()}“ fehlt in der Tabelle für Schema 12`);
    block.splice(i + 1, 0, ...add);
  }
  return [...lines.slice(0, start + 1), ...block, ...lines.slice(end)].join('\n');
}

export const APP_TABLE_TEXT_13 = derive(APP_TABLE_TEXT_12);
