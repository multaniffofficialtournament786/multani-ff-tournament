(function () {
  const fileName = (location.pathname.split('/').pop() || 'game').toLowerCase();
  const titleFromDom = (document.title || fileName).trim();

  let maxLevel = 1;
  let highScore = 0;
  let lastSignature = '';

  function extractNumbers(val) {
    let lvl = 0;
    let score = 0;

    if (typeof val === 'number' && Number.isFinite(val)) {
      score = Math.max(score, val);
    } else if (Array.isArray(val)) {
      const nums = val.map(Number).filter((n) => Number.isFinite(n) && n > 0);
      if (nums.length) lvl = Math.max(lvl, ...nums);
    } else if (val && typeof val === 'object') {
      for (const [k, v] of Object.entries(val)) {
        const key = String(k).toLowerCase();
        if (key.includes('level') || key.includes('unlocked') || key.includes('stage')) {
          if (Array.isArray(v)) {
            const nums = v.map(Number).filter((n) => Number.isFinite(n) && n > 0);
            if (nums.length) lvl = Math.max(lvl, ...nums);
          } else {
            const n = Number(v);
            if (Number.isFinite(n) && n > 0) lvl = Math.max(lvl, n);
          }
        }
        if (key.includes('score') || key.includes('best') || key.includes('high') || key.includes('point')) {
          const n = Number(v);
          if (Number.isFinite(n) && n >= 0) score = Math.max(score, n);
        }
      }
    }
    return { lvl, score };
  }

  function sendProgress(unlockedLevel, score) {
    const nextLvl = Math.max(maxLevel, Number(unlockedLevel) || 1);
    const nextScore = Math.max(highScore, Number(score) || 0);

    maxLevel = nextLvl;
    highScore = nextScore;

    const sig = `${fileName}:${maxLevel}:${highScore}`;
    if (sig === lastSignature) return;
    lastSignature = sig;

    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'MFF_SAVE_PROGRESS',
          gameId: fileName,
          gameTitle: titleFromDom,
          unlockedLevel: maxLevel,
          score: highScore
        }, '*');
      }
    } catch (_) {}
  }

  // Games ke andar se direct call karne ke liye: window.mffReport(level, score)
  window.mffReport = sendProgress;

  // Parent se saved progress aaye to local max merge karein
  window.addEventListener('message', (event) => {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'MFF_PROGRESS_DATA') {
      const remoteLvl = Math.max(1, Number(msg.maxLevel) || 1);
      const remoteScore = Math.max(0, Number(msg.highScore) || 0);
      if (remoteLvl > maxLevel) maxLevel = remoteLvl;
      if (remoteScore > highScore) highScore = remoteScore;
    }
  });

  // localStorage writes auto-detect karke parent ko bhejein
  const origSetItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = function (key, value) {
    origSetItem(key, value);
    try {
      const k = String(key || '').toLowerCase();
      if (k.startsWith('mff_game_progress')) return;
      let parsed = value;
      try { parsed = JSON.parse(value); } catch (_) {}
      const found = extractNumbers(parsed);
      if (found.lvl > 1 || found.score > 0) {
        sendProgress(found.lvl || maxLevel, found.score || highScore);
      }
    } catch (_) {}
  };

  // Load request on start
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({
        type: 'MFF_LOAD_PROGRESS',
        gameId: fileName,
        gameTitle: titleFromDom
      }, '*');
    }
  } catch (_) {}
})();
