export const APP_CONFIG = Object.freeze({
  appName: 'SwimProgress',
  fullTitle: 'Personal Athlete Development and Performance Monitoring System',
  defaultCoachingTransitionYear: 2027,
  phase: 1
});

function verifyFoundation() {
  const jsStatusEl = document.getElementById('js-status');
  const idbStatusEl = document.getElementById('idb-status');
  const yearEl = document.getElementById('transition-year');

  if (yearEl) {
    yearEl.textContent = String(APP_CONFIG.defaultCoachingTransitionYear);
  }

  if (jsStatusEl) {
    jsStatusEl.textContent = 'JavaScript ES module loaded successfully';
  }

  if (idbStatusEl) {
    if ('indexedDB' in window) {
      idbStatusEl.textContent = 'IndexedDB is available in this browser';
    } else {
      idbStatusEl.textContent = 'IndexedDB is NOT supported in this browser';
    }
  }

  console.info(`${APP_CONFIG.appName} Phase ${APP_CONFIG.phase} initialized.`);
}

document.addEventListener('DOMContentLoaded', verifyFoundation);
