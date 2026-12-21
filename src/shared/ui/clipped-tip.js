export function spacedText(node) {
  if (!node.children?.length) return (node.textContent ?? '').trim();
  return [...node.childNodes].map((n) => (n.nodeType === 3 ? n.data.trim() : n.nodeType === 1 ? spacedText(n) : '')).filter(Boolean).join(' ');
}

export function clippedTip(host, label = host) {
  const sync = () => {
    const full = spacedText(label);
    if (label.scrollWidth > label.clientWidth && full) host.title = full; else host.removeAttribute('title');
  };
  host.addEventListener('pointerenter', sync);
  return { sync };
}
