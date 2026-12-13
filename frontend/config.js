/**
 * ConceptIQ Runtime Configuration
 * Selects the Render backend API URL when hosted, while preserving localhost fallback for local development.
 */
(function (global) {
  const PRODUCTION_API_BASE_URL = 'https://conceptiq-backend-nmsw.onrender.com/api/v1';
  const hostname = global.location && global.location.hostname ? global.location.hostname : '';
  const protocol = global.location && global.location.protocol ? global.location.protocol : '';
  const isLocalDev =
    protocol === 'file:' ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname === '::1' ||
    hostname === '[::1]';

  const existing = global.CONCEPTIQ_CONFIG || {};
  if (!existing.apiBaseUrl && !isLocalDev) {
    global.CONCEPTIQ_CONFIG = Object.assign({}, existing, {
      apiBaseUrl: PRODUCTION_API_BASE_URL
    });
  } else {
    global.CONCEPTIQ_CONFIG = existing;
  }
})(window);
