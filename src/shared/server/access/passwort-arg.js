
export function nimmOption(extra, name) {
  const opt = `--${name}`;
  const rest = [];
  let wert;
  for (let i = 0; i < extra.length; i++) {
    const a = extra[i];
    if (a === opt) {
      const n = extra[++i];
      if (n === undefined || n === '' || n.startsWith('--')) return { rest, fehler: `${opt} needs a value` };
      wert = n;
    } else if (a.startsWith(`${opt}=`)) {
      wert = a.slice(opt.length + 1);
      if (wert === '') return { rest, fehler: `${opt} needs a value` };
    } else rest.push(a);
  }
  return { wert, rest };
}

export function nimmPasswort(extra) { return nimmOption(extra, 'password'); }

export function nimmHost(extra) { return nimmOption(extra, 'host'); }

export function nimmPort(extra) { return nimmOption(extra, 'port'); }

export function passwortAusArgumenten(argv, env, name) {
  const pw = nimmPasswort(argv);
  if (pw.fehler) return { argv: pw.rest, fehler: pw.fehler };
  if (pw.wert !== undefined) env[name] = pw.wert;
  return { argv: pw.rest };
}

export function nimmInsecure(extra) {
  const rest = extra.filter((a) => a !== '--insecure');
  return { insecure: rest.length !== extra.length, rest };
}
