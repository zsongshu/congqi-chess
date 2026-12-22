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
      req.destroy(new Error("AI 识别超时，请重试或换更清晰的照片"));
    });
    req.write(body);
    req.end();
  });
}

function guessMime(fileID) {
  const lower = String(fileID || "").toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function extractJsonObject(text) {
  const cleaned = String(text || "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch (e) {
    return null;
  }
}

exports.main = async (event) => {
  const { fileID } = event || {};
  if (!fileID) {
    return { ok: false, error: "缺少图片 fileID，请先上传棋谱照片" };
  }

  const baseUrl = (process.env.AI_BASE_URL || "").replace(/\/+$/, "");
  const apiKey = process.env.AI_API_KEY || "";
  const model = process.env.AI_VISION_MODEL || "";

  if (!baseUrl || !apiKey || !model) {
    return {
      ok: false,
      needConfig: true,
      error: "尚未配置云函数环境变量：AI_BASE_URL、AI_API_KEY、AI_VISION_MODEL",
    };
  }

  try {
    const dl = await cloud.downloadFile({ fileID });
    const base64 = dl.fileContent.toString("base64");
    const mime = guessMime(fileID);

    const prompt = [
      "你是一位国际象棋手写比赛记录纸识别专家。",
      "请仔细读取图片中的双列国际象棋记录表（白方、黑方回合），转换为标准英文 SAN 棋谱。",
      "常见手写易混提示：N(马) 易与 R(车)/H 混淆，B(象) 易与 8/D 混淆，d/b、c/e、l/1、O-O 与 0-0 需结合棋理上下文判断。",
      "请严格只返回一个 JSON 对象，不要包含任何其他文字，格式如下：",
      "{",
      '  "pgn": "1. e4 e5 2. Nf3 Nc6 ...",',
      '  "headers": { "opponent": "", "opening": "", "result": "1-0" },',
      '  "uncertainMoves": [{ "moveNo": 4, "side": "白方", "raw": "Ba4?", "candidates": ["Ba4", "Bxc6"] }]',
      "}",
      "如果某一步完全看不清，也尽量给出最合理的候选着法并放入 uncertainMoves。",
    ].join("\n");

    const endpoint = baseUrl.endsWith("/chat/completions")
      ? baseUrl
      : `${baseUrl}/chat/completions`;

    const resp = await postJson(endpoint, apiKey, {
      model,
      reasoning_effort: "low",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            {
              type: "image_url",
              image_url: { url: `data:${mime};base64,${base64}` },
            },
          ],
        },
      ],
    });

    const content =
      (resp &&
        resp.choices &&
        resp.choices[0] &&
        resp.choices[0].message &&
        resp.choices[0].message.content) ||
      "";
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
  } catch (err) {
    return {
      ok: false,
      error: err.message || "识别失败，请稍后重试",
    };
  }
};
