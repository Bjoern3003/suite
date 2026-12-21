import { APP_TABLE_TEXT_13 } from './apphash-data-13.js';

const EDIT_14 = [
  { element: 'ApplicationProgram', replace: ['MaxSecurityIndividualAddressEntries', 'MaxSecurityKeyEntries', 'MaxSecurityLinkEntries'], lines: [
    ' MaxSecurityGroupKeyTableEntries MSGK UInt16 0 .',
    ' MaxSecurityIndividualAddressEntries MSIAE UInt16 0 .',
    ' MaxSecurityP2PKeyTableEntries MSP2 UInt16 0 .',
  ] },
  { element: 'TypeNumber', after: null, lines: [' Increment I Int64 1 .'] },
  { element: 'TypeFloat', after: 'Encoding', lines: [' Increment I Double 1 .'] },
  { element: 'Parameter', after: 'BitOffset', lines: [' CustomerAdjustable CA Bool 0 .'] },
  { element: 'ParameterRef', after: null, lines: [' CustomerAdjustable CA Bool 0 .'] },
  { element: 'ParameterCalculation', after: 'Language', lines: [
    ' LRTransformationFunc LRF String 1 .',
    ' LRTransformationParameters LRP String 1 .',
    ' RLTransformationFunc RLF String 1 .',
    ' RLTransformationParameters RLP String 1 .',
  ] },
  { element: 'Options', after: null, lines: [
    ' CustomerAdjustableParameters CAP String 0 .',
    ' LegacyPatchManufacturerIdInTaskSegment LPMTS Bool 0 .',
  ] },
  { element: 'Options', after: 'LineCoupler0912NewProgrammingStyle', lines: [
    ' MasterResetOnCRCMismatch MR Bool 0 .',
    ' MaxRoutingApduLength MPAL UInt32 0 .',
    ' NotLoadable NL Bool 0 .',
    ' PromptBeforeFullDownload PBF Bool 0 .',
    ' SupportsExtendedMemoryServices SEMS Bool 0 .',
    ' SupportsExtendedPropertyServices SEPS Bool 0 .',
    ' SupportsIpSystemBroadcast SISB Bool 0 .',
  ] },
  { block: ['TypeColor E 0 -', ' Space S String - .'] },
  { block: ['TypeRawData E 0 -', ' MaxSize M UInt32 - .'] },
  { block: ['ParameterValidation E 0 -', ' Id I ApplProgId - *', ' ValidationFunc VF String - .', ' ValidationParameters VP String 0 .'] },
  { block: ['OnError E 0 -', ' Cause C String - *', ' Ignore I Bool 0 .'] },
  { block: ['Script S 0 S'] },
  { block: ['SecurityRole E 0 -', ' Id I ApplProgId - *', ' Mask M UInt16 - .'] },
  { block: ['BusInterface E 0 -', ' AccessType AT String - .', ' AddressIndex AI UInt16 - .', ' Id I ApplProgId - *'] },
];

const nameOf = (line) => line.trim().split(' ')[0];

function derive(text) {
  const lines = text.split('\n');
  for (const op of EDIT_14) {
    if (op.block) {
      if (lines.some((l) => l && l[0] !== ' ' && nameOf(l) === nameOf(op.block[0]))) throw new Error(`apphash-data-14: Element „${nameOf(op.block[0])}“ gibt es schon`);
      lines.push(...op.block);
      continue;
    }
    const start = lines.findIndex((l) => l && l[0] !== ' ' && nameOf(l) === op.element);
    if (start < 0) throw new Error(`apphash-data-14: Element „${op.element}“ fehlt in der Tabelle für Schema 13`);
    let end = lines.findIndex((l, i) => i > start && l && l[0] !== ' ');
    if (end < 0) end = lines.length;
    const attrAt = (name) => {
      const i = lines.findIndex((l, k) => k > start && k < end && nameOf(l) === name);
      if (i < 0) throw new Error(`apphash-data-14: Anker „${op.element}@${name}“ fehlt in der Tabelle für Schema 13`);
      return i;
    };
    if (op.replace) {
      const at = op.replace.map(attrAt);
      for (const i of [...at].sort((a, b) => b - a)) lines.splice(i, 1);
      lines.splice(Math.min(...at), 0, ...op.lines);
    } else {
      lines.splice(op.after === null ? start + 1 : attrAt(op.after) + 1, 0, ...op.lines);
    }
  }
  return lines.join('\n');
}

export const APP_TABLE_TEXT_14 = derive(APP_TABLE_TEXT_13);
