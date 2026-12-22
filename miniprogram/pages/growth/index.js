const { formatStandardPgn } = require("../../utils/pgn");
const { listGames, listGoals, saveGoal, toggleGoal } = require("../../utils/storage");

Page({
  data: {
    games: [],
    filteredGames: [],
    folderTabs: [],
    activeFolder: "全部",
    goals: [],
    newGoal: "",
    totalGames: 0,
    winRate: 0,
    doneGoals: 0,
  },

  onShow() {
    this.refreshAll();
  },

  async refreshAll() {
    const [games, goals] = await Promise.all([listGames(), listGoals()]);
    const counts = {};
    games.forEach((g) => {
      const f = g.folder || "日常对局";
      counts[f] = (counts[f] || 0) + 1;
    });
    const folderTabs = [
      { name: "全部", count: games.length },
      ...Object.keys(counts).map((name) => ({ name, count: counts[name] })),
    ];

    const active =
      this.data.activeFolder === "全部" || counts[this.data.activeFolder]
        ? this.data.activeFolder
        : "全部";

    this.setData({ games, goals, folderTabs, activeFolder: active });
    this.applyFolderFilter(active, games, goals);
  },

  applyFolderFilter(folderName, gamesList, goalsList) {
    const games = gamesList || this.data.games;
    const goals = goalsList || this.data.goals;
    const filtered =
      folderName === "全部"
        ? games
        : games.filter((g) => (g.folder || "日常对局") === folderName);

    const total = filtered.length;
    let wins = 0;
    filtered.forEach((g) => {
      if ((g.color === "white" && g.result === "1-0") || (g.color === "black" && g.result === "0-1")) {
        wins += 1;
      }
    });
    const winRate = total > 0 ? Math.round((wins / total) * 100) : 0;
    const doneGoals = goals.filter((g) => g.done).length;

    this.setData({
      activeFolder: folderName,
      filteredGames: filtered,
      totalGames: total,
      winRate,
      doneGoals,
    });
  },

  selectFolderTab(e) {
    const name = e.currentTarget.dataset.name;
    this.applyFolderFilter(name);
  },

  onGoalInput(e) {
    this.setData({ newGoal: e.detail.value });
  },

  async addGoal() {
    const title = this.data.newGoal.trim();
    if (!title) {
      wx.showToast({ title: "请输入目标内容", icon: "none" });
      return;
    }
    await saveGoal(title, "");
    this.setData({ newGoal: "" });
    this.refreshAll();
  },

  async onToggleGoal(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const goal = this.data.goals[idx];
    if (!goal) return;
    await toggleGoal(goal);
    this.refreshAll();
  },

  exportFolderPgn() {
    const list = this.data.filteredGames || [];
    if (list.length === 0) {
      wx.showToast({ title: "当前目录暂无对局", icon: "none" });
      return;
    }
    const bundle = list.map((g) => formatStandardPgn(g)).join("\n\n");
    wx.setClipboardData({
      data: bundle,
      success: () => {
        wx.showToast({ title: `已复制 ${list.length} 盘 PGN`, icon: "success" });
      },
    });
  },

  openGame(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const game = this.data.filteredGames[idx];
    if (!game) return;
    const app = getApp();
    app.globalData.currentGame = game;
    wx.switchTab({ url: "/pages/review/index" });
  },
});
