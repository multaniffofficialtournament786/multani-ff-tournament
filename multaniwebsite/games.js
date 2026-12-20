import { sbClient, state, Toast, Sound, escapeHTML } from './config.js';
import { loadUserMissionState, saveUserMissionState } from './missions.js';

const GAME_PROGRESS_STORAGE_PREFIX = 'mff_game_progress_v2_';

function normalizeGameKey(gameKey) {
  let raw = String(gameKey || 'default').trim().toLowerCase();
  try {
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      const u = new URL(raw);
      raw = u.pathname.split('/').pop() || raw;
    }
  } catch (_) {}
  raw = raw.split('?')[0].split('#')[0];
  return raw.replace(/[^a-z0-9_-]/g, '_') || 'default';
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
    highScores: { ...(base?.highScores || {}) },
    gameTitles: { ...(base?.gameTitles || {}) }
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

  const incTitles = incoming?.gameTitles || {};
  for (const [rawKey, title] of Object.entries(incTitles)) {
    const k = normalizeGameKey(rawKey);
    if (title && String(title).trim()) {
      result.gameTitles[k] = String(title).trim();
    }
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

  let merged = { unlockedByGame: {}, highScores: {}, gameTitles: {} };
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
    gameTitles: data.gameTitles || {},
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
  if (!state.gameTitles || typeof state.gameTitles !== 'object') {
    state.gameTitles = {};
  }
  if (!state.gameCategories || typeof state.gameCategories !== 'object') {
    state.gameCategories = {};
  }
}

export function registerGameTitle(gameKey, title, category = '') {
  ensureGameStateContainers();
  const k = normalizeGameKey(gameKey);
  if (title && String(title).trim()) {
    state.gameTitles[k] = String(title).trim();
  }
  if (category && String(category).trim()) {
    state.gameCategories[k] = String(category).trim();
  }
}

function isLevelFocusedGame(gameName = '', category = '') {
  const text = `${gameName} ${category}`.toLowerCase();
  return /puzzle|jigsaw|ball\s*sort|maze|level|quest|sort/.test(text);
}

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
      highScores: state.gameHighScores,
      gameTitles: state.gameTitles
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
  state.gameTitles = combined.gameTitles;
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
    highScores: state.gameHighScores,
    gameTitles: state.gameTitles
  };

  writeLocalProgress(identity, combined);

  if (!sbClient) {
    console.warn('Supabase client missing during game progress save.');
    Toast?.show?.('Save warning: Supabase client ready nahi hai', 'error');
    return;
  }

  if (!identity.userId) {
    console.warn('No userId found during game progress save.');
    Toast?.show?.('Save warning: User login ID nahi mila', 'error');
    return;
  }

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
      const { error: fallbackErr } = await sbClient
        .from('user_game_progress')
        .upsert({
          user_id: identity.userId,
          unlocked_levels: state.unlockedLevels,
          updated_at: new Date().toISOString()
        });

      if (fallbackErr) {
        console.error('Error saving game progress:', error, fallbackErr);
        Toast?.show?.(`Save error: ${fallbackErr.message || error.message}`, 'error');
        return;
      }
    }
  } catch (err) {
    console.error('Error saving game progress:', err);
    Toast?.show?.(`Save error: ${err?.message || err}`, 'error');
  }
}

export async function unlockGameLevel(levelNumber, gameKey = 'default', gameTitle = '') {
  ensureGameStateContainers();

  const safeLevel = Math.max(1, Number(levelNumber) || 1);
  const k = normalizeGameKey(gameKey);
  if (gameTitle) registerGameTitle(k, gameTitle);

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

export async function saveGameHighScore(score, gameKey = 'default', gameTitle = '') {
  ensureGameStateContainers();

  const k = normalizeGameKey(gameKey);
  if (gameTitle) registerGameTitle(k, gameTitle);

  const nextScore = Math.max(0, Number(score) || 0);
  const prevScore = Math.max(0, Number(state.gameHighScores[k]) || 0);

  if (nextScore <= prevScore && !gameTitle) return prevScore;

  state.gameHighScores[k] = Math.max(prevScore, nextScore);

  const identity = await resolveUserIdentity();
  await persistGameProgress(identity);
  return state.gameHighScores[k];
}

export function getGameProgress(gameKey = 'default') {
  ensureGameStateContainers();
  const k = normalizeGameKey(gameKey);
  const levels = state.gameUnlockedLevels[k] || state.unlockedLevels || [1];
  const maxLevel = Math.max(1, ...levels.map((n) => Number(n) || 1));
  const highScore = Math.max(0, Number(state.gameHighScores[k]) || 0);
  return { unlockedLevels: levels, maxLevel, highScore };
}

export async function reportGameProgress({ gameId, gameTitle = '', unlockedLevel = 1, score = 0 }) {
  const k = normalizeGameKey(gameId || state.currentGamePlayingUrl || 'default');
  if (gameTitle) registerGameTitle(k, gameTitle);
  const safeLevel = Math.max(1, Number(unlockedLevel) || 1);
  const safeScore = Math.max(0, Number(score) || 0);
  if (safeLevel > 1) await unlockGameLevel(safeLevel, k, gameTitle);
  if (safeScore > 0) await saveGameHighScore(safeScore, k, gameTitle);
}

if (typeof window !== 'undefined') {
  window.MFF_REPORT_PROGRESS = reportGameProgress;

  if (!window.__MFF_GAME_BRIDGE_BOUND__) {
    window.__MFF_GAME_BRIDGE_BOUND__ = true;

    window.addEventListener('message', async (event) => {
      const msg = event?.data;
      if (!msg || typeof msg !== 'object') return;

      const iframe = document.getElementById('game-iframe');
      const gameKey = normalizeGameKey(msg.gameId || state.currentGamePlayingUrl || 'default');
      const gameTitle = String(msg.gameTitle || document.getElementById('active-game-title')?.innerText || '').trim();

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
        await reportGameProgress({
          gameId: gameKey,
          gameTitle,
          unlockedLevel,
          score
        });
      }
    });
  }
}

export async function renderMiniGamesLeaderboard() {
  await loadUserGameProgress();
  const view = document.getElementById('app-view');
  if (!view) return;

  view.innerHTML = `
    <div class="view-container" style="padding-bottom:84px;">
      <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:14px;">
        <button onclick="window.Router?.navigate?.('home')" class="btn btn-sm" style="background:#121826; color:#00f0ff; border:1px solid rgba(0,240,255,0.35); border-radius:8px; padding:6px 12px;">
          <i class="fa-solid fa-arrow-left"></i> Back
        </button>
        <div style="font-family:var(--font-gaming); font-size:15px; font-weight:800; color:#00f0ff; letter-spacing:0.6px;">
          ARCADE LEADERBOARD
        </div>
        <button id="mff-arcade-refresh" class="btn btn-sm" style="background:#121826; color:#ff2a85; border:1px solid rgba(255,42,133,0.4); border-radius:8px; padding:6px 10px;">
          <i class="fa-solid fa-rotate-right"></i>
        </button>
      </div>

      <div style="background:linear-gradient(135deg, rgba(0,240,255,0.12), rgba(138,43,226,0.16)); border:1px solid rgba(0,240,255,0.35); border-radius:16px; padding:14px; margin-bottom:14px; box-shadow:0 10px 30px rgba(0,0,0,0.45);">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:12px;">
          <div>
            <div style="font-size:11px; text-transform:uppercase; letter-spacing:1px; color:#7dd3fc;">Top 3 Per Game</div>
            <div style="font-size:15px; font-weight:800; color:#fff;">Mini Games Rankings</div>
          </div>
          <select id="arcade-game-filter" class="form-input" style="width:auto; min-width:130px; margin:0; padding:6px 10px; font-size:12px; background:#0b1020; color:#fff; border-color:rgba(0,240,255,0.4);">
            <option value="all">All Games (Top 3 Each)</option>
          </select>
        </div>
        <div id="arcade-top-three" style="display:grid; grid-template-columns:repeat(3,1fr); gap:8px;">
          <p style="grid-column:span 3; text-align:center; color:#94a3b8; font-size:12px;">Loading top players...</p>
        </div>
      </div>

      <div id="arcade-rank-list" style="display:flex; flex-direction:column; gap:12px;">
        <p style="text-align:center; color:#94a3b8; font-size:12px; padding:16px;">Loading rankings...</p>
      </div>
    </div>
  `;

  const filterEl = document.getElementById('arcade-game-filter');
  const topThreeEl = document.getElementById('arcade-top-three');
  const listEl = document.getElementById('arcade-rank-list');
  const refreshBtn = document.getElementById('mff-arcade-refresh');

  const gameMeta = new Map();
  const entries = [];

  try {
    const { data: games } = await sbClient
      .from('site_games')
      .select('id,title,category,game_url')
      .eq('is_active', true);

    (games || []).forEach((g) => {
      const key = normalizeGameKey(g.game_url || g.title || g.id);
      registerGameTitle(key, g.title, g.category || '');
      gameMeta.set(key, {
        gameKey: key,
        gameName: g.title || key,
        category: g.category || 'Arcade'
      });
      if (filterEl) {
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = g.title;
        filterEl.appendChild(opt);
      }
    });

    const { data: rows } = await sbClient
      .from('user_game_progress')
      .select('user_id, email, free_fire_uid, unlocked_levels, game_progress, updated_at')
      .limit(300);

    const userIds = (rows || []).map((r) => r.user_id).filter(Boolean);
    const profileMap = new Map();
    if (userIds.length) {
      const { data: profiles } = await sbClient
        .from('profiles')
        .select('id, full_name, free_fire_name, free_fire_uid, avatar_url')
        .in('id', userIds);
      (profiles || []).forEach((p) => profileMap.set(p.id, p));
    }

    for (const row of rows || []) {
      const p = profileMap.get(row.user_id) || {};
      const gp = row.game_progress && typeof row.game_progress === 'object' ? row.game_progress : {};
      const scores = gp.highScores || {};
      const levels = gp.unlockedByGame || {};
      const titles = gp.gameTitles || {};
      const keys = new Set([...Object.keys(scores), ...Object.keys(levels)]);

      for (const rawKey of keys) {
        const gKey = normalizeGameKey(rawKey);
        const score = Math.max(0, Number(scores[rawKey]) || 0);
        const lvls = Array.isArray(levels[rawKey])
          ? levels[rawKey]
          : (Array.isArray(row.unlocked_levels) ? row.unlocked_levels : [1]);
        const maxLevel = Math.max(1, ...lvls.map((n) => Number(n) || 1));
        if (score === 0 && maxLevel <= 1) continue;

        const meta = gameMeta.get(gKey) || {};
        const gameName = meta.gameName || titles[rawKey] || state.gameTitles?.[gKey] || gKey.replace(/[_-]+/g, ' ');
        const category = meta.category || state.gameCategories?.[gKey] || 'Arcade';

        if (!gameMeta.has(gKey)) {
          gameMeta.set(gKey, { gameKey: gKey, gameName, category });
        }

        entries.push({
          userId: row.user_id,
          playerName: p.free_fire_name || p.full_name || (row.email ? row.email.split('@')[0] : 'Player'),
          uid: p.free_fire_uid || row.free_fire_uid || 'N/A',
          dp: p.avatar_url || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&auto=format&fit=crop&q=60',
          gameKey: gKey,
          gameName,
          category,
          rankMode: isLevelFocusedGame(gameName, category) ? 'level' : 'score',
          maxLevel,
          score
        });
      }
    }
  } catch (err) {
    console.error('Arcade leaderboard error:', err);
  }

  const sortGameEntries = (list, mode) =>
    [...list].sort((a, b) =>
      mode === 'level'
        ? (b.maxLevel - a.maxLevel) || (b.score - a.score)
        : (b.score - a.score) || (b.maxLevel - a.maxLevel)
    );

  const renderPlayerCard = (item, rankIndex, mode) => {
    const glow = rankIndex === 0 ? '#00f0ff' : rankIndex === 1 ? '#a855f7' : '#ff2a85';
    const primaryStat = mode === 'level' ? `LVL ${item.maxLevel}` : `${item.score} PTS`;
    const secondaryStat = mode === 'level' ? `Best ${item.score}` : `Lvl ${item.maxLevel}`;

    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:12px;background:rgba(15,23,42,0.92);border:1px solid rgba(0,240,255,0.2);">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <span style="font-family:var(--font-gaming);font-size:12px;font-weight:800;color:${glow};width:26px;">#${rankIndex + 1}</span>
          <img src="${escapeHTML(item.dp)}" style="width:40px;height:40px;border-radius:50%;object-fit:cover;border:1.5px solid ${glow};flex-shrink:0;" />
          <div style="min-width:0;">
            <div style="font-size:13px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHTML(item.playerName)}</div>
            <div style="font-size:10px;color:#94a3b8;">UID: ${escapeHTML(item.uid)} • <span style="color:#38bdf8;">${escapeHTML(item.gameName)}</span></div>
          </div>
        </div>
        <div style="text-align:right;flex-shrink:0;">
          <div style="font-size:13px;font-weight:800;color:${glow};">${primaryStat}</div>
          <div style="font-size:10px;color:#cbd5e1;">${secondaryStat}</div>
        </div>
      </div>
    `;
  };

  const paint = (selected = 'all') => {
    if (selected !== 'all') {
      const meta = gameMeta.get(selected) || { gameName: selected, category: 'Arcade' };
      const mode = isLevelFocusedGame(meta.gameName, meta.category) ? 'level' : 'score';
      const top3 = sortGameEntries(entries.filter((e) => e.gameKey === selected), mode).slice(0, 3);

      topThreeEl.innerHTML = top3.length
        ? top3.map((item, i) => {
            const glow = i === 0 ? '#00f0ff' : i === 1 ? '#a855f7' : '#ff2a85';
            const statText = mode === 'level' ? `LVL ${item.maxLevel}` : `${item.score} pts`;
            return `
              <div style="background:#0a0f1d; border:1px solid ${glow}; border-radius:12px; padding:8px; text-align:center;">
                <div style="font-size:10px; font-weight:800; color:${glow}; margin-bottom:4px;">TOP 0${i + 1}</div>
                <img src="${escapeHTML(item.dp)}" style="width:44px;height:44px;border-radius:50%;object-fit:cover;border:2px solid ${glow};margin:0 auto 5px;display:block;" />
                <div style="font-size:11px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHTML(item.playerName)}</div>
                <div style="font-size:9px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">UID: ${escapeHTML(item.uid)}</div>
                <div style="font-size:10px;color:${glow};font-weight:800;margin-top:3px;">${statText}</div>
              </div>
            `;
          }).join('')
        : `<p style="grid-column:span 3;text-align:center;color:#94a3b8;font-size:12px;">Is game ka abhi koi record nahi hai</p>`;

      listEl.innerHTML = `
        <div style="background:rgba(10,15,29,0.9);border:1px solid rgba(0,240,255,0.25);border-radius:14px;padding:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <span style="font-size:13px;font-weight:800;color:#fff;">${escapeHTML(meta.gameName)}</span>
            <span style="font-size:10px;padding:2px 8px;border-radius:999px;background:rgba(0,240,255,0.12);color:#00f0ff;font-weight:700;">
              ${mode === 'level' ? 'TOP LEVEL' : 'TOP SCORE'}
            </span>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${top3.length ? top3.map((item, idx) => renderPlayerCard(item, idx, mode)).join('') : `<p style="text-align:center;color:#94a3b8;font-size:12px;padding:10px;">Abhi kisi player ka record nahi hai.</p>`}
          </div>
        </div>
      `;
      return;
    }

    const groups = Array.from(gameMeta.values())
      .map((meta) => {
        const mode = isLevelFocusedGame(meta.gameName, meta.category) ? 'level' : 'score';
        const top3 = sortGameEntries(entries.filter((e) => e.gameKey === meta.gameKey), mode).slice(0, 3);
        return { ...meta, mode, top3 };
      })
      .filter((g) => g.top3.length > 0);

    const showcase = groups.slice(0, 3);
    topThreeEl.innerHTML = showcase.length
      ? showcase.map((g, i) => {
          const leader = g.top3[0];
          const glow = i === 0 ? '#00f0ff' : i === 1 ? '#a855f7' : '#ff2a85';
          const statText = g.mode === 'level' ? `LVL ${leader.maxLevel}` : `${leader.score} pts`;
          return `
            <div style="background:#0a0f1d; border:1px solid ${glow}; border-radius:12px; padding:8px; text-align:center;">
              <div style="font-size:10px; font-weight:800; color:${glow}; margin-bottom:4px;">${escapeHTML(g.gameName)}</div>
              <img src="${escapeHTML(leader.dp)}" style="width:44px;height:44px;border-radius:50%;object-fit:cover;border:2px solid ${glow};margin:0 auto 5px;display:block;" />
              <div style="font-size:11px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHTML(leader.playerName)}</div>
              <div style="font-size:9px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">UID: ${escapeHTML(leader.uid)}</div>
              <div style="font-size:10px;color:${glow};font-weight:800;margin-top:3px;">${statText}</div>
            </div>
          `;
        }).join('')
      : `<p style="grid-column:span 3;text-align:center;color:#94a3b8;font-size:12px;">No records yet</p>`;

    listEl.innerHTML = groups.length
      ? groups.map((g) => `
          <div style="background:rgba(10,15,29,0.9);border:1px solid rgba(0,240,255,0.22);border-radius:14px;padding:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span style="font-size:13px;font-weight:800;color:#fff;">🎮 ${escapeHTML(g.gameName)}</span>
              <span style="font-size:10px;padding:2px 8px;border-radius:999px;background:rgba(168,85,247,0.16);color:#d8b4fe;font-weight:700;">
                ${g.mode === 'level' ? 'BY LEVEL' : 'BY SCORE'}
              </span>
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${g.top3.map((item, idx) => renderPlayerCard(item, idx, g.mode)).join('')}
            </div>
          </div>
        `).join('')
      : `<p style="text-align:center;color:#94a3b8;font-size:12px;padding:16px;">Abhi kisi game ka level ya score record nahi hua.</p>`;
  };

  filterEl?.addEventListener('change', () => paint(filterEl.value));
  refreshBtn?.addEventListener('click', () => renderMiniGamesLeaderboard());
  paint('all');
}

window.renderMiniGamesLeaderboard = renderMiniGamesLeaderboard;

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
      registerGameTitle(gameKey, g.title, g.category || '');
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

    const gameKey = normalizeGameKey(gameUrl || title);
    registerGameTitle(gameKey, title);

    loadUserMissionState(true);
    loadUserGameProgress().then(() => {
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
