import { N_ } from '../core/i18n.js';

export const GROUP_FIELDS = [
  { key: 'nr', aliases: ['nummer', 'id'], kind: 'num', label: N_('Nummer'), desc: N_('Laufende Nummer des Telegramms (Spalte #)') },
  { key: 'zeit', aliases: ['time'], kind: 'text', label: N_('Zeit'), desc: N_('Zeitstempel, wie in der Spalte Zeit angezeigt') },
  { key: 'richtung', aliases: ['dir'], kind: 'text', label: N_('Dienst'), desc: N_('Spalte Dienst (vom Bus, zum Bus, Stopp)') },
  { key: 'flags', kind: 'text', label: N_('Flags'), desc: N_('Spalte Flags (z. B. W = Wiederholung)') },
  { key: 'prio', aliases: ['prioritaet', 'priority'], kind: 'text', label: N_('Prio'), desc: N_('Priorität des Telegramms (System, Normal, Hoch, Niedrig)') },
  { key: 'pa', aliases: ['phys', 'ia'], kind: 'pa', label: N_('Physikalische Adresse'), desc: N_('Quelladresse sowie die Zieladresse bei Einzeladressierung (1.1.5; 1.1. = Linie)') },
  { key: 'ga', aliases: ['gruppenadresse', 'group'], kind: 'ga', label: N_('Gruppenadresse'), desc: N_('Zieladresse bei Gruppentelegrammen (4/1/2; 4/ = Hauptgruppe, 4/1/ = Mittelgruppe)') },
  { key: 'quelle', aliases: ['src', 'source'], kind: 'pa', label: N_('Quelle'), desc: N_('Quelladresse des Telegramms') },
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Quellname (Gerät) und Zielname (Gruppenadresse bzw. Gerät)') },
  { key: 'typ', aliases: ['type'], kind: 'text', label: N_('Typ'), desc: N_('Spalte Typ (Dienst, z. B. GroupValue_Write)') },
  { key: 'dpt', aliases: ['datentyp'], kind: 'text', label: N_('DPT'), desc: N_('Datenpunkttyp der Gruppenadresse, wie in der Spalte DPT angezeigt') },
  { key: 'wert', aliases: ['value', 'info'], kind: 'text', label: N_('Wert'), desc: N_('Spalte Info: Rohdaten und dekodierter Wert') },
  { key: 'hops', aliases: ['rout', 'routing'], kind: 'num', label: N_('Hop'), desc: N_('Routing-Zähler (Hop)') },
  { key: 'teil', aliases: ['gebaeudeteil', 'part'], kind: 'text', label: N_('Gebäudeteil'), desc: N_('Gebäudeteil (Ort) von Quelle und Ziel laut Projekt') },
  { key: 'funktion', aliases: ['func', 'function'], kind: 'text', label: N_('Gebäudefunktion'), desc: N_('Gebäudefunktion der Zieladresse laut Projekt') },
];
export const BUS_FIELDS = [...GROUP_FIELDS,
  { key: 'ack', kind: 'text', label: N_('Iack'), desc: N_('Bestätigung des Busses zum Rahmen (ACK, NAK, BUSY)') },
  { key: 'ts', aliases: ['stempel'], kind: 'num', freetext: false, label: N_('Zeitstempel'), desc: N_('Zeitstempel der Schnittstelle (Ticks), Spalte Zeitstempel') },
  { key: 'rahmen', aliases: ['frame'], kind: 'text', freetext: false, label: N_('Rahmen'), desc: N_('Rohrahmen in Hex (z. B. rahmen:/^bc/)') },
];
