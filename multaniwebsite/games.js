import { sbClient, state, Toast, Sound, escapeHTML } from './config.js';
import { loadUserMissionState, saveUserMissionState } from './missions.js';

const GAME_PROGRESS_STORAGE_PREFIX = 'mff_game_progress_v2_';

function normalizeGameKey(gameKey) {
  return String(gameKey || 'default')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_') || 'default';
}

function getIdentityKey(identity = {}) {
  const uidPart = identity.userId ? `uid_${identity.userId}` : '';
  const emailPart = identity.email ? `mail_${String(identity.email).trim().toLowerCase()}` : '';
  const ffPart = identity.freeFireUid ? `ff_${String(identity.freeFireUid).trim()}` : '';
  return [uidPart, emailPart, ffPart].filter(Boolean).join('__') || 'global';
}

function getLocalStorageKey(identityKey = 'global') {
  return `${GAME_PROGRESS_STORAGE_PREFIX}${identityKey}`;
}

function mergeProgressObjects(base, incoming) {
  const result = {
    unlockedByGame: { ...(base?.unlockedByGame || {}) },
    highScores: { ...(base?.highScores || {}) }
  };

  const incLevels = incoming?.unlockedByGame || {};
  for (const [rawKey, levels] of Object.entries(incLevels)) {
    const k = normalizeGameKey(rawKey);
    const prev = Array.isArray(result.unlockedByGame[k]) ? result.unlockedByGame[k] : [1];
    const next = Array.isArray(levels) ? levels : [1];
    result.unlockedByGame[k] = Array.from(
      new Set([
        ...prev.map((n) => Math.max(1, Number(n) || 1)),
        ...next.map((n) => Math.max(1, Number(n) || 1))
      ])
    ).sort((a, b) => a - b);
  }

  const incScores = incoming?.highScores || {};
  for (const [rawKey, score] of Object.entries(incScores)) {
    const k = normalizeGameKey(rawKey);
    const prevScore = Math.max(0, Number(result.highScores[k]) || 0);
    const nextScore = Math.max(0, Number(score) || 0);
    result.highScores[k] = Math.max(prevScore, nextScore);
  }

  return result;
}

async function resolveUserIdentity() {
  let userId = state.currentUser?.id || null;
  let email = state.currentUser?.email || state.currentProfile?.email || null;
  let freeFireUid = state.currentProfile?.free_fire_uid || null;

  try {
    const authRes = await sbClient?.auth?.getUser?.();
    const user = authRes?.data?.user;
    if (user) {
      userId = user.id || userId;
      email = user.email || email;
    }
  } catch (_) {}

  if (userId && !freeFireUid && sbClient) {
    try {
      const { data: profile } = await sbClient
        .from('profiles')
        .select('free_fire_uid, email')
        .eq('id', userId)
        .single();
      if (profile) {
        freeFireUid = profile.free_fire_uid || freeFireUid;
        email = profile.email || email;
      }
    } catch (_) {}
  }

  return { userId, email, freeFireUid };
}

function readLocalProgress(identity) {
  const keys = [
    getLocalStorageKey(getIdentityKey(identity)),
    getLocalStorageKey(getIdentityKey({ userId: identity.userId })),
    getLocalStorageKey(getIdentityKey({ email: identity.email })),
    getLocalStorageKey('global')
  ];

  let merged = { unlockedByGame: {}, highScores: {} };
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      merged = mergeProgressObjects(merged, parsed);
    } catch (_) {}
  }
  return merged;
}

function writeLocalProgress(identity, data) {
  const payload = JSON.stringify({
    unlockedByGame: data.unlockedByGame || {},
    highScores: data.highScores || {},
    email: identity.email || null,
    freeFireUid: identity.freeFireUid || null,
    updatedAt: Date.now()
  });

  const targetKeys = new Set([
    getLocalStorageKey(getIdentityKey(identity)),
    getLocalStorageKey('global')
  ]);
  if (identity.userId) targetKeys.add(getLocalStorageKey(getIdentityKey({ userId: identity.userId })));
  if (identity.email) targetKeys.add(getLocalStorageKey(getIdentityKey({ email: identity.email })));

  for (const k of targetKeys) {
    try {
      localStorage.setItem(k, payload);
    } catch (_) {}
  }
}

function ensureGameStateContainers() {
  if (!Array.isArray(state.unlockedLevels) || state.unlockedLevels.length === 0) {
    state.unlockedLevels = [1];
  }
  if (!state.gameUnlockedLevels || typeof state.gameUnlockedLevels !== 'object') {
    state.gameUnlockedLevels = { default: [...state.unlockedLevels] };
  }
  if (!state.gameHighScores || typeof state.gameHighScores !== 'object') {
    state.gameHighScores = {};
  }
}

/**
 * Supabase (by user_id / email / free_fire_uid) aur local backup se lifetime progress load karta hai
 */
export async function loadUserGameProgress() {
  ensureGameStateContainers();

  const identity = await resolveUserIdentity();
  const localData = readLocalProgress(identity);

  let combined = mergeProgressObjects(
    {
      unlockedByGame: {
        ...state.gameUnlockedLevels,
        default: state.unlockedLevels
      },
      highScores: state.gameHighScores
    },
    localData
  );

  if (sbClient && (identity.userId || identity.email || identity.freeFireUid)) {
    try {
      let query = sbClient
        .from('user_game_progress')
        .select('user_id, email, free_fire_uid, unlocked_levels, game_progress, updated_at');

      if (identity.userId) {
        query = query.eq('user_id', identity.userId);
      } else if (identity.email) {
        query = query.eq('email', identity.email);
      } else if (identity.freeFireUid) {
        query = query.eq('free_fire_uid', identity.freeFireUid);
      }

      const { data, error } = await query.maybeSingle();

      if (error && error.code !== 'PGRST116') {
        console.error('Error loading game progress:', error);
      }

      if (data) {
        if (Array.isArray(data.unlocked_levels) && data.unlocked_levels.length > 0) {
          combined = mergeProgressObjects(combined, {
            unlockedByGame: { default: data.unlocked_levels }
          });
        }
        if (data.game_progress && typeof data.game_progress === 'object') {
          combined = mergeProgressObjects(combined, data.game_progress);
        }
      }
    } catch (err) {
      console.error('Error loading remote game progress:', err);
    }
  }

  state.gameUnlockedLevels = combined.unlockedByGame;
  state.gameHighScores = combined.highScores;
  state.unlockedLevels = combined.unlockedByGame.default || [1];

  writeLocalProgress(identity, combined);
}

async function persistGameProgress(identity) {
  ensureGameStateContainers();

  const combined = {
    unlockedByGame: {
      ...state.gameUnlockedLevels,
      default: state.unlockedLevels
    },
    highScores: state.gameHighScores
  };

  writeLocalProgress(identity, combined);

  if (!sbClient || !identity.userId) return;

  try {
    const payload = {
      user_id: identity.userId,
      email: identity.email || null,
      free_fire_uid: identity.freeFireUid || null,
      unlocked_levels: state.unlockedLevels,
      game_progress: combined,
      updated_at: new Date().toISOString()
    };

    const { error } = await sbClient
      .from('user_game_progress')
      .upsert(payload, { onConflict: 'user_id' });

    if (error) {
      await sbClient
        .from('user_game_progress')
        .upsert({
          user_id: identity.userId,
          unlocked_levels: state.unlockedLevels,
          updated_at: new Date().toISOString()
        });
    }
  } catch (err) {
    console.error('Error saving game progress:', err);
  }
}

export async function unlockGameLevel(levelNumber, gameKey = 'default') {
  ensureGameStateContainers();

  const safeLevel = Math.max(1, Number(levelNumber) || 1);
  const k = normalizeGameKey(gameKey);

  const currentGameLevels = state.gameUnlockedLevels[k] || [1];
  if (!currentGameLevels.includes(safeLevel)) {
    currentGameLevels.push(safeLevel);
  }
  state.gameUnlockedLevels[k] = Array.from(new Set(currentGameLevels)).sort((a, b) => a - b);

  if (k === 'default' && !state.unlockedLevels.includes(safeLevel)) {
    state.unlockedLevels = [...state.unlockedLevels, safeLevel].sort((a, b) => a - b);
  }

  const identity = await resolveUserIdentity();
  await persistGameProgress(identity);
}

export async function saveGameHighScore(score, gameKey = 'default') {
  ensureGameStateContainers();

  const k = normalizeGameKey(gameKey);
  const nextScore = Math.max(0, Number(score) || 0);
  const prevScore = Math.max(0, Number(state.gameHighScores[k]) || 0);

  if (nextScore <= prevScore) return prevScore;

  state.gameHighScores[k] = nextScore;

  const identity = await resolveUserIdentity();
  await persistGameProgress(identity);
  return nextScore;
}

export function getGameProgress(gameKey = 'default') {
  ensureGameStateContainers();
  const k = normalizeGameKey(gameKey);
  const levels = state.gameUnlockedLevels[k] || state.unlockedLevels || [1];
  const maxLevel = Math.max(1, ...levels.map((n) => Number(n) || 1));
  const highScore = Math.max(0, Number(state.gameHighScores[k]) || 0);
  return { unlockedLevels: levels, maxLevel, highScore };
}

if (typeof window !== 'undefined' && !window.__MFF_GAME_BRIDGE_BOUND__) {
  window.__MFF_GAME_BRIDGE_BOUND__ = true;

  window.addEventListener('message', async (event) => {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;

    const iframe = document.getElementById('game-iframe');
    const gameKey = normalizeGameKey(msg.gameId || state.currentGamePlayingUrl || 'default');

    if (msg.type === 'MFF_LOAD_PROGRESS') {
      await loadUserGameProgress();
      const progress = getGameProgress(gameKey);
      iframe?.contentWindow?.postMessage(
        { type: 'MFF_PROGRESS_DATA', gameId: msg.gameId, ...progress },
        '*'
      );
    }

    if (msg.type === 'MFF_SAVE_PROGRESS') {
      const unlockedLevel = Number(msg.unlockedLevel ?? msg.level ?? 1);
      const score = Number(msg.score ?? msg.highScore ?? 0);

      if (unlockedLevel > 1) {
        await unlockGameLevel(unlockedLevel, gameKey);
      }
      if (score > 0) {
        await saveGameHighScore(score, gameKey);
      }
    }
  });
}

export async function renderGamesList() {
  loadUserMissionState(true);
  await loadUserGameProgress();

  const view = document.getElementById('app-view');

  view.innerHTML = `
    <div class="view-container">
      <div style="margin-bottom:14px;">
        <button onclick="window.openDailyMissionsModal()" class="btn btn-primary" style="background:linear-gradient(135deg, #ff9800, #ff5722); color:#fff; font-size:15px; font-weight:800; border:1.5px solid #ffbe00; box-shadow:0 0 16px rgba(255,152,0,0.5); padding:12px; display:flex; justify-content:space-between; align-items:center;">
          <span style="display:flex; align-items:center; gap:8px;">
            <i class="fa-solid fa-bullseye" style="font-size:18px; color:var(--accent-gold);"></i> 
            <span>🎯 DAILY MISSIONS (کھیلیں اور کوائنز کمائیں)</span>
          </span>
          <span style="font-size:11px; background:#000; color:var(--accent-gold); padding:3px 8px; border-radius:12px; font-family:var(--font-gaming);">OPEN REWARDS</span>
        </button>
      </div>

      <div class="section-title">
        <span><i class="fa-solid fa-gamepad text-gold"></i> Play Multani FF Games</span>
      </div>
      <p style="font-size:12px; color:var(--text-muted); margin-bottom:14px;">Bina download kiye direct web par play karein!</p>

      <div id="dynamic-games-container" style="display:grid; grid-template-columns: repeat(2, 1fr); gap:12px;">
        <p style="grid-column: span 2; text-align:center; color:var(--text-dim); padding:20px; font-size:12px;">Loading games from Admin Panel...</p>
      </div>
    </div>
  `;

  const container = document.getElementById('dynamic-games-container');

  try {
    const { data: dbGames, error } = await sbClient
      .from('site_games')
      .select('*')
      .eq('is_active', true)
      .order('id', { ascending: true });

    if (error) throw error;

    if (!dbGames || dbGames.length === 0) {
      container.innerHTML = `<p style="grid-column: span 2; text-align:center; color:var(--text-dim); padding:20px; font-size:12px;">No active games available right now.</p>`;
      return;
    }

    container.innerHTML = dbGames.map((g, index) => {
      const imgLoadAttr = index < 4 ? 'fetchpriority="high"' : 'loading="lazy"';
      const gameKey = normalizeGameKey(g.game_url || g.title || g.id);
      const progress = getGameProgress(gameKey);

      return `
        <div class="player-hero-card" style="margin-bottom:0; padding:12px; display:flex; flex-direction:column; align-items:center; text-align:center; justify-content:space-between; gap:10px;">
          <div style="width:100%; display:flex; flex-direction:column; align-items:center;">
            <img src="${g.logo_url || 'https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=300&auto=format&fit=crop&q=80'}" decoding="async" ${imgLoadAttr} style="width:72px; height:72px; border-radius:12px; object-fit:cover; border:1.5px solid var(--border-color); margin-bottom:8px;" />
            <h4 style="font-size:13px; font-weight:700; color:#fff; width:100%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHTML(g.title)}</h4>
            <span style="font-size:10px; color:var(--accent-cyan); display:block; margin-top:2px;">${escapeHTML(g.category || 'Arcade')}</span>
            <span style="font-size:10px; color:var(--accent-gold); display:block; margin-top:4px;">Lvl ${progress.maxLevel} • Best ${progress.highScore}</span>
          </div>

          <button onclick="window.launchGame('${g.game_url}', '${escapeHTML(g.title)}')" class="btn btn-primary btn-sm" style="width:100%; padding:8px 6px; font-size:11px; background:linear-gradient(135deg, #00f0ff, #0077ff); color:#000; font-weight:800; border-radius:6px;">
            <i class="fa-solid fa-play"></i> PLAY
          </button>
        </div>
      `;
    }).join('');
  } catch (err) {
    container.innerHTML = `<p style="grid-column: span 2; text-align:center; color:red; padding:20px; font-size:12px;">Error loading games: ${escapeHTML(err.message)}</p>`;
  }
}

export function launchGame(gameUrl, title) {
  Sound.playBrandName();

  const modal = document.getElementById('game-player-modal');
  const iframe = document.getElementById('game-iframe');
  const titleEl = document.getElementById('active-game-title');

  if (modal && iframe) {
    iframe.src = gameUrl;
    if (titleEl) titleEl.innerText = title;
    modal.classList.remove('hidden');

    loadUserMissionState(true);
    loadUserGameProgress().then(() => {
      const gameKey = normalizeGameKey(gameUrl || title);
      const progress = getGameProgress(gameKey);
      iframe.contentWindow?.postMessage(
        { type: 'MFF_PROGRESS_DATA', gameId: gameKey, ...progress },
        '*'
      );
    });

    state.currentGameSessionStart = Date.now();
    state.currentGamePlayingUrl = gameUrl;

    if (state.activeGamePlayTimer) clearInterval(state.activeGamePlayTimer);
    state.activeGamePlayTimer = setInterval(() => {
      if (state.isWindowActive && document.visibilityState === 'visible') {
        state.userMissionState.playedSeconds += 1;
        if (state.userMissionState.playedSeconds % 10 === 0) {
          saveUserMissionState();
        }
      }
    }, 1000);
  }
}

export function closeGamePlayer() {
  const modal = document.getElementById('game-player-modal');
  const iframe = document.getElementById('game-iframe');
  if (modal && iframe) {
    iframe.src = '';
    modal.classList.add('hidden');
  }

  if (state.activeGamePlayTimer) {
    clearInterval(state.activeGamePlayTimer);
    state.activeGamePlayTimer = null;
  }

  if (state.currentGameSessionStart && state.currentGamePlayingUrl) {
    const sessionDurationSeconds = (Date.now() - state.currentGameSessionStart) / 1000;

    if (sessionDurationSeconds >= 30) {
      if (!state.userMissionState.playedGamesList.includes(state.currentGamePlayingUrl)) {
        state.userMissionState.playedGamesList.push(state.currentGamePlayingUrl);
        Toast.show(`Nayi game verify ho gayi! (${state.userMissionState.playedGamesList.length}/10)`, 'success');
      } else {
        Toast.show('Yeh game pehle se count ho chuki hai. Koi doosri nayi game khelein!', 'info');
      }
    } else {
      Toast.show('Game 30 seconds se kam kheli gayi, is liye count nahi hui!', 'info');
    }
  }

  state.currentGameSessionStart = null;
  state.currentGamePlayingUrl = null;
  saveUserMissionState();
}
