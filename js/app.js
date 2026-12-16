export const APP_CONFIG = Object.freeze({
  appName: 'SwimProgress',
  fullTitle: 'Personal Athlete Development and Performance Monitoring System',
  defaultCoachingTransitionYear: 2027,
  phase: 2
});

function resolveCoachingEra(date = new Date(), transitionYear = APP_CONFIG.defaultCoachingTransitionYear) {
  const year = date.getFullYear();
  return year >= transitionYear ? `${transitionYear}+ Era` : `Pre-${transitionYear} Era`;
}

function initEraBadge() {
  const badgeEl = document.getElementById('current-era-badge');
  if (!badgeEl) return;

  badgeEl.textContent = resolveCoachingEra();
}

function initTabs() {
  const tabButtons = Array.from(document.querySelectorAll('.tab-btn[data-tab]'));
  const panels = Array.from(document.querySelectorAll('.view-panel[id^="panel-"]'));

  if (!tabButtons.length || !panels.length) return;

  function activateTab(targetTab) {
    tabButtons.forEach((btn) => {
      const isMatch = btn.dataset.tab === targetTab;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-selected', String(isMatch));
    });

    panels.forEach((panel) => {
      const isMatch = panel.id === `panel-${targetTab}`;
      panel.classList.toggle('is-active', isMatch);
      panel.hidden = !isMatch;
    });
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.tab;
      if (targetTab) {
        activateTab(targetTab);
      }
    });
  });

  const initiallyActive = tabButtons.find((btn) => btn.classList.contains('is-active'));
  activateTab(initiallyActive?.dataset.tab || 'overview');
}

function initApp() {
  initEraBadge();
  initTabs();
  console.info(`${APP_CONFIG.appName} Phase ${APP_CONFIG.phase} interface ready.`);
}

document.addEventListener('DOMContentLoaded', initApp);
