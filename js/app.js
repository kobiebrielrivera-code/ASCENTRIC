(function () {
  const { loadStore, addStore, deleteStore } = window.SwimDB;
  const {
    getGymModeMeta,
    parseTimeToSec,
    formatSec,
    formatExactSec,
    buildMeterLabels,
    computeSwimAnalysis,
  } = window.SwimTargets;

  const state = {
    swim: loadStore('swim'),
    gym: loadStore('gym'),
    meets: loadStore('meets'),
    selectedSwimId: null,
    selectedGymId: null,
    expandedSwimId: null,
    expandedGymId: null,
  };

  const chartState = {
    'swim-line': { source: 'laps', stepCount: Infinity, playing: false, timer: null, hoverIdx: null, series: { laps: null, sessions: null } },
    'gym-line': { source: 'laps', stepCount: Infinity, playing: false, timer: null, hoverIdx: null, series: { laps: null, sessions: null } },
  };

  let activeModalKey = null;
  let modalZoomed = false;

  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function sessionSortKey(item) {
    const datePart = Date.parse((item.date || '') + 'T12:00:00') || 0;
    const idNum = Number(item.id) || 0;
    return datePart * 1e6 + (idNum % 1e6);
  }

  function formatShortDate(iso) {
    if (!iso) return '--';
    const p = iso.split('-');
    return p.length === 3 ? p[1] + '/' + p[2] : iso;
  }

  function setWarning(el, msg) {
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function extractSwimDetails(text) {
    const lines = String(text || '').split(/\r?\n/);
    const allTimes = [];
    const mainTimes = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const groups = line.match(/\(([^)]+)\)/g) || [];
      const lineTimes = [];
      for (const g of groups) {
        for (const tok of g.slice(1, -1).split(/[,/]/)) {
          const v = parseTimeToSec(tok);
          if (v !== null && v >= 10 && v <= 600) {
            lineTimes.push(v);
            allTimes.push(v);
          }
        }
      }
      if (lineTimes.length && /\b(main|race|pace|threshold|goal|test|dive|start)\b/i.test(line)) {
        mainTimes.push.apply(mainTimes, lineTimes);
      }
    }
    return { times: allTimes, mainTimes: mainTimes.length ? mainTimes : allTimes };
  }

  function extractGymDetails(text) {
    const lines = String(text || '').split(/\r?\n/);
    const allLoads = [];
    const workingLoads = [];
    const re = /(\d+(?:\.\d+)?)\s*kg/gi;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const isAcc = /\b(face pull|band|rotation|warmup|warm-up|mobility|stretch|cooldown|cool-down)\b/i.test(line);
      let m;
      while ((m = re.exec(line)) !== null) {
        const kg = Number(m[1]);
        allLoads.push(kg);
        if (!isAcc && kg >= 30) workingLoads.push(kg);
      }
      re.lastIndex = 0;
    }
    return { loads: allLoads, workingLoads: workingLoads.length ? workingLoads : allLoads };
  }

  function drawChart(canvas, spec, st, hoverIdx) {
    if (!canvas || !spec) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const baseW = Number(canvas.getAttribute('width') || 960);
    const baseH = Number(canvas.getAttribute('height') || 320);
    canvas.width = Math.round(baseW * dpr);
    canvas.height = Math.round(baseH * dpr);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const vals = spec.values || [];
    const lbls = spec.labels || [];
    if (!vals.length) {
      ctx.fillStyle = '#64748b';
      ctx.font = 14 * dpr + 'px system-ui, sans-serif';
      ctx.fillText('No data yet — log a workout with splits and click Save & Analyze.', 24 * dpr, canvas.height / 2);
      canvas._pts = [];
      return;
    }

    const shown = Math.max(1, Math.min(vals.length, st.stepCount));
    const pad = { top: 32 * dpr, right: 28 * dpr, bottom: 56 * dpr, left: 78 * dpr };
    const plotW = Math.max(40, canvas.width - pad.left - pad.right);
    const plotH = Math.max(40, canvas.height - pad.top - pad.bottom);

    const targetCurve = Array.isArray(spec.targetCurve) && spec.targetCurve.length === vals.length ? spec.targetCurve : null;
    const scaleVals = vals.slice();
    if (targetCurve) scaleVals.push.apply(scaleVals, targetCurve);
    if (Number.isFinite(spec.targetValue)) scaleVals.push(spec.targetValue);

    const rawMin = Math.min.apply(null, scaleVals);
    const rawMax = Math.max.apply(null, scaleVals);
    const padRange = Math.max((rawMax - rawMin) * 0.14, rawMax * 0.04, 1);
    const minV = Math.max(0, rawMin - padRange);
    const maxV = rawMax + padRange;
    const span = maxV - minV || 1;

    const toY = (v) => pad.top + plotH - ((v - minV) / span) * plotH;
    const toX = (i) => (vals.length === 1 ? pad.left + plotW / 2 : pad.left + (i / (vals.length - 1)) * plotW);

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1 * dpr;
    ctx.fillStyle = '#475569';
    ctx.font = 11 * dpr + 'px system-ui, sans-serif';
    ctx.textAlign = 'right';
    for (let t = 0; t <= 4; t++) {
      const v = minV + (t / 4) * span;
      const y = toY(v);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(canvas.width - pad.right, y);
      ctx.stroke();
      const label = spec.formatAxisY ? spec.formatAxisY(v) : spec.formatY ? spec.formatY(v) : v.toFixed(1);
      ctx.fillText(label, pad.left - 8 * dpr, y + 4 * dpr);
    }

    if (targetCurve) {
      const tPts = targetCurve.map((v, i) => ({ x: toX(i), y: toY(v), v }));
      ctx.save();
      ctx.setLineDash([6 * dpr, 5 * dpr]);
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      tPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#b45309';
      ctx.font = 'bold ' + 11 * dpr + 'px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(spec.targetLabel || 'Target Curve', pad.left + 8 * dpr, Math.max(pad.top - 8 * dpr, tPts[0].y - 6 * dpr));
      ctx.restore();
    } else if (Number.isFinite(spec.targetValue)) {
      const ty = toY(spec.targetValue);
      ctx.save();
      ctx.setLineDash([6 * dpr, 5 * dpr]);
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.moveTo(pad.left, ty);
      ctx.lineTo(canvas.width - pad.right, ty);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#b45309';
      ctx.font = 'bold ' + 11 * dpr + 'px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(spec.targetLabel || 'Target', pad.left + 8 * dpr, Math.max(pad.top - 8 * dpr, ty - 6 * dpr));
      ctx.restore();
    }

    const pts = vals.slice(0, shown).map((v, i) => ({
      x: toX(i),
      y: toY(v),
      v,
      target: targetCurve ? targetCurve[i] : spec.targetValue,
      label: lbls[i] || '#' + (i + 1),
    }));
    ctx.strokeStyle = spec.color || '#0b5cab';
    ctx.lineWidth = 3 * dpr;
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();

    pts.forEach((p, i) => {
      ctx.fillStyle = i === hoverIdx ? '#0f172a' : spec.color || '#0b5cab';
      ctx.beginPath();
      ctx.arc(p.x, p.y, (i === hoverIdx ? 6.5 : 4.5) * dpr, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.fillStyle = '#475569';
    ctx.font = 11 * dpr + 'px system-ui, sans-serif';
    ctx.textAlign = 'center';
    lbls.forEach((l, i) => {
      ctx.fillText(l, toX(i), canvas.height - pad.bottom + 20 * dpr);
    });

    if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < pts.length) {
      const p = pts[hoverIdx];
      const valStr = spec.formatY ? spec.formatY(p.v) : String(p.v);
      const deltaStr = Number.isFinite(p.target)
        ? ' (' + (p.v - p.target >= 0 ? '+' : '') + (p.v - p.target).toFixed(2) + 's vs target)'
        : '';
      const text = p.label + ': ' + valStr + deltaStr;
      ctx.font = 12 * dpr + 'px system-ui, sans-serif';
      const w = ctx.measureText(text).width + 16 * dpr;
      const boxX = Math.min(Math.max(pad.left, p.x - w / 2), canvas.width - pad.right - w);
      const boxY = Math.max(6 * dpr, p.y - 34 * dpr);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(boxX, boxY, w, 24 * dpr);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.fillText(text, boxX + 8 * dpr, boxY + 16 * dpr);
    }

    canvas._pts = pts;
    canvas._spec = spec;
    canvas._st = st;
  }

  function attachHover(canvas, getKey) {
    if (!canvas) return;
    canvas.addEventListener('mousemove', (e) => {
      const key = typeof getKey === 'function' ? getKey() : getKey;
      const st = chartState[key];
      if (!st) return;
      const pts = canvas._pts || [];
      if (!pts.length) return;
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / Math.max(1, rect.width);
      const scaleY = canvas.height / Math.max(1, rect.height);
      const mx = (e.clientX - rect.left) * scaleX;
      const my = (e.clientY - rect.top) * scaleY;
      let bestIdx = null;
      let bestDist = 42 * (window.devicePixelRatio || 1);
      pts.forEach((p, i) => {
        const d = Math.hypot(p.x - mx, p.y - my);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      });
      if (st.hoverIdx !== bestIdx) {
        st.hoverIdx = bestIdx;
        drawChart(canvas, canvas._spec, canvas._st, bestIdx);
      }
    });
    canvas.addEventListener('mouseleave', () => {
      const key = typeof getKey === 'function' ? getKey() : getKey;
      const st = chartState[key];
      if (!st) return;
      st.hoverIdx = null;
      drawChart(canvas, canvas._spec, canvas._st, null);
    });
  }

  function getActiveSpec(key) {
    return chartState[key].series[chartState[key].source] || { values: [], labels: [] };
  }

  function stopPlayback(key) {
    const st = chartState[key];
    st.playing = false;
    if (st.timer) {
      clearInterval(st.timer);
      st.timer = null;
    }
    const btn = document.querySelector('[data-lap-controls="' + key + '"] [data-action="play"]');
    if (btn) {
      btn.textContent = 'Play';
      btn.classList.remove('is-playing');
    }
    if (activeModalKey === key) {
      const mb = document.getElementById('modal-play');
      if (mb) mb.textContent = 'Play';
    }
  }

  function syncChart(key) {
    const st = chartState[key];
    const spec = getActiveSpec(key);
    const total = spec.values.length;
    const shown = total ? Math.max(1, Math.min(total, st.stepCount)) : 0;

    const controls = document.querySelector('[data-lap-controls="' + key + '"]');
    if (controls) {
      const slider = controls.querySelector('.lap-slider');
      const readout = controls.querySelector('.lap-readout');
      if (slider) {
        slider.max = String(Math.max(1, total));
        slider.value = String(Math.max(1, shown));
        slider.disabled = total === 0;
      }
      if (readout) readout.textContent = total ? (spec.unitLabel || 'Item') + ' ' + shown + ' / ' + total : '0 / 0';
    }

    const canvas = document.getElementById(key + '-canvas');
    drawChart(canvas, spec, st, st.hoverIdx);
    if (activeModalKey === key) drawChart(document.getElementById('chart-modal-canvas'), spec, st, st.hoverIdx);
  }

  function setChartSeries(key, series, resetStep) {
    stopPlayback(key);
    chartState[key].series = series;
    if (resetStep) chartState[key].stepCount = Infinity;
    syncChart(key);
  }

  function renderSwim(resetStep) {
    const container = document.getElementById('swim-logs');
    const summary = document.getElementById('swim-target-summary');
    const listEl = document.getElementById('swim-target-list');
    const pill = document.getElementById('swim-match-pill');

    if (!state.swim.length) {
      pill.textContent = '0 logged';
      summary.textContent = 'Log a swim workout with times to see pacing targets.';
      summary.classList.add('muted');
      listEl.innerHTML = '';
      container.innerHTML = '<p class="muted">No swim workouts logged yet.</p>';
      setChartSeries('swim-line', { laps: null, sessions: null }, resetStep);
      return;
    }

    const chrono = state.swim.slice().sort((a, b) => sessionSortKey(a) - sessionSortKey(b));
    const latest = chrono[chrono.length - 1];
    const active = chrono.find((x) => x.id === state.selectedSwimId) || latest;
    const analysis = computeSwimAnalysis(active, state.swim, state.gym);

    pill.textContent = state.swim.length + ' logged';
    if (analysis) {
      summary.classList.remove('muted');
      summary.textContent = analysis.targetRangeText + ' · ' + analysis.sourceLabel;
      const splitRows = (analysis.targetSplits || [])
        .map((s) => '<li>' + escapeHtml(s.label) + ': ' + escapeHtml(s.formatted) + '</li>')
        .join('');
      listEl.innerHTML =
        '<li>Time: ' + escapeHtml(formatExactSec(analysis.actualTotal)) + '</li>' +
        '<li>Best split: ' + escapeHtml(formatExactSec(analysis.best)) + '</li>' +
        (splitRows ? '<li>Splits:<ul>' + splitRows + '</ul></li>' : '');
    } else {
      summary.classList.add('muted');
      summary.textContent = 'Add parenthesized times like (30.2, 29.8, 29.4, 28.6) for targets.';
      listEl.innerHTML = '';
    }

    const times = active.times || [];
    const meterInfo = buildMeterLabels(active.workout, times.length, active.course);
    setChartSeries('swim-line', {
      laps: {
        color: '#0b5cab',
        unitLabel: 'Meter',
        targetCurve: analysis ? analysis.curve : undefined,
        targetLabel: analysis ? 'Target (' + analysis.sourceLabel + ')' : undefined,
        labels: meterInfo.labels,
        values: times,
        formatY: formatExactSec,
        formatAxisY: formatSec,
      },
      sessions: {
        color: '#0b5cab',
        unitLabel: 'Session',
        targetValue: analysis ? analysis.referenceTotal : undefined,
        targetLabel: analysis ? 'Target Total ' + formatExactSec(analysis.referenceTotal) : undefined,
        labels: chrono.map((x) => formatShortDate(x.date)),
        values: chrono.map((x) => {
          const arr = x.mainTimes && x.mainTimes.length ? x.mainTimes : x.times || [];
          return arr.reduce((a, b) => a + b, 0);
        }),
        formatY: formatExactSec,
        formatAxisY: formatSec,
      },
    }, resetStep);

    container.innerHTML = chrono.slice().reverse().map((item) => {
      const itemAnalysis = computeSwimAnalysis(item, state.swim, state.gym);
      const expanded = state.expandedSwimId === item.id;
      const selected = item.id === active.id;
      return (
        '<article class="log-item ' + (selected ? 'is-selected' : '') + '">' +
          '<div class="log-top">' +
            '<strong>' + escapeHtml(item.date) + ' · ' + escapeHtml(item.course) + ' · Score ' + escapeHtml(item.score) + '/10' + (selected ? ' · Viewing' : '') + '</strong>' +
            '<div class="actions">' +
              '<button type="button" class="btn-mini ' + (expanded ? 'is-active' : '') + '" data-inspect-swim="' + item.id + '">' + (expanded ? 'Hide Analysis' : 'Analyze') + '</button>' +
              '<button type="button" class="btn-danger" data-delete-swim="' + item.id + '">Delete</button>' +
            '</div>' +
          '</div>' +
          '<div class="muted">Goal: ' + escapeHtml(item.goal || '') + '</div>' +
          '<pre class="log-workout">' + escapeHtml(item.workout || '') + '</pre>' +
          (expanded
            ? '<div class="log-analysis">' +
                (itemAnalysis
                  ? '<strong>' + escapeHtml(itemAnalysis.summary) + '</strong>' +
                    '<span class="formula-line">' + escapeHtml(itemAnalysis.formulaText) + '</span>' +
                    '<span class="muted">' + escapeHtml(itemAnalysis.detail) + '</span>'
                  : '<span class="muted">No splits found.</span>') +
              '</div>'
            : '') +
        '</article>'
      );
    }).join('');

    container.querySelectorAll('[data-inspect-swim]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-inspect-swim'));
        state.selectedSwimId = id;
        state.expandedSwimId = state.expandedSwimId === id ? null : id;
        chartState['swim-line'].source = 'laps';
        renderSwim(true);
        document.getElementById('swim-line-canvas').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });

    container.querySelectorAll('[data-delete-swim]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-delete-swim'));
        deleteStore('swim', id);
        state.swim = loadStore('swim');
        if (state.selectedSwimId === id) state.selectedSwimId = null;
        if (state.expandedSwimId === id) state.expandedSwimId = null;
        renderSwim(true);
      });
    });
  }

  function renderGym(resetStep) {
    const container = document.getElementById('gym-logs');
    const summary = document.getElementById('gym-target-summary');
    const listEl = document.getElementById('gym-target-list');
    const pill = document.getElementById('gym-match-pill');

    if (!state.gym.length) {
      pill.textContent = '0 logged';
      summary.textContent = 'Log a gym workout with loads/reps to see next-session targets.';
      listEl.innerHTML = '';
      container.innerHTML = '<p class="muted">No gym workouts logged yet.</p>';
      setChartSeries('gym-line', { laps: null, sessions: null }, resetStep);
      return;
    }

    const chrono = state.gym.slice().sort((a, b) => sessionSortKey(a) - sessionSortKey(b));
    const latest = chrono[chrono.length - 1];
    const active = chrono.find((x) => x.id === state.selectedGymId) || latest;
    const mode = getGymModeMeta(active.aggression || 'push');
    const loads = active.workingLoads && active.workingLoads.length ? active.workingLoads : active.loads || [];
    const topLoad = loads.length ? Math.max.apply(null, loads) : null;

    pill.textContent = state.gym.length + ' logged';
    summary.textContent = topLoad
      ? (topLoad * mode.mult).toFixed(1) + 'kg (' + mode.formula + ')'
      : 'Add weights like 55kg for targets.';
    listEl.innerHTML = topLoad
      ? '<li>Top load: <strong>' + topLoad + 'kg</strong> → Next: <strong>' + (topLoad * mode.mult).toFixed(1) + 'kg</strong> (' + mode.formula + ')</li>'
      : '';

    setChartSeries('gym-line', {
      laps: {
        color: '#0f766e',
        unitLabel: 'Set',
        targetValue: topLoad ? topLoad * mode.mult : undefined,
        targetLabel: topLoad ? 'Target ' + (topLoad * mode.mult).toFixed(1) + 'kg' : undefined,
        labels: (active.loads || []).map((_, i) => 'Set ' + (i + 1)),
        values: active.loads || [],
        formatY: (v) => v.toFixed(1) + 'kg',
      },
      sessions: {
        color: '#0f766e',
        unitLabel: 'Session',
        targetValue: topLoad ? topLoad * mode.mult : undefined,
        targetLabel: topLoad ? 'Target ' + (topLoad * mode.mult).toFixed(1) + 'kg' : undefined,
        labels: chrono.map((x) => formatShortDate(x.date)),
        values: chrono.map((x) => {
          const arr = x.workingLoads && x.workingLoads.length ? x.workingLoads : x.loads || [];
          return arr.length ? Math.max.apply(null, arr) : 0;
        }),
        formatY: (v) => v.toFixed(1) + 'kg',
      },
    }, resetStep);

    container.innerHTML = chrono.slice().reverse().map((item) => {
      const arr = item.workingLoads && item.workingLoads.length ? item.workingLoads : item.loads || [];
      const top = arr.length ? Math.max.apply(null, arr) : null;
      const mMode = getGymModeMeta(item.aggression || 'push');
      const expanded = state.expandedGymId === item.id;
      const selected = item.id === active.id;
      return (
        '<article class="log-item ' + (selected ? 'is-selected' : '') + '">' +
          '<div class="log-top">' +
            '<strong>' + escapeHtml(item.date) + ' · Effort ' + escapeHtml(item.score) + '/10' + (selected ? ' · Viewing' : '') + '</strong>' +
            '<div class="actions">' +
              '<button type="button" class="btn-mini ' + (expanded ? 'is-active' : '') + '" data-inspect-gym="' + item.id + '">' + (expanded ? 'Hide Analysis' : 'Analyze') + '</button>' +
              '<button type="button" class="btn-danger" data-delete-gym="' + item.id + '">Delete</button>' +
            '</div>' +
          '</div>' +
          '<div class="muted">Goal: ' + escapeHtml(item.goal || '') + '</div>' +
          '<pre class="log-workout">' + escapeHtml(item.workout || '') + '</pre>' +
          (expanded
            ? '<div class="log-analysis">' +
                (top
                  ? '<strong>Top ' + top + 'kg → Next Target ' + (top * mMode.mult).toFixed(1) + 'kg</strong>' +
                    '<span class="formula-line">Formula: ' + escapeHtml(mMode.formula) + '</span>'
                  : '<span class="muted">No weights found.</span>') +
              '</div>'
            : '') +
        '</article>'
      );
    }).join('');

    container.querySelectorAll('[data-inspect-gym]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-inspect-gym'));
        state.selectedGymId = id;
        state.expandedGymId = state.expandedGymId === id ? null : id;
        renderGym(true);
      });
    });

    container.querySelectorAll('[data-delete-gym]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-delete-gym'));
        deleteStore('gym', id);
        state.gym = loadStore('gym');
        if (state.selectedGymId === id) state.selectedGymId = null;
        if (state.expandedGymId === id) state.expandedGymId = null;
        renderGym(true);
      });
    });
  }

  document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.getAttribute('data-tab');
      document.querySelectorAll('.tab-btn[data-tab]').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.querySelectorAll('.view-panel[id^="panel-"]').forEach((p) => p.classList.toggle('is-active', p.id === 'panel-' + t));
      if (t === 'swim') renderSwim(false);
      if (t === 'gym') renderGym(false);
    });
  });

  const swimDate = document.getElementById('swim-date');
  const swimCourse = document.getElementById('swim-course');
  const swimGoal = document.getElementById('swim-goal');
  const swimWorkout = document.getElementById('swim-workout');
  const swimScore = document.getElementById('swim-score');
  const swimAgg = document.getElementById('swim-aggression');
  const swimWarn = document.getElementById('swim-warning');
  swimDate.value = todayISO();

  document.getElementById('swim-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const goal = swimGoal.value.trim();
    const workout = swimWorkout.value.trim();
    const score = Number(swimScore.value);
    const details = extractSwimDetails(workout);
    if (!swimDate.value || !goal || !workout) {
      setWarning(swimWarn, 'Fill in Date, Goal, and Workout.');
      return;
    }
    if (!details.times.length) {
      setWarning(swimWarn, 'Include splits in parentheses, e.g. (30.2, 29.8, 29.4, 28.6).');
      return;
    }
    setWarning(swimWarn, '');
    const id = addStore('swim', {
      date: swimDate.value,
      course: swimCourse.value,
      goal,
      workout,
      score: Number.isFinite(score) ? score : 8,
      aggression: swimAgg.value,
      times: details.times,
      mainTimes: details.mainTimes,
    });
    state.swim = loadStore('swim');
    state.selectedSwimId = id;
    state.expandedSwimId = id;
    renderSwim(true);
  });

  const gymDate = document.getElementById('gym-date');
  const gymGoal = document.getElementById('gym-goal');
  const gymWorkout = document.getElementById('gym-workout');
  const gymScore = document.getElementById('gym-score');
  const gymAgg = document.getElementById('gym-aggression');
  const gymWarn = document.getElementById('gym-warning');
  gymDate.value = todayISO();

  document.getElementById('gym-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const goal = gymGoal.value.trim();
    const workout = gymWorkout.value.trim();
    const score = Number(gymScore.value);
    const details = extractGymDetails(workout);
    if (!gymDate.value || !goal || !workout) {
      setWarning(gymWarn, 'Fill in Date, Goal, and Workout.');
      return;
    }
    setWarning(gymWarn, '');
    const id = addStore('gym', {
      date: gymDate.value,
      goal,
      workout,
      score: Number.isFinite(score) ? score : 8,
      aggression: gymAgg.value,
      loads: details.loads,
      workingLoads: details.workingLoads,
    });
    state.gym = loadStore('gym');
    state.selectedGymId = id;
    state.expandedGymId = id;
    renderGym(true);
  });

  ['swim-line', 'gym-line'].forEach((key) => {
    attachHover(document.getElementById(key + '-canvas'), key);
    const box = document.querySelector('[data-lap-controls="' + key + '"]');
    if (!box) return;
    box.querySelector('.lap-source').addEventListener('change', (e) => {
      stopPlayback(key);
      chartState[key].source = e.target.value;
      chartState[key].stepCount = Infinity;
      syncChart(key);
    });
    box.querySelector('.lap-slider').addEventListener('input', (e) => {
      stopPlayback(key);
      chartState[key].stepCount = Number(e.target.value);
      syncChart(key);
    });
    box.querySelector('[data-action="play"]').addEventListener('click', () => {
      const st = chartState[key];
      const total = getActiveSpec(key).values.length;
      if (!total) return;
      if (st.playing) {
        stopPlayback(key);
        return;
      }
      if (st.stepCount >= total) st.stepCount = 1;
      st.playing = true;
      const btn = box.querySelector('[data-action="play"]');
      btn.textContent = 'Pause';
      btn.classList.add('is-playing');
      syncChart(key);
      st.timer = setInterval(() => {
        if (st.stepCount < total) {
          st.stepCount += 1;
          syncChart(key);
        } else {
          stopPlayback(key);
        }
      }, 650);
    });
    box.querySelector('[data-action="step"]').addEventListener('click', () => {
      stopPlayback(key);
      const total = getActiveSpec(key).values.length;
      if (!total) return;
      chartState[key].stepCount = chartState[key].stepCount >= total ? 1 : chartState[key].stepCount + 1;
      syncChart(key);
    });
    box.querySelector('[data-action="reset"]').addEventListener('click', () => {
      stopPlayback(key);
      chartState[key].stepCount = Infinity;
      syncChart(key);
    });
  });

  const modal = document.getElementById('chart-modal');
  const stage = modal.querySelector('.chart-modal-stage');
  attachHover(document.getElementById('chart-modal-canvas'), () => activeModalKey || 'swim-line');
  document.querySelectorAll('[data-zoom-chart]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeModalKey = btn.getAttribute('data-zoom-chart');
      modalZoomed = false;
      stage.classList.remove('is-zoomed');
      document.getElementById('chart-modal-title').textContent = activeModalKey === 'swim-line' ? 'Swim Progression' : 'Gym Progression';
      modal.hidden = false;
      syncChart(activeModalKey);
    });
  });
  document.getElementById('chart-zoom-toggle').addEventListener('click', () => {
    modalZoomed = !modalZoomed;
    stage.classList.toggle('is-zoomed', modalZoomed);
  });
  document.getElementById('chart-modal-close').addEventListener('click', () => {
    modal.hidden = true;
    activeModalKey = null;
  });
  modal.querySelectorAll('[data-close-modal]').forEach((el) =>
    el.addEventListener('click', () => {
      modal.hidden = true;
      activeModalKey = null;
    })
  );

  renderSwim(true);
  renderGym(true);
})();