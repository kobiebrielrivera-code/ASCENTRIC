(() => {
  const STORAGE_KEYS = {
    swim: 'swimprogress.swimSessions.v1',
    gym: 'swimprogress.gymSessions.v1',
    meets: 'swimprogress.meets.v1',
    courseSteps: 'swimprogress.courseSteps.v1',
  };

  const DEFAULT_MEETS = [
    { id: 'm1', date: '2026-11-14', event: '100m Freestyle (25m)', time: '58.42', note: 'Club Time Trial' },
    { id: 'm2', date: '2026-12-05', event: '50m Freestyle (25m)', time: '26.18', note: 'Winter Invite' },
  ];

  const chartState = {
    'swim-line': { source: 'laps', stepCount: Infinity, playing: false, timer: null, series: { laps: null, sessions: null } },
    'gym-line': { source: 'laps', stepCount: Infinity, playing: false, timer: null, series: { laps: null, sessions: null } },
  };

  let activeModalKey = null;
  let modalZoomed = false;

  function readList(key, fallback = []) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [...fallback];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [...fallback];
    } catch (err) {
      console.error('Storage read error:', err);
      return [...fallback];
    }
  }

  function writeList(key, list) {
    try {
      localStorage.setItem(key, JSON.stringify(list));
    } catch (err) {
      console.error('Storage write error:', err);
    }
  }

  function readCourseSteps() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.courseSteps) || '{}');
      return {
        '25m': Math.max(25, Number(raw['25m']) || 25),
        '50m': Math.max(50, Number(raw['50m']) || 50),
      };
    } catch {
      return { '25m': 25, '50m': 50 };
    }
  }

  function writeCourseSteps(steps) {
    try {
      localStorage.setItem(STORAGE_KEYS.courseSteps, JSON.stringify(steps));
    } catch (err) {
      console.error('Course step save error:', err);
    }
  }

  function ordinalLabel(n) {
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
    const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
    return `${n}${suffix}`;
  }

  function detectSegmentMeters(workoutText, course, steps) {
    const match = workoutText.match(/\b\d+\s*[x×]\s*(\d+)\s*m?\b/i);
    if (match) {
      const parsed = Number(match[1]);
      if (parsed >= 25 && parsed <= 800) return parsed;
    }
    return course === '50m' ? steps['50m'] : steps['25m'];
  }

  function buildSwimSegmentLabels(count, workoutText, course) {
    const steps = readCourseSteps();
    const segMeters = detectSegmentMeters(workoutText || '', course, steps);
    return Array.from({ length: count }, (_, i) => {
      const idx = i + 1;
      const dist = idx * segMeters;
      return `${dist}m (${ordinalLabel(idx)} ${segMeters}m)`;
    });
  }

  function getSwimAggressionFactor(aggression) {
    if (aggression === 'dive') return 0.955;
    if (aggression === 'race') return 0.97;
    if (aggression === 'push') return 0.985;
    return 1;
  }

  function todayISO() {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${m}-${day}`;
  }

  function sessionSortKey(item) {
    const datePart = Date.parse(`${item.date}T12:00:00`) || 0;
    const idNum = Number(String(item.id || '').replace(/\D+/g, '')) || 0;
    return datePart * 1e6 + (idNum % 1e6);
  }

  function formatShortDate(iso) {
    if (!iso) return '--';
    const parts = iso.split('-');
    return parts.length === 3 ? `${parts[1]}/${parts[2]}` : iso;
  }

  function parseTimeToSec(token) {
    const clean = token.trim().replace(/^@/, '').replace(/s$/i, '');
    if (/^\d{1,2}:\d{2}(\.\d+)?$/.test(clean)) {
      const [min, sec] = clean.split(':');
      return Number(min) * 60 + Number(sec);
    }
    if (/^\d{2,3}(\.\d+)?$/.test(clean)) {
      return Number(clean);
    }
    return null;
  }

  function formatSec(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '--';
    if (sec >= 60) {
      const min = Math.floor(sec / 60);
      const rem = (sec % 60).toFixed(1).padStart(4, '0');
      return `${min}:${rem}`;
    }
    return `${sec.toFixed(1)}s`;
  }

  function extractSwimDetails(workoutText) {
    const lines = String(workoutText || '').split(/\r?\n/);
    const allTimes = [];
    const mainTimes = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const matches = line.match(/\(([^)]+)\)/g) || [];
      const lineTimes = [];

      for (const group of matches) {
        for (const p of group.slice(1, -1).split(/[,/]/)) {
          const val = parseTimeToSec(p);
          if (val !== null && val >= 10 && val <= 600) {
            lineTimes.push(val);
            allTimes.push(val);
          }
        }
      }

      if (lineTimes.length && /\b(main|race|pace|threshold|goal|test|dive|start)\b/i.test(line)) {
        mainTimes.push(...lineTimes);
      }
    }

    return {
      times: allTimes,
      mainTimes: mainTimes.length ? mainTimes : allTimes,
    };
  }

  function extractGymDetails(workoutText) {
    const lines = String(workoutText || '').split(/\r?\n/);
    const allLoads = [];
    const workingLoads = [];
    const re = /(\d+(?:\.\d+)?)\s*kg/gi;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const isAccessory = /\b(face pull|band|rotation|warmup|warm-up|mobility|stretch|cooldown|cool-down)\b/i.test(line);
      let m;
      while ((m = re.exec(line)) !== null) {
        const kg = Number(m[1]);
        allLoads.push(kg);
        if (!isAccessory && kg >= 30) workingLoads.push(kg);
      }
      re.lastIndex = 0;
    }

    return {
      loads: allLoads,
      workingLoads: workingLoads.length ? workingLoads : allLoads,
    };
  }

  function detectEventDistance(text) {
    const match = String(text || '').match(/\b(50|100|200|400|800|1500)\s*m?\b/i);
    return match ? Number(match[1]) : null;
  }

  function parseGoalTarget(goalText, course, fallbackSplitCount) {
    const goalMatch = String(goalText || '').match(/\b(\d{1,2}:\d{2}(?:\.\d+)?)\b/);
    if (!goalMatch) return null;

    const totalSec = parseTimeToSec(goalMatch[1]);
    if (!totalSec) return null;

    const steps = readCourseSteps();
    const segMeters = course === '50m' ? steps['50m'] : steps['25m'];
    const eventMeters = detectEventDistance(goalText);

    if (eventMeters && segMeters > 0) {
      const expectedSegments = Math.max(1, Math.round(eventMeters / segMeters));
      return {
        label: goalMatch[1],
        totalSec,
        perSplit: totalSec / expectedSegments,
        basis: `${eventMeters}m / ${segMeters}m (${expectedSegments} segments)`,
      };
    }

    if (fallbackSplitCount > 0) {
      return {
        label: goalMatch[1],
        totalSec,
        perSplit: totalSec / fallbackSplitCount,
        basis: `${fallbackSplitCount} logged splits`,
      };
    }

    return null;
  }

  function setWarning(el, message) {
    if (!el) return;
    el.textContent = message || '';
    el.hidden = !message;
  }

  function clearErrors(inputs) {
    inputs.forEach((el) => el && el.classList.remove('field-error'));
  }

  function computeLinearTrend(values) {
    const n = values.length;
    if (n < 2) return { slope: 0, intercept: values[0] ?? 0 };
    let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
    for (let i = 0; i < n; i++) {
      sumX += i;
      sumY += values[i];
      sumXY += i * values[i];
      sumXX += i * i;
    }
    const denom = n * sumXX - sumX * sumX || 1;
    const slope = (n * sumXY - sumX * sumY) / denom;
    return { slope, intercept: (sumY - slope * sumX) / n };
  }

  function analyzeSeries(values, spec, visibleCount) {
    if (!values.length) {
      return { verdict: 'No data yet', detail: 'Log a session to inspect segment-by-segment progression.' };
    }
    const shown = values.slice(0, visibleCount);
    const first = shown[0];
    const last = shown[shown.length - 1];
    const best = spec.lowerIsBetter ? Math.min(...shown) : Math.max(...shown);
    const fmt = spec.formatY || ((v) => v.toFixed(1));
    const unit = spec.unitLabel || 'segment';

    if (shown.length === 1) {
      return {
        verdict: `${unit.toUpperCase()} 1: ${fmt(last)}`,
        detail: `Press Play or Step to advance through all ${values.length} ${unit}s.`,
      };
    }

    const prev = shown[shown.length - 2];
    const lapDelta = last - prev;
    const totalDelta = last - first;
    const { slope } = computeLinearTrend(shown);

    const trendLabel = spec.lowerIsBetter
      ? slope < -0.05 ? 'Negative split / faster' : slope > 0.05 ? 'Fading / slower' : 'Even pace'
      : slope > 0.05 ? 'Building load' : slope < -0.05 ? 'Deloading' : 'Steady load';

    const lastDeltaText = spec.lowerIsBetter
      ? `${lapDelta <= 0 ? '-' : '+'}${Math.abs(lapDelta).toFixed(1)}s vs prev`
      : `${lapDelta >= 0 ? '+' : ''}${lapDelta.toFixed(1)}kg vs prev`;

    const totalText = spec.lowerIsBetter
      ? `${totalDelta <= 0 ? 'faster' : 'slower'} by ${Math.abs(totalDelta).toFixed(1)}s`
      : `${totalDelta >= 0 ? '+' : ''}${totalDelta.toFixed(1)}kg overall`;

    return {
      verdict: `${trendLabel} (${lastDeltaText})`,
      detail: `Showing ${shown.length}/${values.length} · Best: ${fmt(best)} · Current: ${fmt(last)} (${totalText})`,
    };
  }

  function syncCanvasResolution(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const baseW = Number(canvas.dataset.baseWidth || canvas.width || 680);
    const baseH = Number(canvas.dataset.baseHeight || canvas.height || 280);
    canvas.dataset.baseWidth = baseW;
    canvas.dataset.baseHeight = baseH;
    canvas.width = Math.round(baseW * dpr);
    canvas.height = Math.round(baseH * dpr);
    return { w: canvas.width, h: canvas.height, dpr };
  }

  function drawLapLineChart(canvas, spec, state, hoverIndex = null) {
    if (!canvas || !spec) return;
    const { w, h, dpr } = syncCanvasResolution(canvas);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const allValues = spec.values || [];
    const allLabels = spec.labels || [];
    if (!allValues.length) {
      ctx.fillStyle = '#64748b';
      ctx.font = `${13 * dpr}px system-ui, sans-serif`;
      ctx.fillText('No data yet — log a session to see the progression line.', 18 * dpr, h / 2);
      canvas._chartPoints = [];
      canvas._chartSpec = spec;
      return;
    }

    const visibleCount = Math.max(1, Math.min(allValues.length, state.stepCount));
    const values = allValues.slice(0, visibleCount);
    const labels = allLabels.slice(0, visibleCount);

    const isLarge = Number(canvas.dataset.baseWidth || 0) >= 800;
    const pad = {
      top: (isLarge ? 38 : 26) * dpr,
      right: (isLarge ? 32 : 20) * dpr,
      bottom: (isLarge ? 68 : 50) * dpr,
      left: (isLarge ? 88 : 68) * dpr,
    };
    const plotW = Math.max(40, w - pad.left - pad.right);
    const plotH = Math.max(40, h - pad.top - pad.bottom);

    const extras = Number.isFinite(spec.targetValue) ? [spec.targetValue] : [];
    const scaleVals = [...allValues, ...extras];
    const rawMin = Math.min(...scaleVals);
    const rawMax = Math.max(...scaleVals);
    const spread = rawMax - rawMin;
    const margin = spread === 0 ? Math.max(Math.abs(rawMax) * 0.08, 1) : spread * 0.14;
    const minV = Math.max(0, rawMin - margin);
    const maxV = rawMax + margin;
    const span = maxV - minV || 1;

    const toY = (v) => pad.top + plotH - ((v - minV) / span) * plotH;
    const toX = (i) =>
      allValues.length === 1
        ? pad.left + plotW / 2
        : pad.left + (i / (allValues.length - 1)) * plotW;

    const ticks = 5;
    ctx.font = `${(isLarge ? 13 : 11) * dpr}px system-ui, sans-serif`;
    for (let t = 0; t <= ticks; t++) {
      const val = minV + (t / ticks) * span;
      const y = toY(val);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1 * dpr;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();

      ctx.fillStyle = '#475569';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(spec.formatY ? spec.formatY(val) : val.toFixed(1), pad.left - 8 * dpr, y);
    }

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    ctx.moveTo(pad.left, pad.top);
    ctx.lineTo(pad.left, h - pad.bottom);
    ctx.lineTo(w - pad.right, h - pad.bottom);
    ctx.stroke();

    ctx.fillStyle = '#1e293b';
    ctx.font = `600 ${(isLarge ? 13 : 11) * dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    if (spec.xLabel) ctx.fillText(spec.xLabel, pad.left + plotW / 2, h - 4 * dpr);

    if (spec.yLabel) {
      ctx.save();
      ctx.translate(14 * dpr, pad.top + plotH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textBaseline = 'top';
      ctx.fillText(spec.yLabel, 0, 0);
      ctx.restore();
    }

    if (visibleCount < allValues.length) {
      ctx.save();
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
      ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath();
      allValues.forEach((v, i) => (i === 0 ? ctx.moveTo(toX(i), toY(v)) : ctx.lineTo(toX(i), toY(v))));
      ctx.stroke();
      ctx.restore();
    }

    if (Number.isFinite(spec.targetValue)) {
      const ty = toY(spec.targetValue);
      ctx.save();
      ctx.setLineDash([6 * dpr, 5 * dpr]);
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 1.8 * dpr;
      ctx.beginPath();
      ctx.moveTo(pad.left, ty);
      ctx.lineTo(w - pad.right, ty);
      ctx.stroke();
      ctx.restore();
    }

    const points = values.map((v, i) => ({ x: toX(i), y: toY(v), v, label: labels[i] || `#${i + 1}` }));
    ctx.strokeStyle = spec.color || '#0b5cab';
    ctx.lineWidth = (isLarge ? 3.2 : 2.5) * dpr;
    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();

    points.forEach((p, i) => {
      const isCurrent = i === points.length - 1 && visibleCount < allValues.length;
      const isHover = i === hoverIndex;
      ctx.fillStyle = isHover || isCurrent ? '#0f172a' : spec.color || '#0b5cab';
      ctx.beginPath();
      ctx.arc(p.x, p.y, (isHover || isCurrent ? 6.5 : 4.2) * dpr, 0, Math.PI * 2);
      ctx.fill();
    });

    const maxTicks = isLarge ? 10 : 6;
    const step = Math.max(1, Math.ceil(allLabels.length / maxTicks));
    ctx.fillStyle = '#475569';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `${(isLarge ? 12 : 10.5) * dpr}px system-ui, sans-serif`;
    allLabels.forEach((lbl, i) => {
      if (i % step === 0 || i === allLabels.length - 1 || i === visibleCount - 1) {
        const shortAxisLabel = lbl.split(' (')[0];
        ctx.fillText(shortAxisLabel, toX(i), h - pad.bottom + 8 * dpr);
      }
    });

    const focusIdx = hoverIndex !== null ? hoverIndex : visibleCount < allValues.length ? visibleCount - 1 : null;
    if (focusIdx !== null && points[focusIdx]) {
      const p = points[focusIdx];
      const text = `${p.label}: ${spec.formatY ? spec.formatY(p.v) : p.v}`;
      ctx.font = `600 ${12 * dpr}px system-ui, sans-serif`;
      const tw = ctx.measureText(text).width + 18 * dpr;
      const th = 26 * dpr;
      const tx = Math.min(Math.max(p.x - tw / 2, 6 * dpr), w - tw - 6 * dpr);
      const ty = Math.max(p.y - th - 10 * dpr, 4 * dpr);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(tx, ty, tw, th);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, tx + tw / 2, ty + th / 2);
    }

    canvas._chartPoints = points;
    canvas._chartSpec = spec;
    canvas._chartState = state;
  }

  function stopPlayback(key) {
    const st = chartState[key];
    if (!st) return;
    st.playing = false;
    if (st.timer) {
      clearInterval(st.timer);
      st.timer = null;
    }
    const playBtn = document.querySelector(`[data-lap-controls="${key}"] [data-action="play"]`);
    if (playBtn) {
      playBtn.textContent = 'Play';
      playBtn.classList.remove('is-playing');
    }
    const modalPlay = document.getElementById('modal-play');
    if (activeModalKey === key && modalPlay) modalPlay.textContent = 'Play';
  }

  function getActiveSpec(key) {
    const st = chartState[key];
    return st?.series?.[st.source] || { values: [], labels: [] };
  }

  function syncLapControls(key) {
    const st = chartState[key];
    const spec = getActiveSpec(key);
    const total = spec.values.length;
    const shown = total ? Math.max(1, Math.min(total, st.stepCount)) : 0;

    const controls = document.querySelector(`[data-lap-controls="${key}"]`);
    if (controls) {
      const slider = controls.querySelector('.lap-slider');
      const readout = controls.querySelector('.lap-readout');
      if (slider) {
        slider.max = String(Math.max(1, total));
        slider.value = String(Math.max(1, shown));
        slider.disabled = total === 0;
      }
      if (readout) {
        const unit = spec.unitLabel || 'Segment';
        const currentLabel = total && spec.labels?.[shown - 1] ? ` · ${spec.labels[shown - 1]}` : '';
        readout.textContent = total
          ? `${unit[0].toUpperCase() + unit.slice(1)} ${shown} / ${total}${currentLabel}`
          : `${unit} 0 / 0`;
      }
    }

    const canvas = document.getElementById(`${key}-canvas`);
    if (canvas) drawLapLineChart(canvas, spec, st, null);

    const card = canvas?.closest('.chart-card');
    if (card) {
      let readout = card.querySelector('.chart-analysis');
      if (!readout) {
        readout = document.createElement('div');
        readout.className = 'chart-analysis';
        card.appendChild(readout);
      }
      const analysis = analyzeSeries(spec.values, spec, shown);
      readout.innerHTML = `<strong>${analysis.verdict}</strong><span>${analysis.detail}</span>`;
    }

    if (activeModalKey === key) {
      const modalCanvas = document.getElementById('chart-modal-canvas');
      drawLapLineChart(modalCanvas, spec, st, null);
    }
  }

  function stepLap(key) {
    const st = chartState[key];
    const total = getActiveSpec(key).values.length;
    if (!total) return;
    st.stepCount = st.stepCount >= total ? 1 : st.stepCount + 1;
    syncLapControls(key);
  }

  function togglePlay(key) {
    const st = chartState[key];
    const total = getActiveSpec(key).values.length;
    if (!total) return;

    if (st.playing) {
      stopPlayback(key);
      return;
    }

    if (st.stepCount >= total) st.stepCount = 1;
    st.playing = true;

    const playBtn = document.querySelector(`[data-lap-controls="${key}"] [data-action="play"]`);
    if (playBtn) {
      playBtn.textContent = 'Pause';
      playBtn.classList.add('is-playing');
    }
    const modalPlay = document.getElementById('modal-play');
    if (activeModalKey === key && modalPlay) modalPlay.textContent = 'Pause';

    syncLapControls(key);
    st.timer = setInterval(() => {
      if (st.stepCount < total) {
        st.stepCount += 1;
        syncLapControls(key);
      } else {
        stopPlayback(key);
      }
    }, 650);
  }

  function resetLap(key) {
    stopPlayback(key);
    const total = getActiveSpec(key).values.length;
    chartState[key].stepCount = total || Infinity;
    syncLapControls(key);
  }

  function setupLapControls() {
    Object.keys(chartState).forEach((key) => {
      const controls = document.querySelector(`[data-lap-controls="${key}"]`);
      if (!controls) return;

      const sourceSel = controls.querySelector('.lap-source');
      const slider = controls.querySelector('.lap-slider');

      sourceSel?.addEventListener('change', () => {
        stopPlayback(key);
        chartState[key].source = sourceSel.value;
        chartState[key].stepCount = Infinity;
        syncLapControls(key);
      });

      slider?.addEventListener('input', () => {
        stopPlayback(key);
        chartState[key].stepCount = Number(slider.value);
        syncLapControls(key);
      });

      controls.querySelector('[data-action="play"]')?.addEventListener('click', () => togglePlay(key));
      controls.querySelector('[data-action="step"]')?.addEventListener('click', () => {
        stopPlayback(key);
        stepLap(key);
      });
      controls.querySelector('[data-action="reset"]')?.addEventListener('click', () => resetLap(key));
    });
  }

  function setupCourseStepInputs() {
    const steps = readCourseSteps();
    const input25 = document.getElementById('step-25m');
    const input50 = document.getElementById('step-50m');
    if (input25) input25.value = String(steps['25m']);
    if (input50) input50.value = String(steps['50m']);

    const onChange = () => {
      const next = {
        '25m': Math.max(25, Number(input25?.value) || 25),
        '50m': Math.max(50, Number(input50?.value) || 50),
      };
      writeCourseSteps(next);
      renderSwim();
    };

    input25?.addEventListener('change', onChange);
    input50?.addEventListener('change', onChange);
  }

  function attachCanvasHover(canvas) {
    if (!canvas || canvas._hoverBound) return;
    canvas._hoverBound = true;
    canvas.addEventListener('mousemove', (e) => {
      const pts = canvas._chartPoints || [];
      const spec = canvas._chartSpec;
      const st = canvas._chartState;
      if (!pts.length || !spec || !st) return;
      const rect = canvas.getBoundingClientRect();
      const mx = (e.clientX - rect.left) * (canvas.width / rect.width);
      let bestIdx = -1;
      let bestDist = Infinity;
      pts.forEach((p, i) => {
        const d = Math.abs(p.x - mx);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      });
      drawLapLineChart(canvas, spec, st, bestDist < 54 * (window.devicePixelRatio || 1) ? bestIdx : null);
    });
    canvas.addEventListener('mouseleave', () => {
      if (canvas._chartSpec && canvas._chartState) {
        drawLapLineChart(canvas, canvas._chartSpec, canvas._chartState, null);
      }
    });
  }

  function setupChartModal() {
    const modal = document.getElementById('chart-modal');
    const titleEl = document.getElementById('chart-modal-title');
    const descEl = document.getElementById('chart-modal-desc');
    const stageEl = modal?.querySelector('.chart-modal-stage');
    const modalCanvas = document.getElementById('chart-modal-canvas');
    const zoomBtn = document.getElementById('chart-zoom-toggle');
    const closeBtn = document.getElementById('chart-modal-close');
    if (!modal || !modalCanvas) return;

    attachCanvasHover(modalCanvas);

    document.querySelectorAll('[data-zoom-chart]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.zoomChart;
        const card = btn.closest('.chart-card');
        activeModalKey = key;
        modalZoomed = false;
        stageEl?.classList.remove('is-zoomed');
        if (zoomBtn) zoomBtn.textContent = '2x Scale';
        titleEl.textContent = card?.querySelector('h3')?.textContent || key;
        descEl.textContent = card?.querySelector('.chart-desc')?.textContent || '';
        modal.hidden = false;
        syncLapControls(key);
      });
    });

    document.getElementById('modal-play')?.addEventListener('click', () => activeModalKey && togglePlay(activeModalKey));
    document.getElementById('modal-step')?.addEventListener('click', () => {
      if (!activeModalKey) return;
      stopPlayback(activeModalKey);
      stepLap(activeModalKey);
    });
    document.getElementById('modal-reset')?.addEventListener('click', () => activeModalKey && resetLap(activeModalKey));

    zoomBtn?.addEventListener('click', () => {
      modalZoomed = !modalZoomed;
      stageEl?.classList.toggle('is-zoomed', modalZoomed);
      zoomBtn.textContent = modalZoomed ? 'Fit Width' : '2x Scale';
    });

    const closeModal = () => {
      modal.hidden = true;
      activeModalKey = null;
    };

    closeBtn?.addEventListener('click', closeModal);
    modal.querySelectorAll('[data-close-modal]').forEach((el) => el.addEventListener('click', closeModal));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modal.hidden) closeModal();
    });
  }

  function setupTabs() {
    const buttons = document.querySelectorAll('.tab-btn[data-tab]');
    const panels = document.querySelectorAll('.view-panel[id^="panel-"]');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        buttons.forEach((b) => b.classList.toggle('is-active', b === btn));
        panels.forEach((p) => p.classList.toggle('is-active', p.id === `panel-${target}`));
        if (target === 'swim') renderSwim();
        if (target === 'gym') renderGym();
        if (target === 'meets') renderMeets();
      });
    });
  }

  function renderSwim() {
    const logs = readList(STORAGE_KEYS.swim);
    const container = document.getElementById('swim-logs');
    const summary = document.getElementById('swim-target-summary');
    const listEl = document.getElementById('swim-target-list');
    const pill = document.getElementById('swim-match-pill');

    if (!logs.length) {
      pill.textContent = 'Waiting for logs';
      summary.textContent = 'Log a swim workout with times to generate set-level targets.';
      listEl.innerHTML = '';
      container.innerHTML = '<p class="muted">No swim workouts logged yet.</p>';
      chartState['swim-line'].series = { laps: null, sessions: null };
      syncLapControls('swim-line');
      return;
    }

    const chronological = [...logs].sort((a, b) => sessionSortKey(a) - sessionSortKey(b));
    const latest = chronological[chronological.length - 1];
    const aggression = latest.aggression || 'push';
    const factor = getSwimAggressionFactor(aggression);
    const latestTimes = Array.isArray(latest.times) ? latest.times : [];
    const mainTimes = Array.isArray(latest.mainTimes) && latest.mainTimes.length ? latest.mainTimes : latestTimes;

    const mainAvg = mainTimes.length ? mainTimes.reduce((a, b) => a + b, 0) / mainTimes.length : null;
    const pushTarget = mainAvg ? mainAvg * factor : null;
    const goalTarget = parseGoalTarget(latest.goal, latest.course, mainTimes.length);
    const targetSplit = goalTarget ? goalTarget.perSplit : pushTarget;

    const windowValues = mainTimes.map((t, idx) =>
      aggression === 'dive' && idx === 0 ? t * factor * 0.985 : t * factor
    );

    pill.textContent = `${logs.length} logged`;
    if (!mainAvg) {
      summary.textContent = 'Workout saved (add parenthesized times like (1:14, 1:13) for split targets).';
    } else if (goalTarget) {
      summary.textContent = `Goal pace (${goalTarget.label} over ${goalTarget.basis}): ${formatSec(goalTarget.perSplit)}/segment · Main avg: ${formatSec(mainAvg)} · ${aggression} target: ${formatSec(pushTarget)}.`;
    } else {
      summary.textContent = `Main avg split: ${formatSec(mainAvg)} → Next target: ${formatSec(pushTarget)} (${aggression}).`;
    }

    listEl.innerHTML = mainTimes.length
      ? `<li>Main-set window (${aggression}): <strong>${formatSec(Math.min(...windowValues))} – ${formatSec(Math.max(...windowValues))}</strong>${
          aggression === 'dive' ? ' (includes ~1.5% dive-start edge on segment 1)' : ''
        }${goalTarget ? ` · Active dashed target line: <strong>${formatSec(goalTarget.perSplit)}/segment</strong>` : ''}</li>`
      : '';

    const splitSessions = chronological.filter((x) => {
      const arr = Array.isArray(x.mainTimes) && x.mainTimes.length ? x.mainTimes : x.times;
      return Array.isArray(arr) && arr.length > 0;
    });
    const courseLabel = latest.course === '50m' ? 'Long Course 50m' : 'Short Course 25m';

    chartState['swim-line'].series = {
      laps: {
        color: '#0b5cab',
        lowerIsBetter: true,
        unitLabel: 'segment',
        xLabel: `Distance Progression (${courseLabel} · ${latest.date})`,
        yLabel: 'Split Time',
        targetValue: targetSplit ?? undefined,
        labels: buildSwimSegmentLabels(latestTimes.length, latest.workout, latest.course),
        values: latestTimes,
        formatY: formatSec,
      },
      sessions: {
        color: '#0b5cab',
        lowerIsBetter: true,
        unitLabel: 'session',
        xLabel: 'Session Date',
        yLabel: 'Main Avg Split',
        targetValue: targetSplit ?? undefined,
        labels: splitSessions.map((x) => formatShortDate(x.date)),
        values: splitSessions.map((x) => {
          const arr = Array.isArray(x.mainTimes) && x.mainTimes.length ? x.mainTimes : x.times;
          return arr.reduce((a, b) => a + b, 0) / arr.length;
        }),
        formatY: formatSec,
      },
    };
    syncLapControls('swim-line');

    container.innerHTML = [...chronological]
      .reverse()
      .map(
        (item) => `
      <article class="log-item">
        <div class="log-top">
          <strong>${item.date} · ${item.course} · Score ${item.score}/10</strong>
          <button type="button" class="btn-danger" data-delete-swim="${item.id}">Delete</button>
        </div>
        <div class="muted">Goal: ${item.goal}</div>
        <pre class="log-workout">${item.workout}</pre>
      </article>`
      )
      .join('');

    container.querySelectorAll('[data-delete-swim]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = readList(STORAGE_KEYS.swim).filter((x) => x.id !== btn.dataset.deleteSwim);
        writeList(STORAGE_KEYS.swim, next);
        chartState['swim-line'].stepCount = Infinity;
        renderSwim();
      });
    });
  }

  function renderGym() {
    const logs = readList(STORAGE_KEYS.gym);
    const container = document.getElementById('gym-logs');
    const summary = document.getElementById('gym-target-summary');
    const listEl = document.getElementById('gym-target-list');
    const pill = document.getElementById('gym-match-pill');

    if (!logs.length) {
      pill.textContent = 'Waiting for logs';
      summary.textContent = 'Log a gym workout with loads/reps to generate targets.';
      listEl.innerHTML = '';
      container.innerHTML = '<p class="muted">No gym workouts logged yet.</p>';
      chartState['gym-line'].series = { laps: null, sessions: null };
      syncLapControls('gym-line');
      return;
    }

    const chronological = [...logs].sort((a, b) => sessionSortKey(a) - sessionSortKey(b));
    const latest = chronological[chronological.length - 1];
    const mult = latest.aggression === 'race' ? 1.06 : latest.aggression === 'push' ? 1.03 : 1;
    const latestLoads = Array.isArray(latest.loads) ? latest.loads : [];
    const workingLoads = Array.isArray(latest.workingLoads) && latest.workingLoads.length
      ? latest.workingLoads
      : latestLoads;
    const topLoad = workingLoads.length ? Math.max(...workingLoads) : null;

    pill.textContent = `${logs.length} logged`;
    summary.textContent = topLoad
      ? `Working top load: ${topLoad}kg → Next target: ${(topLoad * mult).toFixed(1)}kg.`
      : 'Gym session saved (include weights like 55kg for load targets).';

    listEl.innerHTML = topLoad
      ? `<li>Suggested progression: <strong>${(topLoad * mult).toFixed(1)}kg</strong></li>`
      : '';

    chartState['gym-line'].series = {
      laps: {
        color: '#0f766e',
        lowerIsBetter: false,
        unitLabel: 'set',
        xLabel: `Set Index (${latest.date})`,
        yLabel: 'Load (kg)',
        targetValue: topLoad ? topLoad * mult : undefined,
        labels: latestLoads.map((_, i) => `Set ${i + 1}`),
        values: latestLoads,
        formatY: (v) => `${v.toFixed(1)}kg`,
      },
      sessions: {
        color: '#0f766e',
        lowerIsBetter: false,
        unitLabel: 'session',
        xLabel: 'Session Date',
        yLabel: 'Working Top Load (kg)',
        targetValue: topLoad ? topLoad * mult : undefined,
        labels: chronological.map((x) => formatShortDate(x.date)),
        values: chronological.map((x) => {
          const arr = Array.isArray(x.workingLoads) && x.workingLoads.length ? x.workingLoads : x.loads;
          return Array.isArray(arr) && arr.length ? Math.max(...arr) : 0;
        }),
        formatY: (v) => `${v.toFixed(1)}kg`,
      },
    };
    syncLapControls('gym-line');

    container.innerHTML = [...chronological]
      .reverse()
      .map(
        (item) => `
      <article class="log-item">
        <div class="log-top">
          <strong>${item.date} · Effort ${item.score}/10</strong>
          <button type="button" class="btn-danger" data-delete-gym="${item.id}">Delete</button>
        </div>
        <div class="muted">Goal: ${item.goal}</div>
        <pre class="log-workout">${item.workout}</pre>
      </article>`
      )
      .join('');

    container.querySelectorAll('[data-delete-gym]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = readList(STORAGE_KEYS.gym).filter((x) => x.id !== btn.dataset.deleteGym);
        writeList(STORAGE_KEYS.gym, next);
        chartState['gym-line'].stepCount = Infinity;
        renderGym();
      });
    });
  }

  function renderMeets() {
    const rawMeets = readList(STORAGE_KEYS.meets, DEFAULT_MEETS);
    const validMeets = rawMeets.filter((m) => m && m.event && m.time);
    const meets = validMeets.length ? validMeets : DEFAULT_MEETS;
    const container = document.getElementById('meet-logs');
    container.innerHTML = meets
      .map(
        (m) => `
      <article class="log-item">
        <div class="log-top">
          <strong>${m.event} — ${m.time}</strong>
          <span class="muted">${m.date || ''}</span>
        </div>
        <div class="muted">${m.note || ''}</div>
      </article>`
      )
      .join('');
  }

  function bindForms() {
    const swimDate = document.getElementById('swim-date');
    const swimCourse = document.getElementById('swim-course');
    const swimGoal = document.getElementById('swim-goal');
    const swimWorkout = document.getElementById('swim-workout');
    const swimScore = document.getElementById('swim-score');
    const swimAgg = document.getElementById('swim-aggression');
    const swimWarn = document.getElementById('swim-warning');
    const swimForm = document.getElementById('swim-form');

    swimDate.value = todayISO();

    document.getElementById('swim-demo').addEventListener('click', () => {
      swimDate.value = todayISO();
      swimCourse.value = '25m';
      swimGoal.value = '1:58 in 200m freestyle';
      swimScore.value = '8';
      swimAgg.value = 'dive';
      swimWorkout.value =
        'WU: 400 mix\nMain: 4x100 FR @1:25 (1:14.5, 1:13.8, 1:13.2, 1:12.9)\nPull: 6x50 paddles @0:50 (34.2, 33.8, 33.5)\nCD: 200 easy';
      setWarning(swimWarn, '');
      clearErrors([swimDate, swimGoal, swimWorkout, swimScore]);
    });

    swimForm.addEventListener('submit', (e) => {
      e.preventDefault();
      clearErrors([swimDate, swimGoal, swimWorkout, swimScore]);

      const goal = swimGoal.value.trim();
      const workout = swimWorkout.value.trim();
      const score = Number(swimScore.value);
      const { times, mainTimes } = extractSwimDetails(workout);

      if (!swimDate.value || !goal || !workout) {
        if (!swimDate.value) swimDate.classList.add('field-error');
        if (!goal) swimGoal.classList.add('field-error');
        if (!workout) swimWorkout.classList.add('field-error');
        setWarning(swimWarn, 'Please fill in Date, Session Goal, and Whole Workout.');
        return;
      }

      if (!Number.isFinite(score) || score < 1 || score > 10) {
        swimScore.classList.add('field-error');
        setWarning(swimWarn, 'Goal Hit / Execution must be between 1 and 10.');
        return;
      }

      if (!times.length) {
        swimWorkout.classList.add('field-error');
        setWarning(swimWarn, 'Include at least one split time in parentheses, e.g. (1:14, 1:13) or (34.2).');
        return;
      }

      setWarning(swimWarn, '');
      const logs = readList(STORAGE_KEYS.swim);
      logs.unshift({
        id: `swim-${Date.now()}`,
        date: swimDate.value,
        course: swimCourse.value,
        goal,
        workout,
        score,
        aggression: swimAgg.value,
        times,
        mainTimes,
      });
      writeList(STORAGE_KEYS.swim, logs);
      chartState['swim-line'].stepCount = Infinity;
      renderSwim();
    });

    const gymDate = document.getElementById('gym-date');
    const gymGoal = document.getElementById('gym-goal');
    const gymWorkout = document.getElementById('gym-workout');
    const gymScore = document.getElementById('gym-score');
    const gymAgg = document.getElementById('gym-aggression');
    const gymWarn = document.getElementById('gym-warning');
    const gymForm = document.getElementById('gym-form');

    gymDate.value = todayISO();

    document.getElementById('gym-demo').addEventListener('click', () => {
      gymDate.value = todayISO();
      gymGoal.value = 'Build pull strength + shoulder stability for sprint turns';
      gymScore.value = '8';
      gymAgg.value = 'push';
      gymWorkout.value =
        'Lat Pulldown: 4x8 @55kg\nTrap Bar Deadlift: 3x5 @100kg\nFace Pulls: 3x15 @15kg\nHollow Hold: 3x40s';
      setWarning(gymWarn, '');
      clearErrors([gymDate, gymGoal, gymWorkout, gymScore]);
    });

    gymForm.addEventListener('submit', (e) => {
      e.preventDefault();
      clearErrors([gymDate, gymGoal, gymWorkout, gymScore]);

      const goal = gymGoal.value.trim();
      const workout = gymWorkout.value.trim();
      const score = Number(gymScore.value);
      const { loads, workingLoads } = extractGymDetails(workout);

      if (!gymDate.value || !goal || !workout) {
        if (!gymDate.value) gymDate.classList.add('field-error');
        if (!goal) gymGoal.classList.add('field-error');
        if (!workout) gymWorkout.classList.add('field-error');
        setWarning(gymWarn, 'Please fill in Date, Session Goal, and Whole Gym Workout.');
        return;
      }

      if (!Number.isFinite(score) || score < 1 || score > 10) {
        gymScore.classList.add('field-error');
        setWarning(gymWarn, 'Goal Hit / Effort must be between 1 and 10.');
        return;
      }

      setWarning(gymWarn, '');
      const logs = readList(STORAGE_KEYS.gym);
      logs.unshift({
        id: `gym-${Date.now()}`,
        date: gymDate.value,
        goal,
        workout,
        score,
        aggression: gymAgg.value,
        loads,
        workingLoads,
      });
      writeList(STORAGE_KEYS.gym, logs);
      chartState['gym-line'].stepCount = Infinity;
      renderGym();
    });
  }

  setupTabs();
  bindForms();
  setupLapControls();
  setupCourseStepInputs();
  document.querySelectorAll('canvas[id$="-canvas"]').forEach(attachCanvasHover);
  setupChartModal();
  renderSwim();
  renderGym();
  renderMeets();
})();