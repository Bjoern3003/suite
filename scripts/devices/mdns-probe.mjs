import { createMdnsBrowser } from '../../src/devices/discovery/mdns-browser.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';

const COLUMNS = [
  ['Host', (d) => d.hostname], ['IPv4', (d) => d.addresses.join(', ')], ['Interface', (d) => d.interface], ['OpenKNX-SN', (d) => d.serial],
  ['Firmware', (d) => d.firmware], ['Version', (d) => d.version], ['PA', (d) => d.address], ['OTA', (d) => d.otaPort], ['Configured', (d) => (d.configured === null ? null : d.configured ? 'yes' : 'no')],
];

export function table(devices) {
  const rows = devices.map((d) => COLUMNS.map(([, get]) => String(get(d) ?? '-')));
  const widths = COLUMNS.map(([name], i) => Math.max(name.length, ...rows.map((r) => r[i].length)));
  const line = (cells) => cells.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd();
  return [line(COLUMNS.map(([name]) => name)), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

export async function probe({ seconds = 5, browser = createMdnsBrowser(), out = console.log } = {}) {
  const status = await browser.start();
  out(status.interfaces.length ? `Querying _openknx._tcp.local on ${status.interfaces.map((i) => `${i.name} (${i.address})`).join(', ')}` : 'No network interface joined the multicast group');
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  const devices = browser.list();
  const final = browser.status();
  for (const e of final.errors) out(`Note: ${e.interface ? `${e.interface}: ` : ''}${e.message}`);
  browser.stop();
  return { devices, status: final };
}

if (isMain(import.meta.url)) {
  const i = process.argv.indexOf('--seconds');
  const seconds = i > 0 ? Number(process.argv[i + 1]) : 5;
  if (!Number.isFinite(seconds) || seconds <= 0) { console.error('Error: --seconds needs a positive number'); process.exit(2); }
  probe({ seconds }).then(({ devices }) => {
    console.log(devices.length ? `\n${devices.length} OpenKNX device(s) found:\n${table(devices)}` : '\nNo OpenKNX device answered.');
    process.exit(0);
  }).catch((e) => { console.error(`Error: ${e?.message ?? e}`); process.exit(1); });
}
