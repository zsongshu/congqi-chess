const https = require("https");
const { URL } = require("url");
const cloud = require("wx-server-sdk");

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV,
});

const db = cloud.database();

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
          Authorization: `Bearer ${apiKey}`,
          "Content-Length": Buffer.byteLength(body),
        },
        timeout: 45000,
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
              reject(new Error(`AI 响应 JSON 解析失败: ${data.slice(0, 200)}`));
            }
          } else {
            reject(new Error(`AI 接口错误 (${res.statusCode}): ${data.slice(0, 240)}`));
          }
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error("AI 复盘生成超时，请稍后重试"));
    });
    req.write(body);
    req.end();
  });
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

exports.main = async (event) => {
  const { gameId, pgn, color, opponent, result, opening, engineSummary } = event || {};
  if (!pgn || !String(pgn).trim()) {
    return { ok: false, error: "缺少 PGN 棋谱" };
  }

  const baseUrl = (process.env.AI_BASE_URL || "").replace(/\/+$/, "");
  const apiKey = process.env.AI_API_KEY || "";
  const model = process.env.AI_TEXT_MODEL || process.env.AI_VISION_MODEL || "";

  if (!baseUrl || !apiKey || !model) {
    return {
      ok: false,
      needConfig: true,
      error: "尚未配置云函数环境变量：AI_BASE_URL、AI_API_KEY、AI_TEXT_MODEL",
    };
  }

  try {
    const prompt = [
      "你是一位资深国际象棋教练，请用清晰、鼓励但直指要害的中文复盘这盘棋。",
      `我方执子：${color === "black" ? "黑方" : "白方"}`,
      `对手：${opponent || "未知"}`,
      `结果：${result || "未知"}`,
      `开局：${opening || "未知"}`,
      `棋谱(PGN)：${pgn}`,
      engineSummary ? `引擎评估数据：${JSON.stringify(engineSummary)}` : "（暂未接入外部 Stockfish 定量数据，请注明“基于棋谱定性点评”，避免编造精确评分数字。）",
      "请严格只返回一个 JSON 对象：",
      "{",
      '  "openingName": "识别出的开局中文名",',
      '  "coachNote": "分段中文复盘建议（1. 总体评价 2. 关键转折与改进建议 3. 下一盘可直接执行的训练动作）",',
      '  "suggestedGoal": "一条可量化的下一阶段升级目标（20字以内）"',
      "}",
    ].join("\n");

    const endpoint = baseUrl.endsWith("/chat/completions")
      ? baseUrl
      : `${baseUrl}/chat/completions`;

    const resp = await postJson(endpoint, apiKey, {
      model,
      reasoning_effort: "low",
      messages: [{ role: "user", content: prompt }],
    });

    const content =
      (resp &&
        resp.choices &&
        resp.choices[0] &&
        resp.choices[0].message &&
        resp.choices[0].message.content) ||
      "";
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

    if (gameId && !String(gameId).startsWith("local_")) {
      try {
        await db.collection("games").doc(gameId).update({ data: updateData });
      } catch (dbErr) {
        console.warn("更新云端复盘建议失败：", dbErr);
      }
    }

    return {
      ok: true,
      ...updateData,
      suggestedGoal: parsed.suggestedGoal || "",
    };
  } catch (err) {
    return {
      ok: false,
      error: err.message || "复盘生成失败，请稍后重试",
    };
  }
};
