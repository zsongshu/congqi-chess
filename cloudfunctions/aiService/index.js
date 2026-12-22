const https = require("https");
const { URL } = require("url");
const cloud = require("wx-server-sdk");

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV,
});

function postJson(endpoint, apiKey, payload) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(endpoint);
    const body = JSON.stringify(payload);
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: parsed.pathname + parsed.search,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + apiKey,
          "Content-Length": Buffer.byteLength(body),
        },
        timeout: 55000,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(data));
            } catch (e) {
              reject(new Error("AI 响应 JSON 解析失败: " + data.slice(0, 200)));
            }
          } else {
            reject(new Error("AI 接口错误 (" + res.statusCode + "): " + data.slice(0, 240)));
          }
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error("AI 请求超时，请稍后重试"));
    });
    req.write(body);
    req.end();
  });
}

function getChoiceContent(resp) {
  if (
    resp &&
    resp.choices &&
    resp.choices[0] &&
    resp.choices[0].message &&
    resp.choices[0].message.content
  ) {
    return resp.choices[0].message.content;
  }
  return "";
}

function extractJsonObject(text) {
  const cleaned = String(text || "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch (e) {
    return null;
  }
}

function guessMime(fileID) {
  const lower = String(fileID || "").toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function getConfig(action) {
  const isOcr = action === "ocr";
  const rawUrl = String(
    (isOcr && process.env.AI_VISION_BASE_URL) || process.env.AI_BASE_URL || ""
  ).trim();
  const mdMatch = rawUrl.match(/https?:\/\/[^\s\]\)"'>]+/i);
  const baseUrl = (mdMatch ? mdMatch[0] : rawUrl).replace(/\/+$/, "");
  const apiKey = String(
    (isOcr && process.env.AI_VISION_API_KEY) || process.env.AI_API_KEY || ""
  ).trim();
  const defaultModel = String(process.env.AI_MODEL || "").trim();
  const model = isOcr
    ? String(process.env.AI_VISION_MODEL || defaultModel).trim()
    : String(process.env.AI_TEXT_MODEL || defaultModel).trim();

  if (!baseUrl || !apiKey || !model) {
    return {
      error: "尚未配置环境变量：AI_BASE_URL、AI_API_KEY、AI_MODEL",
    };
  }
  const endpoint = baseUrl.endsWith("/chat/completions")
    ? baseUrl
    : baseUrl + "/chat/completions";
  return { endpoint, apiKey, model };
}

function downloadUrlToBase64(url) {
  return new Promise((resolve, reject) => {
    const mod = url.indexOf("https://") === 0 ? https : require("http");
    mod
      .get(url, { timeout: 20000 }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          downloadUrlToBase64(res.headers.location).then(resolve, reject);
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error("图片下载失败 (" + res.statusCode + ")"));
          return;
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const ct = String(res.headers["content-type"] || "").split(";")[0].trim();
          resolve({
            base64: Buffer.concat(chunks).toString("base64"),
            mime: ct.indexOf("image/") === 0 ? ct : "",
          });
        });
      })
      .on("error", reject);
  });
}

async function handleOcr(event) {
  const fileID = event.fileID;
  const imageUrl = event.imageUrl;
  const directBase64 = event.imageBase64;
  if (!fileID && !imageUrl && !directBase64) {
    return { ok: false, error: "缺少图片数据，请先选择棋谱照片" };
  }
  const cfg = getConfig("ocr");
  if (cfg.error) return { ok: false, needConfig: true, error: cfg.error };

  let base64 = "";
  let mime = event.mime || guessMime(fileID || imageUrl);
  if (directBase64) {
    base64 = String(directBase64).replace(/^data:image\/[^;]+;base64,/, "");
  } else if (imageUrl) {
    const fetched = await downloadUrlToBase64(imageUrl);
    base64 = fetched.base64;
    if (fetched.mime) mime = fetched.mime;
  } else {
    const dl = await cloud.downloadFile({ fileID });
    base64 = dl.fileContent.toString("base64");
  }

  const prompt = [
    "逐行抄写图片左侧有字的国际象棋双列手写记录表，严禁脑补或套用常见开局（如不要随便补成龙式 g6/Bg7）。",
    "按实际墨迹把简写（如 cd、ed）转为标准 SAN（如 cxd4、exd4），易混笔迹直接标进 uncertainMoves（最多5步）。",
    '只返回一行紧凑 JSON：{"pgn":"1. e4 c5 ...","headers":{"opponent":"","opening":"","result":""},"uncertainMoves":[{"moveNo":5,"side":"黑方","raw":"","candidates":[]}]}',
  ].join("\n");

  const disableThinking =
    String(process.env.AI_VISION_DISABLE_THINKING || "").toLowerCase() === "true" ||
    /^minimax-m3$/i.test(cfg.model);
  const visionEffort = String(process.env.AI_VISION_EFFORT || "low").trim();
  const reqBody = {
    model: cfg.model,
    max_tokens: disableThinking ? 4096 : 16384,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: prompt },
          {
            type: "image_url",
            image_url: { url: "data:" + mime + ";base64," + base64 },
          },
        ],
      },
    ],
  };
  if (disableThinking) {
    reqBody.thinking = { type: "disabled" };
  } else {
    reqBody.reasoning_effort = visionEffort;
  }

  const resp = await postJson(cfg.endpoint, cfg.apiKey, reqBody);

  if (resp && resp.base_resp && resp.base_resp.status_code && resp.base_resp.status_code !== 0) {
    return {
      ok: false,
      error: "模型接口异常(" + resp.base_resp.status_code + "): " + (resp.base_resp.status_msg || "未知错误"),
    };
  }

  const content = getChoiceContent(resp);
  if (!String(content || "").trim()) {
    const choice = resp && resp.choices && resp.choices[0];
    const finishReason = (choice && choice.finish_reason) || "unknown";
    const hasReasoning = !!(choice && choice.message && choice.message.reasoning_content);
    const errMsg = (resp && resp.error && resp.error.message) || "";
    return {
      ok: false,
      error:
        "模型未返回棋谱内容（模型：" +
        cfg.model +
        "，finish_reason：" +
        finishReason +
        "，有思考内容：" +
        (hasReasoning ? "是" : "否") +
        (errMsg ? "，错误：" + errMsg : "") +
        "）",
    };
  }

  const parsed = extractJsonObject(content);
  if (!parsed || !parsed.pgn) {
    return {
      ok: true,
      pgn: String(content).trim(),
      headers: {},
      uncertainMoves: [],
    };
  }
  return {
    ok: true,
    pgn: String(parsed.pgn).trim(),
    headers: parsed.headers || {},
    uncertainMoves: Array.isArray(parsed.uncertainMoves) ? parsed.uncertainMoves : [],
  };
}

async function handleAnalyze(event) {
  const { gameId, pgn, color, opponent, result, opening, engineSummary } = event;
  if (!pgn || !String(pgn).trim()) {
    return { ok: false, error: "缺少 PGN 棋谱" };
  }
  const cfg = getConfig("analyze");
  if (cfg.error) return { ok: false, needConfig: true, error: cfg.error };

  const prompt = [
    "你是一位资深国际象棋教练，请用清晰、鼓励但直指要害的中文复盘这盘棋。",
    "我方执子：" + (color === "black" ? "黑方" : "白方"),
    "对手：" + (opponent || "未知"),
    "结果：" + (result || "未知"),
    "开局：" + (opening || "未知"),
    "棋谱(PGN)：" + pgn,
    engineSummary
      ? "引擎评估数据：" + JSON.stringify(engineSummary)
      : "（暂未接入外部 Stockfish 定量数据，请注明“基于棋谱定性点评”，避免编造精确评分数字。）",
    "请严格只返回一个 JSON 对象：",
    "{",
    '  "openingName": "识别出的开局中文名",',
    '  "coachNote": "分段中文复盘建议（1. 总体评价 2. 关键转折与改进建议 3. 下一盘可直接执行的训练动作）",',
    '  "suggestedGoal": "一条可量化的下一阶段升级目标（20字以内）"',
    "}",
  ].join("\n");

  const resp = await postJson(cfg.endpoint, cfg.apiKey, {
    model: cfg.model,
    reasoning_effort: "low",
    messages: [{ role: "user", content: prompt }],
  });

  const content = getChoiceContent(resp);
  const parsed = extractJsonObject(content) || {
    openingName: opening || "",
    coachNote: String(content).trim(),
    suggestedGoal: "",
  };

  const updateData = {
    coachNote: String(parsed.coachNote || "").trim(),
  };
  if (parsed.openingName) updateData.opening = parsed.openingName;
  if (engineSummary && typeof engineSummary.accuracy === "number") {
    updateData.accuracy = engineSummary.accuracy;
  }
  if (engineSummary && typeof engineSummary.acpl === "number") {
    updateData.acpl = engineSummary.acpl;
  }
  if (engineSummary && typeof engineSummary.blunders === "number") {
    updateData.blunders = engineSummary.blunders;
  }

  if (gameId && String(gameId).indexOf("local_") !== 0) {
    try {
      const db = cloud.database();
      await db.collection("games").doc(gameId).update({ data: updateData });
    } catch (dbErr) {
      console.warn("更新云端复盘建议失败：", dbErr);
    }
  }

  return Object.assign(
    { ok: true, suggestedGoal: parsed.suggestedGoal || "" },
    updateData
  );
}

exports.main = async (event) => {
  const payload = event || {};
  const action = payload.action;
  try {
    if (action === "ocr") {
      return await handleOcr(payload);
    }
    if (action === "analyze") {
      return await handleAnalyze(payload);
    }
    return { ok: false, error: "未知 action：" + String(action || "") };
  } catch (err) {
    return { ok: false, error: (err && err.message) || "云函数执行失败" };
  }
};
