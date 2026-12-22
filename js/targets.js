(function (global) {
  function getSwimModeMeta(agg) {
    if (agg === 'race') {
      return { key: 'race', label: 'Race', swing: 0.025, formula: 'Race build (+2.5% open -> -2.5% close)' };
    }
    if (agg === 'dive') {
      return { key: 'dive', label: 'Dive', swing: 0.015, formula: 'Dive build (+1.5% open -> -1.5% close)' };
    }
    return { key: 'push', label: 'Push', swing: 0.005, formula: 'Controlled / even pace (+/-0.5% swing)' };
  }

  function getGymModeMeta(agg) {
    if (agg === 'race') return { key: 'race', label: 'Race', pctChange: 6, mult: 1.06, formula: 'top x 1.06 (+6%)' };
    if (agg === 'steady') return { key: 'steady', label: 'Steady', pctChange: 0, mult: 1.0, formula: 'top x 1.00 (0%)' };
    return { key: 'push', label: 'Push', pctChange: 3, mult: 1.03, formula: 'top x 1.03 (+3%)' };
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
    for (let i = 0; i < count; i++) labels.push(stepM * (i + 1) + 'm');
    return { labels, stepM, setInfo };
  }

  function parseGoalTime(goalText) {
    const text = String(goalText || '');
    const clock = text.match(/\b(\d{1,2}:\d{2}(?:\.\d+)?)\b/);
    const secM = !clock ? text.match(/\b(\d{1,3}(?:\.\d+)?)\s*s\b/i) : null;
    const raw = clock ? clock[1] : secM ? secM[1] : null;
    if (!raw) return null;
    const totalSec = parseTimeToSec(raw);
    if (!totalSec) return null;
    const distM = text.match(/\b(50|100|200|400|800|1500)\s*m?\b/i);
    return { label: clock ? raw : raw + 's', totalSec, goalDist: distM ? Number(distM[1]) : null };
  }

  function stats(arr) {
    if (!arr.length) return { mean: 0, sd: 0, cv: 0, min: 0, max: 0 };
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    const variance = arr.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / arr.length;
    const sd = Math.sqrt(variance);
    const cv = mean ? (sd / mean) * 100 : 0;
    return { mean, sd, cv, min: Math.min.apply(null, arr), max: Math.max.apply(null, arr) };
  }

  function buildSplitCurve(referenceTotalSec, splitCount, mode) {
    if (!splitCount || !Number.isFinite(referenceTotalSec) || referenceTotalSec <= 0) return [];
    if (splitCount === 1) return [referenceTotalSec];
    const weights = [];
    for (let i = 0; i < splitCount; i++) {
      const pos = i / (splitCount - 1);
      weights.push(1 + (1 - 2 * pos) * mode.swing);
    }
    const sum = weights.reduce((a, b) => a + b, 0) || 1;
    return weights.map((w) => (referenceTotalSec * w) / sum);
  }

  function computeCombinedReadiness(swimList, gymList, recoveryScore) {
    const rec = Number.isFinite(Number(recoveryScore)) ? Math.max(1, Math.min(10, Number(recoveryScore))) : 7;
    const recentSwim = swimList.slice(-3);
    const recentGym = gymList.slice(-3);
    const avgSwimScore = recentSwim.length ? recentSwim.reduce((a, x) => a + (Number(x.score) || 7), 0) / recentSwim.length : 7;
    const avgGymScore = recentGym.length ? recentGym.reduce((a, x) => a + (Number(x.score) || 7), 0) / recentGym.length : 7;
    const gymTonnage = recentGym.reduce((sum, x) => {
      const loads = x.workingLoads && x.workingLoads.length ? x.workingLoads : x.loads || [];
      return sum + loads.reduce((a, b) => a + b, 0);
    }, 0);
    const swimMeters = recentSwim.reduce((sum, x) => {
      const info = parseWorkoutSetDistance(x.workout);
      return sum + (info ? info.totalDist : (x.times || []).length * (x.course === '50m' ? 50 : 25));
    }, 0);

    const loadPenalty = (gymTonnage > 2500 ? 1 : 0) + (swimMeters > 6000 ? 1 : 0);
    const fatigue = (avgSwimScore + avgGymScore) / 2;
    const index = Math.max(1, Math.min(10, rec - loadPenalty * 0.8 - (fatigue > 8.8 ? 0.7 : 0)));

    let stance = 'Improve';
    let bandMult = [0.985, 0.998];
    if (index < 5.0) {
      stance = 'Maintain / Recover';
      bandMult = [1.00, 1.03];
    } else if (index < 7.0) {
      stance = 'Maintain';
      bandMult = [0.995, 1.01];
    }

    return {
      index,
      recovery: rec,
      gymTonnage,
      swimMeters,
      stance,
      bandMult,
      formula: 'readiness = clamp(1..10, rec ' + rec + ' - loadPen ' + (loadPenalty * 0.8).toFixed(1) + ')',
    };
  }

  function computeSwimAnalysis(item, allSwim, allGym) {
    const times = Array.isArray(item.mainTimes) && item.mainTimes.length ? item.mainTimes : item.times || [];
    if (!times.length) return null;

    const actualTotal = times.reduce((a, b) => a + b, 0);
    const s = stats(times);
    const mode = getSwimModeMeta(item.aggression || 'push');
    const meterInfo = buildMeterLabels(item.workout, times.length, item.course);
    const goal = parseGoalTime(item.goal);

    let referenceTotal = actualTotal;
    let sourceLabel = mode.label + ' (actual total)';
    const workoutDist = meterInfo.setInfo ? meterInfo.setInfo.totalDist : 0;
    if (goal) {
      if (goal.goalDist && workoutDist > 0) {
        const ratio = workoutDist / goal.goalDist;
        if (ratio >= 0.5 && ratio <= 2.0) {
          referenceTotal = goal.totalSec * ratio;
          sourceLabel = 'Goal ' + goal.label + ' (' + goal.goalDist + 'm -> ' + workoutDist + 'm)';
        }
      } else if (!goal.goalDist && Math.abs(goal.totalSec - actualTotal) / Math.max(1, actualTotal) <= 0.35) {
        referenceTotal = goal.totalSec;
        sourceLabel = 'Goal ' + goal.label;
      }
    }

    const curve = buildSplitCurve(referenceTotal, times.length, mode);
    const targetAvg = curve.reduce((a, b) => a + b, 0) / curve.length;
    const totalDiff = actualTotal - referenceTotal;

    const readiness = computeCombinedReadiness(allSwim || [item], allGym || [], item.recovery);
    const rangeLow = actualTotal * readiness.bandMult[0];
    const rangeHigh = actualTotal * readiness.bandMult[1];

    const pbGap = goal ? s.min - goal.totalSec / Math.max(1, times.length) : null;
    const status = totalDiff <= 0
      ? Math.abs(totalDiff).toFixed(2) + 's faster than target'
      : totalDiff.toFixed(2) + 's slower than target';

    return {
      avg: s.mean,
      best: s.min,
      cv: s.cv,
      actualTotal,
      referenceTotal,
      target: targetAvg,
      rangeLow,
      rangeHigh,
      readiness,
      pbGap,
      curve,
      goal,
      mode,
      meterLabels: meterInfo.labels,
      stepM: meterInfo.stepM,
      sourceLabel,
      summary: 'Total ' + formatExactSec(actualTotal) + ' vs Target ' + formatExactSec(referenceTotal) + ' (' + status + ') · Next: ' + readiness.stance + ' [' + formatExactSec(rangeLow) + ' - ' + formatExactSec(rangeHigh) + ']',
      formulaText: mode.formula + ' · CV ' + s.cv.toFixed(1) + '% · ' + readiness.formula,
      detail: 'Best split: ' + formatExactSec(s.min) + ' · Workload: ' + readiness.swimMeters + 'm / Gym ' + readiness.gymTonnage.toFixed(0) + 'kg',
      targetRangeText: formatExactSec(rangeLow) + ' - ' + formatExactSec(rangeHigh),
      targetSplits: curve.map((sec, idx) => ({
        label: meterInfo.labels[idx] || ((idx + 1) * meterInfo.stepM + 'm'),
        sec,
        formatted: formatExactSec(sec),
      })),
      verticalLines: [
        'Target time next session: ' + formatExactSec(rangeLow) + ' - ' + formatExactSec(rangeHigh),
        'Time: ' + formatExactSec(actualTotal),
        'Best split: ' + formatExactSec(s.min),
      ],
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
    stats,
    buildSplitCurve,
    computeCombinedReadiness,
    computeSwimAnalysis,
  };
})(window);