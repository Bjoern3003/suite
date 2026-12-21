export function setImageSrc(img, src) {
  if (typeof src === 'string') img.src = src;
  else src?.then((s) => { if (s) img.src = s; });
}
