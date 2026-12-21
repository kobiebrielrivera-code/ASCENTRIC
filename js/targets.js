(function (global) {
  function getSwimModeMeta(agg) {
    if (agg === 'race') {
      return {
        key: 'race',
        label: 'Race',
        swing: 0.025,
        formula: 'Race build (+2.5% open → -2.5% close, normalized to goal)',
      };
    }
    if (agg === 'dive') {
      return {
        key: 'dive',
        label: 'Dive',
        swing: 0.015,
        formula: 'Dive build (+1.5% open → -1.5% close, normalized to goal)',
      };
    }
    return {
      key: 'push',
      label: 'Push',
      swing: 0.005,
      formula: 'Controlled / even pace (±0.5% swing, normalized to goal)',
    };
  }

  function getGymModeMeta(agg) {
    if (agg === 'race') return { key: 'race', label: 'Race', pctChange: 6, mult: 1.06, formula: 'top × 1.06 (+6%)' };
    if (agg === 'steady') return { key: 'steady', label: 'Steady', pctChange: 0, mult: 1.0, formula: 'top × 1.00 (0%)' };
    return { key: 'push', label: 'Push', pctChange: 3, mult: 1.03, formula: 'top × 1.03 (+3%)' };
  }

  function parseTimeToSec(token) {
    const clean = String(token || '').trim().replace(/^@/, '').replace(/s$/i, '');
    if (/^\d{1,2}:\d{2}(\.\d+)?$/.test(clean)) {
      const parts = clean.split(':');
      return Number(parts[0]) * 60 + Number(parts[1]);
    }
    if (/^\d{2,3}(\.\d+)?$/.test(clean)) return Number(clean);
    return null;
  }

  function formatSec(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '--';
    if (sec >= 60) {
      const min = Math.floor(sec / 60);
      const rem = (sec % 60).toFixed(1).padStart(4, '0');
      return min + ':' + rem;
    }
    return sec.toFixed(1) + 's';
  }

  function formatExactSec(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '--';
    if (sec >= 60) {
      const min = Math.floor(sec / 60);
      const rem = (sec % 60).toFixed(2).padStart(5, '0');
      return min + ':' + rem;
    }
    return sec.toFixed(2) + 's';
  }

  function parseWorkoutSetDistance(workoutText) {
    const text = String(workoutText || '');
    const repeatMatch = text.match(/\b(\d+)\s*[x×]\s*(\d+)\s*m?\b/i);
    if (!repeatMatch) return null;
    const reps = Number(repeatMatch[1]);
    const repDist = Number(repeatMatch[2]);
    if (!reps || !repDist) return null;
    return { reps, repDist, totalDist: reps * repDist };
  }

  function buildMeterLabels(workoutText, count, course) {
    const setInfo = parseWorkoutSetDistance(workoutText);
    const stepM = setInfo && setInfo.repDist > 0 ? setInfo.repDist : course === '50m' ? 50 : 25;
    const labels = [];
    for (let i = 0; i < count; i++) {
      labels.push(stepM * (i + 1) + 'm');
    }
    return { labels, stepM, setInfo };
  }

  function parseGoalTime(goalText) {
    const text = String(goalText || '');
    const clock = text.match(/\b(\d{1,2}:\d{2}(?:\.\d+)?)\b/);
    const secM = !clock ? text.match(/\b(\d{2,3}(?:\.\d+)?)s?\b/i) : null;
    const raw = clock ? clock[1] : secM ? secM[1] : null;
    if (!raw) return null;
    const totalSec = parseTimeToSec(raw);
    if (!totalSec) return null;
    const distM = text.match(/\b(50|100|200|400|800|1500)\s*m?\b/i);
    return {
      label: clock ? raw : raw + 's',
      totalSec,
      goalDist: distM ? Number(distM[1]) : null,
    };
  }

  function buildSplitCurve(referenceTotalSec, splitCount, mode) {
    if (!splitCount || !Number.isFinite(referenceTotalSec) || referenceTotalSec <= 0) return [];
    if (splitCount === 1) return [referenceTotalSec];

    const weights = [];
    for (let i = 0; i < splitCount; i++) {
      const pos = i / (splitCount - 1);
      const centered = 1 - 2 * pos;
      weights.push(1 + centered * mode.swing);
    }
    const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
    return weights.map((w) => (referenceTotalSec * w) / weightSum);
  }

  function computeSwimAnalysis(item) {
    const times = Array.isArray(item.mainTimes) && item.mainTimes.length ? item.mainTimes : item.times || [];
    if (!times.length) return null;

    const actualTotal = times.reduce((a, b) => a + b, 0);
    const avg = actualTotal / times.length;
    const best = Math.min.apply(null, times);
    const mode = getSwimModeMeta(item.aggression || 'push');
    const meterInfo = buildMeterLabels(item.workout, times.length, item.course);

    const goal = parseGoalTime(item.goal);
    let referenceTotal = actualTotal;
    let sourceLabel = `${mode.label} (from actual total)`;

    if (goal) {
      if (goal.goalDist && meterInfo.setInfo && meterInfo.setInfo.totalDist > 0) {
        referenceTotal = goal.totalSec * (meterInfo.setInfo.totalDist / goal.goalDist);
        sourceLabel = `Goal ${goal.label} (${goal.goalDist}m → ${meterInfo.setInfo.totalDist}m)`;
      } else {
        referenceTotal = goal.totalSec;
        sourceLabel = `Goal ${goal.label}`;
      }
    }

    const curve = buildSplitCurve(referenceTotal, times.length, mode);
    const targetAvg = curve.reduce((a, b) => a + b, 0) / curve.length;
    const totalDiff = actualTotal - referenceTotal;
    const status =
      totalDiff <= 0
        ? `${Math.abs(totalDiff).toFixed(2)}s faster than target`
        : `${totalDiff.toFixed(2)}s slower than target`;

    return {
      avg,
      best,
      actualTotal,
      referenceTotal,
      target: targetAvg,
      curve,
      goal,
      mode,
      meterLabels: meterInfo.labels,
      stepM: meterInfo.stepM,
      sourceLabel,
      summary: `Total ${formatExactSec(actualTotal)} vs Target ${formatExactSec(referenceTotal)} (${status})`,
      formulaText: `${mode.formula} · Avg ${formatExactSec(avg)} vs ${formatExactSec(targetAvg)}/split`,
      detail: `Best: ${formatExactSec(best)} · Target splits: ${curve.map(formatExactSec).join(', ')}`,
    };
  }

  global.SwimTargets = {
    getSwimModeMeta,
    getGymModeMeta,
    parseTimeToSec,
    formatSec,
    formatExactSec,
    parseWorkoutSetDistance,
    buildMeterLabels,
    parseGoalTime,
    buildSplitCurve,
    computeSwimAnalysis,
  };
})(window);