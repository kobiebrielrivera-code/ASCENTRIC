import { addSwimSession, getAllSwimSessions, deleteSwimSession } from './db.js';

export const APP_CONFIG = Object.freeze({
  appName: 'SwimProgress',
  fullTitle: 'Personal Athlete Development and Performance Monitoring System',
  defaultCoachingTransitionYear: 2027,
  phase: 3
});

function resolveCoachingEraFromDateString(dateStr, transitionYear = APP_CONFIG.defaultCoachingTransitionYear) {
  const year = Number(String(dateStr).slice(0, 4)) || new Date().getFullYear();
  return year >= transitionYear ? `${transitionYear}+ Era` : `Pre-${transitionYear} Era`;
}

function resolveCurrentCoachingEra(date = new Date(), transitionYear = APP_CONFIG.defaultCoachingTransitionYear) {
  const year = date.getFullYear();
  return year >= transitionYear ? `${transitionYear}+ Era` : `Pre-${transitionYear} Era`;
}

function initEraBadge() {
  const badgeEl = document.getElementById('current-era-badge');
  if (!badgeEl) return;

  badgeEl.textContent = resolveCurrentCoachingEra();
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

function updateOverviewAdherence(sessions) {
  const adherenceEl = document.getElementById('stat-swim-adherence');
  const hintEl = document.getElementById('stat-swim-hint');
  if (!adherenceEl || !hintEl) return;

  if (!sessions.length) {
    adherenceEl.textContent = '--';
    hintEl.textContent = 'Prescribed vs. completed';
    return;
  }

  const totals = sessions.reduce(
    (acc, item) => {
      acc.prescribed += Number(item.prescribedMeters) || 0;
      acc.completed += Number(item.completedMeters) || 0;
      return acc;
    },
    { prescribed: 0, completed: 0 }
  );

  if (totals.prescribed <= 0) {
    adherenceEl.textContent = '--';
    hintEl.textContent = `${sessions.length} session(s) logged`;
    return;
  }

  const pct = Math.round((totals.completed / totals.prescribed) * 100);
  adherenceEl.textContent = `${pct}%`;
  hintEl.textContent = `${totals.completed.toLocaleString()}m / ${totals.prescribed.toLocaleString()}m across ${sessions.length} log(s)`;
}

function renderSwimSessions(sessions) {
  const listEl = document.getElementById('swim-session-list');
  if (!listEl) return;

  listEl.innerHTML = '';

  if (!sessions.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'No swim sessions logged yet. Add your first session above.';
    listEl.appendChild(empty);
    return;
  }

  sessions.forEach((session) => {
    const card = document.createElement('article');
    card.className = 'session-item';

    const main = document.createElement('div');
    main.className = 'session-main';

    const titleRow = document.createElement('div');
    titleRow.className = 'session-title-row';

    const dateSpan = document.createElement('span');
    dateSpan.className = 'session-date';
    dateSpan.textContent = session.date;

    const eraTag = document.createElement('span');
    eraTag.className = 'session-era-tag';
    eraTag.textContent = session.era || resolveCoachingEraFromDateString(session.date);

    const focusTitle = document.createElement('h4');
    focusTitle.className = 'session-focus';
    focusTitle.textContent = session.focus;

    titleRow.append(dateSpan, eraTag, focusTitle);

    const prescribed = Number(session.prescribedMeters) || 0;
    const completed = Number(session.completedMeters) || 0;
    const ratio = prescribed > 0 ? Math.round((completed / prescribed) * 100) : 0;

    const metrics = document.createElement('p');
    metrics.className = 'session-metrics';
    metrics.textContent = `Volume: ${completed.toLocaleString()}m / ${prescribed.toLocaleString()}m (${ratio}%) · Execution: ${session.executionScore}/10`;

    main.append(titleRow, metrics);

    if (session.notes) {
      const notesEl = document.createElement('p');
      notesEl.className = 'session-notes';
      notesEl.textContent = session.notes;
      main.appendChild(notesEl);
    }

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'delete-btn';
    deleteBtn.textContent = 'Delete';
    deleteBtn.addEventListener('click', async () => {
      await deleteSwimSession(session.id);
      await refreshSwimSessions();
    });

    card.append(main, deleteBtn);
    listEl.appendChild(card);
  });
}

async function refreshSwimSessions() {
  const sessions = await getAllSwimSessions();
  renderSwimSessions(sessions);
  updateOverviewAdherence(sessions);
}

function initSwimSessions() {
  const form = document.getElementById('swim-session-form');
  const dateInput = document.getElementById('swim-date');
  const statusEl = document.getElementById('swim-form-status');

  if (dateInput && !dateInput.value) {
    dateInput.value = new Date().toISOString().slice(0, 10);
  }

  if (form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();

      const focus = document.getElementById('swim-focus')?.value.trim() || '';
      const date = document.getElementById('swim-date')?.value || '';
      const prescribedMeters = Number(document.getElementById('swim-prescribed')?.value);
      const completedMeters = Number(document.getElementById('swim-completed')?.value);
      const executionScore = Number(document.getElementById('swim-execution')?.value);
      const notes = document.getElementById('swim-notes')?.value.trim() || '';

      if (!focus || !date || Number.isNaN(prescribedMeters) || Number.isNaN(completedMeters)) {
        if (statusEl) statusEl.textContent = 'Please fill out all required fields.';
        return;
      }

      try {
        await addSwimSession({
          date,
          era: resolveCoachingEraFromDateString(date),
          focus,
          prescribedMeters,
          completedMeters,
          executionScore,
          notes,
          createdAt: new Date().toISOString()
        });

        form.reset();
        if (dateInput) {
          dateInput.value = new Date().toISOString().slice(0, 10);
        }
        const execInput = document.getElementById('swim-execution');
        if (execInput) execInput.value = '8';

        if (statusEl) statusEl.textContent = 'Saved to local IndexedDB.';
        await refreshSwimSessions();
      } catch (err) {
        if (statusEl) statusEl.textContent = err.message || 'Could not save session.';
      }
    });
  }

  refreshSwimSessions().catch((err) => {
    if (statusEl) statusEl.textContent = err.message || 'IndexedDB unavailable.';
  });
}

function initApp() {
  initEraBadge();
  initTabs();
  initSwimSessions();
  console.info(`${APP_CONFIG.appName} Phase ${APP_CONFIG.phase} ready.`);
}

document.addEventListener('DOMContentLoaded', initApp);
