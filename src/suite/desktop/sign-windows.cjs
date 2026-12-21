'use strict';

module.exports = async function signWindows(configuration, packager) {
  const { createSignHook } = await import('../../shared/desktop-kit/sign.mjs');
  return createSignHook()(configuration, packager);
};
