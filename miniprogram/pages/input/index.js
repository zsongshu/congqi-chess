const { SAMPLE_PGN, cleanPgnMoves, parsePgn } = require("../../utils/pgn");
const { DEFAULT_FOLDER, saveGame, listFolders } = require("../../utils/storage");

function buildMoveRows(rawPgn) {
  const tokens = cleanPgnMoves(rawPgn);
  const rows = [];
  for (let i = 0; i < tokens.length; i += 2) {
    rows.push({
      moveNo: Math.floor(i / 2) + 1,
      white: tokens[i] || "",
      black: tokens[i + 1] || "",
    });
  }
  return rows.length > 0 ? rows : [{ moveNo: 1, white: "", black: "" }];
}

function rowsToPgn(rows) {
  const parts = [];
  for (let i = 0; i < rows.length; i++) {
    const w = String((rows[i] && rows[i].white) || "").trim();
    const b = String((rows[i] && rows[i].black) || "").trim();
    if (!w && !b) continue;
    const no = i + 1;
    if (w && b) {
      parts.push(`${no}. ${w} ${b}`);
    } else if (w) {
      parts.push(`${no}. ${w}`);
    } else {
      parts.push(`${no}... ${b}`);
    }
  }
  return parts.join(" ");
}

Page({
  data: {
    photoTempPath: "",
    photoFileId: "",
    uploading: false,
    recognizing: false,
    uncertainMoves: [],
    pgn: "",
    pgnMode: "grid",
    moveRows: [{ moveNo: 1, white: "", black: "" }],
    folder: "",
    folderOptions: [],
    opponent: "",
    opponentElo: "",
    color: "white",
    result: "1-0",
    opening: "",
    parsedOk: false,
    checkError: "",
    errorMoveNo: 0,
    errorSide: "",
    moveCount: 0,
    fullMoves: 0,
    saving: false,
  },

  async onShow() {
    const folders = await listFolders();
    const presets = Array.from(new Set([DEFAULT_FOLDER, ...folders]));
    this.setData({ folderOptions: presets });
  },

  onSelectFolder(e) {
    this.setData({ folder: e.currentTarget.dataset.val });
  },

  compressForCloud(srcPath) {
    return new Promise((resolve) => {
      if (!wx.compressImage) {
        resolve(srcPath);
        return;
      }
      wx.compressImage({
        src: srcPath,
        quality: 75,
        compressedWidth: 1600,
        success: (res) => resolve(res.tempFilePath || srcPath),
        fail: () => resolve(srcPath),
      });
    });
  },

  uploadToCloud(tempPath) {
    const extMatch = String(tempPath || "").match(/\.(png|jpg|jpeg|webp)$/i);
    const ext = extMatch ? extMatch[0].toLowerCase() : ".jpg";
    const rand = Math.random().toString(36).slice(2, 8);
    const cloudPath = `default/scoresheets/${Date.now()}-${rand}${ext}`;
    return new Promise((resolve, reject) => {
      wx.cloud.uploadFile({
        cloudPath,
        filePath: tempPath,
        success: (res) => resolve(res.fileID),
        fail: reject,
      });
    });
  },

  cropPhoto() {
    if (!this.data.photoTempPath) return;
    if (!wx.cropImage) {
      wx.showToast({ title: "当前微信版本不支持裁剪", icon: "none" });
      return;
    }
    wx.cropImage({
      src: this.data.photoTempPath,
      success: (res) => {
        if (res && res.tempFilePath) {
          this.setData({
            photoTempPath: res.tempFilePath,
            photoFileId: "",
            uncertainMoves: [],
          });
          wx.showToast({ title: "裁剪完成，请识别", icon: "success" });
        }
      },
      fail: (err) => {
        if (err && err.errMsg && err.errMsg.indexOf("cancel") !== -1) return;
        wx.showToast({ title: "裁剪未生效，可直接识别", icon: "none" });
      },
    });
  },

  async recognizePhoto() {
    if (!this.data.photoTempPath && !this.data.photoFileId) {
      wx.showToast({ title: "请先选择棋谱照片", icon: "none" });
      return;
    }
    this.setData({ recognizing: true });
    try {
      let fileID = this.data.photoFileId;
      if (!fileID) {
        const compressedPath = await this.compressForCloud(this.data.photoTempPath);
        try {
          fileID = await this.uploadToCloud(compressedPath);
          this.setData({ photoFileId: fileID });
        } catch (upErr) {
          const msg = (upErr && (upErr.errMsg || upErr.message)) || String(upErr || "");
          const isRls = msg.indexOf("RLS") !== -1 || msg.indexOf("PERMISSION_DENIED") !== -1;
          wx.showModal({
            title: isRls ? "需开启云存储写入权限" : "云存储上传失败",
            content: isRls
              ? "请在云开发控制台「存储 → default 桶」里添加允许 INSERT/SELECT 的 RLS 策略后再试。\n\n详细：" + msg
              : "详细原因：" + msg,
            showCancel: false,
          });
          return;
        }
      }

      let imageUrl = "";
      let tempUrlErr = "";
      try {
        const urlRes = await wx.cloud.getTempFileURL({ fileList: [fileID] });
        const item = urlRes && urlRes.fileList && urlRes.fileList[0];
        if (item && item.tempFileURL) {
          imageUrl = item.tempFileURL;
        } else {
          tempUrlErr = JSON.stringify(item || urlRes || {});
        }
      } catch (uErr) {
        tempUrlErr = (uErr && (uErr.errMsg || uErr.message)) || String(uErr || "");
      }

      if (!imageUrl) {
        console.warn("getTempFileURL 未返回链接：", { fileID, tempUrlErr });
        wx.showModal({
          title: "获取图片链接失败",
          content: `fileID：${fileID}\n详情：${tempUrlErr}`,
          showCancel: false,
        });
        return;
      }

      const res = await wx.cloud.callFunction({
        name: "aiService",
        data: { action: "ocr", fileID, imageUrl },
      });
      const result = res.result || {};
      if (!result.ok) {
        wx.showModal({
          title: result.needConfig ? "待配置 AI 密钥" : "识别失败",
          content: result.error || "请检查云函数环境变量或稍后重试",
          showCancel: false,
        });
        return;
      }
      if (!result.pgn || !String(result.pgn).trim()) {
        wx.showModal({
          title: "识别结果为空",
          content: "模型未返回可识别的着法，请重新上传 aiService 云函数后再试，或换用更清晰的正面照片。",
          showCancel: false,
        });
        return;
      }
      const updates = {
        pgn: result.pgn || "",
        pgnMode: "grid",
        moveRows: buildMoveRows(result.pgn || ""),
        uncertainMoves: (result.uncertainMoves || []).map((m) => ({
          ...m,
          candidates: Array.isArray(m.candidates) ? m.candidates.join(" / ") : "",
        })),
      };
      if (result.headers && result.headers.opponent && !this.data.opponent) {
        updates.opponent = result.headers.opponent;
      }
      if (result.headers && result.headers.opening && !this.data.opening) {
        updates.opening = result.headers.opening;
      }
      if (result.headers && result.headers.result) {
        updates.result = result.headers.result;
      }
      this.setData(updates);
      this.validatePgn(updates.pgn);
      wx.showToast({ title: "识别完成，请核对", icon: "success" });
    } catch (err) {
      console.error("aiService ocr 调用异常：", err);
      const detail = (err && (err.errMsg || err.message)) || JSON.stringify(err || {});
      wx.showModal({
        title: "调用失败",
        content: `详细原因：${detail}`,
        showCancel: false,
      });
    } finally {
      this.setData({ recognizing: false });
    }
  },

  choosePhoto() {
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["camera", "album"],
      sizeType: ["original", "compressed"],
      success: (res) => {
        const tempPath = res.tempFiles[0].tempFilePath;
        this.setData({
          photoTempPath: tempPath,
          photoFileId: "",
          uncertainMoves: [],
          uploading: false,
        });
        wx.showToast({ title: "建议先裁剪有字列", icon: "none" });
      },
    });
  },

  fillSample() {
    this.setData({
      pgn: SAMPLE_PGN,
      pgnMode: "grid",
      moveRows: buildMoveRows(SAMPLE_PGN),
      folder: "2026长沙大师赛",
      opponent: "棋友示例",
      opponentElo: "1600",
      opening: "西班牙开局",
      color: "white",
      result: "1-0",
    });
    this.validatePgn(SAMPLE_PGN);
  },

  onSwitchPgnMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (mode === this.data.pgnMode) return;
    if (mode === "grid") {
      this.setData({
        pgnMode: "grid",
        moveRows: buildMoveRows(this.data.pgn),
      });
    } else {
      const nextPgn = this.data.pgn || rowsToPgn(this.data.moveRows);
      this.setData({
        pgnMode: "text",
        pgn: nextPgn,
      });
    }
  },

  onMoveCellInput(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const side = e.currentTarget.dataset.side;
    const val = e.detail.value;
    const rows = this.data.moveRows.slice();
    if (!rows[idx]) return;
    rows[idx] = { ...rows[idx], [side]: val };
    const nextPgn = rowsToPgn(rows);
    this.setData({ moveRows: rows, pgn: nextPgn });
    this.validatePgn(nextPgn);
  },

  addMoveRow() {
    const rows = this.data.moveRows.slice();
    rows.push({ moveNo: rows.length + 1, white: "", black: "" });
    this.setData({ moveRows: rows });
  },

  onPgnInput(e) {
    const val = e.detail.value;
    this.setData({ pgn: val, moveRows: buildMoveRows(val) });
    this.validatePgn(val);
  },

  validatePgn(raw) {
    if (!raw || !raw.trim()) {
      this.setData({ parsedOk: false, checkError: "", moveCount: 0, fullMoves: 0 });
      return null;
    }
    const parsed = parsePgn(raw);
    if (!parsed.ok) {
      this.setData({
        parsedOk: false,
        checkError: parsed.error,
        errorMoveNo: parsed.errorMoveNo,
        errorSide: parsed.errorSide,
      });
      return parsed;
    }
    this.setData({
      parsedOk: parsed.moveCount > 0,
      checkError: "",
      moveCount: parsed.moveCount,
      fullMoves: parsed.fullMoves,
    });
    return parsed;
  },

  onFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ [field]: e.detail.value });
  },

  onSelectColor(e) {
    this.setData({ color: e.currentTarget.dataset.val });
  },

  onSelectResult(e) {
    this.setData({ result: e.currentTarget.dataset.val });
  },

  async submitGame() {
    if (!this.data.pgn.trim()) {
      wx.showToast({ title: "请先粘贴或填入 PGN", icon: "none" });
      return;
    }
    const parsed = this.validatePgn(this.data.pgn);
    if (!parsed || !parsed.ok) {
      wx.showToast({ title: "棋谱有异常步，请先修正", icon: "none" });
      return;
    }

    this.setData({ saving: true });
    try {
      const saved = await saveGame({
        folder: this.data.folder.trim() || DEFAULT_FOLDER,
        opponent: this.data.opponent.trim() || parsed.headers.Black || "未命名对手",
        opponentElo: this.data.opponentElo.trim(),
        color: this.data.color,
        result: this.data.result,
        opening: this.data.opening.trim() || parsed.headers.Opening || "待识别开局",
        pgn: this.data.pgn.trim(),
        photoFileId: this.data.photoFileId,
        moveCount: parsed.moveCount,
        coachNote: "已导入完整棋谱。在复盘页点击右上角「生成复盘」，即可生成淙棋点评。",
      });

      const app = getApp();
      app.globalData.currentGame = saved;

      wx.showToast({ title: saved.synced ? "已保存到云端" : "已暂存本地", icon: "success" });
      setTimeout(() => {
        wx.switchTab({ url: "/pages/review/index" });
      }, 300);
    } finally {
      this.setData({ saving: false });
    }
  },
});
