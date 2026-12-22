const { SAMPLE_PGN, parsePgn, buildRenderGrid, formatStandardPgn } = require("../../utils/pgn");
const { listGames, saveGoal } = require("../../utils/storage");

function buildMoveRows(moves) {
  const list = moves || [];
  const rows = [];
  for (let i = 0; i < list.length; i += 2) {
    const w = list[i];
    const b = list[i + 1];
    rows.push({
      moveNo: w ? w.moveNo : Math.floor(i / 2) + 1,
      white: w ? w.san : "",
      whiteIndex: w ? w.index : -1,
      black: b ? b.san : "",
      blackIndex: b ? b.index : -1,
    });
  }
  return rows;
}

Page({
  data: {
    game: {},
    moves: [],
    moveRows: [],
    snapshots: [],
    stepIndex: 0,
    maxStep: 0,
    currentLabel: "初始局面",
    grid: [],
    flipped: false,
    analyzing: false,
    suggestedGoal: "",
  },

  async onShow() {
    const app = getApp();
    let target = app.globalData.currentGame;
    if (!target) {
      const games = await listGames();
      if (games && games.length > 0) {
        target = games[0];
        app.globalData.currentGame = target;
      } else {
        target = {
          folder: "示例目录",
          opponent: "示例棋局",
          opening: "西班牙开局",
          color: "white",
          result: "1-0",
          pgn: SAMPLE_PGN,
          coachNote: "当前展示内置示例棋局。去「1 录入」填入你自己的比赛记录纸或 PGN，就能自动保存并回放。",
        };
      }
    }
    this.loadGame(target);
  },

  loadGame(game) {
    const parsed = parsePgn(game.pgn || SAMPLE_PGN);
    const snapshots = parsed.snapshots || [];
    const moves = parsed.moves || [];
    const maxStep = Math.max(0, snapshots.length - 1);
    const startIdx = Math.min(maxStep, 0);
    const flipped = game.color === "black";
    this.setData({
      game,
      moves,
      moveRows: buildMoveRows(moves),
      snapshots,
      stepIndex: startIdx,
      maxStep,
      flipped,
    });
    this.renderStep(startIdx, flipped);
  },

  renderStep(idx, flipped) {
    const snap = this.data.snapshots[idx];
    if (!snap) return;
    this.setData({
      stepIndex: idx,
      currentLabel: snap.moveLabel,
      grid: buildRenderGrid(snap, flipped),
    });
  },

  flipBoard() {
    const nextFlipped = !this.data.flipped;
    this.setData({ flipped: nextFlipped });
    this.renderStep(this.data.stepIndex, nextFlipped);
  },

  goFirst() {
    this.renderStep(0, this.data.flipped);
  },

  goPrev() {
    const idx = Math.max(0, this.data.stepIndex - 1);
    this.renderStep(idx, this.data.flipped);
  },

  goNext() {
    const idx = Math.min(this.data.maxStep, this.data.stepIndex + 1);
    this.renderStep(idx, this.data.flipped);
  },

  goLast() {
    this.renderStep(this.data.maxStep, this.data.flipped);
  },

  jumpTo(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    this.renderStep(idx, this.data.flipped);
  },

  async runCoachAnalysis() {
    const game = this.data.game || {};
    if (!game.pgn) {
      wx.showToast({ title: "当前没有可复盘的棋谱", icon: "none" });
      return;
    }
    this.setData({ analyzing: true });
    try {
      const res = await wx.cloud.callFunction({
        name: "aiService",
        data: {
          action: "analyze",
          gameId: game._id || "",
          pgn: game.pgn,
          color: game.color || "white",
          opponent: game.opponent || "",
          result: game.result || "",
          opening: game.opening || "",
        },
      });
      const result = res.result || {};
      if (!result.ok) {
        wx.showModal({
          title: result.needConfig ? "待配置 AI 密钥" : "生成失败",
          content: result.error || "请检查云函数环境变量或稍后重试",
          showCancel: false,
        });
        return;
      }
      const updated = {
        ...game,
        coachNote: result.coachNote || game.coachNote,
        opening: result.opening || game.opening,
      };
      getApp().globalData.currentGame = updated;
      this.setData({
        game: updated,
        suggestedGoal: result.suggestedGoal || "",
      });
      wx.showToast({ title: "复盘已生成", icon: "success" });
    } catch (err) {
      console.error("analyzeGame 调用异常：", err);
      const detail = (err && (err.errMsg || err.message)) || JSON.stringify(err || {});
      wx.showModal({
        title: "调用失败",
        content: `详细原因：${detail}`,
        showCancel: false,
      });
    } finally {
      this.setData({ analyzing: false });
    }
  },

  copyPgn() {
    const game = this.data.game || {};
    if (!game.pgn || !String(game.pgn).trim()) {
      wx.showToast({ title: "暂无可导出的 PGN", icon: "none" });
      return;
    }
    const text = formatStandardPgn(game);
    wx.setClipboardData({
      data: text,
      success: () => {
        wx.showToast({ title: "已复制标准 PGN", icon: "success" });
      },
    });
  },

  async adoptGoal() {
    const title = this.data.suggestedGoal;
    if (!title) return;
    await saveGoal(title, "");
    this.setData({ suggestedGoal: "" });
    wx.showToast({ title: "已加入 3 档案", icon: "success" });
  },
});
