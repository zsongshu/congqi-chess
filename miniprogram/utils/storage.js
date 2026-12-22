const LOCAL_GAMES_KEY = "congqi_local_games";
const LOCAL_GOALS_KEY = "congqi_local_goals";
const DEFAULT_FOLDER = "日常对局";

function getDb() {
  if (wx.cloud && wx.cloud.database) {
    return wx.cloud.database();
  }
  return null;
}

function readLocal(key) {
  try {
    return wx.getStorageSync(key) || [];
  } catch (e) {
    return [];
  }
}

function writeLocal(key, list) {
  try {
    wx.setStorageSync(key, list);
  } catch (e) {
    console.warn("本地缓存写入失败", e);
  }
}

async function saveGame(game) {
  const doc = {
    folder: (game.folder || "").trim() || DEFAULT_FOLDER,
    opponent: game.opponent || "未命名对手",
    opponentElo: game.opponentElo || "",
    color: game.color || "white",
    result: game.result || "1-0",
    opening: game.opening || "待识别开局",
    pgn: game.pgn || "",
    photoFileId: game.photoFileId || "",
    moveCount: game.moveCount || 0,
    accuracy: game.accuracy || null,
    acpl: game.acpl || null,
    blunders: game.blunders || null,
    coachNote: game.coachNote || "",
    createdAt: Date.now(),
  };

  const db = getDb();
  if (db) {
    try {
      const res = await db.collection("games").add({ data: doc });
      return { ...doc, _id: res._id, synced: true };
    } catch (err) {
      console.warn("云端保存失败，暂存本地：", err);
    }
  }
  const local = readLocal(LOCAL_GAMES_KEY);
  const item = { ...doc, _id: `local_${Date.now()}`, synced: false };
  local.unshift(item);
  writeLocal(LOCAL_GAMES_KEY, local);
  return item;
}

async function listGames() {
  const db = getDb();
  if (db) {
    try {
      const res = await db.collection("games").orderBy("createdAt", "desc").limit(100).get();
      if (res.data && res.data.length > 0) {
        return res.data.map((g) => ({
          ...g,
          folder: (g.folder || "").trim() || DEFAULT_FOLDER,
        }));
      }
    } catch (err) {
      console.warn("云端读取对局失败，使用本地数据：", err);
    }
  }
  return readLocal(LOCAL_GAMES_KEY).map((g) => ({
    ...g,
    folder: (g.folder || "").trim() || DEFAULT_FOLDER,
  }));
}

async function listFolders(gamesInput) {
  const games = gamesInput || (await listGames());
  const set = new Set();
  games.forEach((g) => {
    const f = (g.folder || "").trim() || DEFAULT_FOLDER;
    set.add(f);
  });
  return Array.from(set);
}

async function saveGoal(title, metric) {
  const doc = {
    title,
    metric: metric || "",
    done: false,
    createdAt: Date.now(),
  };
  const db = getDb();
  if (db) {
    try {
      const res = await db.collection("goals").add({ data: doc });
      return { ...doc, _id: res._id };
    } catch (err) {
      console.warn("云端保存目标失败，暂存本地：", err);
    }
  }
  const local = readLocal(LOCAL_GOALS_KEY);
  const item = { ...doc, _id: `goal_${Date.now()}` };
  local.unshift(item);
  writeLocal(LOCAL_GOALS_KEY, local);
  return item;
}

async function listGoals() {
  const db = getDb();
  if (db) {
    try {
      const res = await db.collection("goals").orderBy("createdAt", "desc").limit(30).get();
      if (res.data && res.data.length > 0) return res.data;
    } catch (err) {
      console.warn("云端读取目标失败，使用本地数据：", err);
    }
  }
  return readLocal(LOCAL_GOALS_KEY);
}

async function toggleGoal(goal) {
  const nextDone = !goal.done;
  const db = getDb();
  if (db && goal._id && !String(goal._id).startsWith("goal_")) {
    try {
      await db.collection("goals").doc(goal._id).update({ data: { done: nextDone } });
      return nextDone;
    } catch (err) {
      console.warn("云端更新目标失败：", err);
    }
  }
  const local = readLocal(LOCAL_GOALS_KEY).map((g) =>
    g._id === goal._id ? { ...g, done: nextDone } : g
  );
  writeLocal(LOCAL_GOALS_KEY, local);
  return nextDone;
}

module.exports = {
  DEFAULT_FOLDER,
  saveGame,
  listGames,
  listFolders,
  saveGoal,
  listGoals,
  toggleGoal,
};
