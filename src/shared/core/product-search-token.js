export const isProductSearchToken = (v) => typeof v === 'string' && /^rk_\S{3,300}$/.test(v);

export const PRODUCT_SEARCH_URL = 'https://reko.x3muha.de';
