const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];

const PIECE_UNICODE = {
  K: "♔",
  Q: "♕",
  R: "♖",
  B: "♗",
  N: "♘",
  P: "♙",
  k: "♚",
  q: "♛",
  r: "♜",
  b: "♝",
  n: "♞",
  p: "♟",
};

const SAMPLE_PGN = `1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7`;

function createInitialBoard() {
  const empty = () => Array(8).fill("");
  const board = [
    ["r", "n", "b", "q", "k", "b", "n", "r"],
    ["p", "p", "p", "p", "p", "p", "p", "p"],
    empty(),
    empty(),
    empty(),
    empty(),
    ["P", "P", "P", "P", "P", "P", "P", "P"],
    ["R", "N", "B", "Q", "K", "B", "N", "R"],
  ];
  return board;
}

function cloneBoard(board) {
  return board.map((row) => row.slice());
}

function isWhitePiece(p) {
  return p && p === p.toUpperCase();
}

function sqToRC(sq) {
  const col = FILES.indexOf(sq[0]);
  const row = 8 - parseInt(sq[1], 10);
  return { r: row, c: col };
}

function isClearPath(board, r1, c1, r2, c2) {
  const dr = Math.sign(r2 - r1);
  const dc = Math.sign(c2 - c1);
  let r = r1 + dr;
  let c = c1 + dc;
  while (r !== r2 || c !== c2) {
    if (board[r][c]) return false;
    r += dr;
    c += dc;
  }
  return true;
}

function canPieceReach(board, r1, c1, r2, c2, piece, isCapture, epTarget) {
  const white = isWhitePiece(piece);
  const type = piece.toUpperCase();
  const dr = r2 - r1;
  const dc = c2 - c1;
  const adr = Math.abs(dr);
  const adc = Math.abs(dc);

  if (type === "P") {
    const dir = white ? -1 : 1;
    const startRow = white ? 6 : 1;
    if (isCapture) {
      if (dr !== dir || adc !== 1) return false;
      if (board[r2][c2]) return isWhitePiece(board[r2][c2]) !== white;
      if (epTarget && epTarget.r === r2 && epTarget.c === c2) return true;
      return false;
    }
    if (dc !== 0) return false;
    if (dr === dir && !board[r2][c2]) return true;
    if (r1 === startRow && dr === 2 * dir && !board[r1 + dir][c1] && !board[r2][c2]) {
      return true;
    }
    return false;
  }
  if (type === "N") {
    return (adr === 2 && adc === 1) || (adr === 1 && adc === 2);
  }
  if (type === "B") {
    return adr === adc && adr > 0 && isClearPath(board, r1, c1, r2, c2);
  }
  if (type === "R") {
    return (dr === 0 || dc === 0) && (adr + adc > 0) && isClearPath(board, r1, c1, r2, c2);
  }
  if (type === "Q") {
    return (
      (adr === adc || dr === 0 || dc === 0) &&
      adr + adc > 0 &&
      isClearPath(board, r1, c1, r2, c2)
    );
  }
  if (type === "K") {
    return adr <= 1 && adc <= 1 && adr + adc > 0;
  }
  return false;
}

function cleanPgnMoves(rawPgn) {
  let text = (rawPgn || "")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\{[^}]*\}/g, " ")
    .replace(/;[^\n]*/g, " ")
    .replace(/\([^)]*\)/g, " ");
  text = text.replace(/\d+\.(\.\.)?/g, " ");
  const tokens = text
    .trim()
    .split(/\s+/)
    .filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t));
  return tokens;
}

function parseHeaders(rawPgn) {
  const headers = {};
  const re = /\[(\w+)\s+"([^"]*)"\]/g;
  let m;
  while ((m = re.exec(rawPgn || "")) !== null) {
    headers[m[1]] = m[2];
  }
  return headers;
}

function applySanMove(board, sanRaw, turn, epTarget) {
  const san = sanRaw.replace(/[+#!?]+$/g, "").replace(/0-0-0/g, "O-O-O").replace(/0-0/g, "O-O");
  const next = cloneBoard(board);
  let nextEp = null;
  let fromRC = null;
  let toRC = null;

  if (san === "O-O" || san === "O-O-O") {
    const row = turn === "w" ? 7 : 0;
    const kingChar = turn === "w" ? "K" : "k";
    const rookChar = turn === "w" ? "R" : "r";
    if (next[row][4] !== kingChar) return { error: `王不在初始格，无法易位 (${sanRaw})` };
    if (san === "O-O") {
      if (next[row][7] !== rookChar) return { error: `王翼车不在初始格 (${sanRaw})` };
      next[row][4] = "";
      next[row][7] = "";
      next[row][6] = kingChar;
      next[row][5] = rookChar;
      fromRC = { r: row, c: 4 };
      toRC = { r: row, c: 6 };
    } else {
      if (next[row][0] !== rookChar) return { error: `后翼车不在初始格 (${sanRaw})` };
      next[row][4] = "";
      next[row][0] = "";
      next[row][2] = kingChar;
      next[row][3] = rookChar;
      fromRC = { r: row, c: 4 };
      toRC = { r: row, c: 2 };
    }
    return { board: next, from: fromRC, to: toRC, epTarget: null };
  }

  const m = san.match(/^([KQRBN])?([a-h])?([1-8])?(x)?([a-h][1-8])(=([QRBN]))?$/);
  if (!m) {
    return { error: `无法识别着法「${sanRaw}」` };
  }

  const pieceType = m[1] || "P";
  const disFile = m[2] || "";
  const disRank = m[3] || "";
  const isCapture = Boolean(m[4]);
  const dest = sqToRC(m[5]);
  const promo = m[7] || "";
  const targetChar = turn === "w" ? pieceType : pieceType.toLowerCase();

  const candidates = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c] !== targetChar) continue;
      if (disFile && FILES[c] !== disFile) continue;
      if (disRank && String(8 - r) !== disRank) continue;
      if (canPieceReach(board, r, c, dest.r, dest.c, targetChar, isCapture, epTarget)) {
        candidates.push({ r, c });
      }
    }
  }

  if (candidates.length === 0) {
    return { error: `不合法着法「${sanRaw}」，找不到可抵达的棋子` };
  }

  const chosen = candidates[0];
  fromRC = chosen;
  toRC = dest;

  if (pieceType === "P" && isCapture && !board[dest.r][dest.c] && epTarget && epTarget.r === dest.r && epTarget.c === dest.c) {
    next[chosen.r][dest.c] = "";
  }

  if (pieceType === "P" && Math.abs(dest.r - chosen.r) === 2) {
    nextEp = { r: (dest.r + chosen.r) / 2, c: chosen.c };
  }

  next[chosen.r][chosen.c] = "";
  if (promo) {
    next[dest.r][dest.c] = turn === "w" ? promo : promo.toLowerCase();
  } else {
    next[dest.r][dest.c] = targetChar;
  }

  return { board: next, from: fromRC, to: toRC, epTarget: nextEp };
}

function parsePgn(rawPgn) {
  const headers = parseHeaders(rawPgn);
  const tokens = cleanPgnMoves(rawPgn);
  let board = createInitialBoard();
  let turn = "w";
  let epTarget = null;

  const snapshots = [
    {
      index: 0,
      san: "开局",
      moveLabel: "初始局面",
      turn: "w",
      board: cloneBoard(board),
      from: null,
      to: null,
    },
  ];
  const moves = [];

  for (let i = 0; i < tokens.length; i++) {
    const san = tokens[i];
    const res = applySanMove(board, san, turn, epTarget);
    if (res.error) {
      return {
        ok: false,
        error: res.error,
        errorIndex: i,
        errorSan: san,
        errorMoveNo: Math.floor(i / 2) + 1,
        errorSide: turn === "w" ? "白方" : "黑方",
        headers,
        moves,
        snapshots,
      };
    }
    board = res.board;
    epTarget = res.epTarget;
    const moveNo = Math.floor(i / 2) + 1;
    const label = turn === "w" ? `${moveNo}. ${san}` : `${moveNo}... ${san}`;
    moves.push({ index: i + 1, moveNo, side: turn, san, label });
    snapshots.push({
      index: i + 1,
      san,
      moveLabel: label,
      turn: turn === "w" ? "b" : "w",
      board: cloneBoard(board),
      from: res.from,
      to: res.to,
    });
    turn = turn === "w" ? "b" : "w";
  }

  return {
    ok: true,
    headers,
    moves,
    snapshots,
    moveCount: moves.length,
    fullMoves: Math.ceil(moves.length / 2),
  };
}

function buildRenderGrid(snapshot, flipped) {
  const rows = [];
  const rowOrder = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const colOrder = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  for (const r of rowOrder) {
    const cells = [];
    for (const c of colOrder) {
      const p = snapshot.board[r][c];
      const isHighlight =
        (snapshot.from && snapshot.from.r === r && snapshot.from.c === c) ||
        (snapshot.to && snapshot.to.r === r && snapshot.to.c === c);
      cells.push({
        key: `${r}-${c}`,
        piece: p ? PIECE_UNICODE[p] || "" : "",
        isWhitePiece: isWhitePiece(p),
        isDark: (r + c) % 2 === 1,
        isHighlight,
      });
    }
    rows.push({ key: `r-${r}`, rank: String(8 - r), cells });
  }
  return rows;
}

function formatStandardPgn(game) {
  const g = game || {};
  const eventName = (g.folder || "日常对局").trim();
  const result = g.result || "*";
  const whiteName = g.color === "black" ? g.opponent || "对手" : "我方";
  const blackName = g.color === "black" ? "我方" : g.opponent || "对手";
  const lines = [
    `[Event "${eventName}"]`,
    `[White "${whiteName}"]`,
    `[Black "${blackName}"]`,
    `[Result "${result}"]`,
  ];
  if (g.opening) {
    lines.push(`[Opening "${g.opening}"]`);
  }
  const body = String(g.pgn || "")
    .replace(/\[[^\]]*\]/g, "")
    .trim();
  const suffix = /\s(1-0|0-1|1\/2-1\/2|\*)$/.test(body) ? "" : ` ${result}`;
  return `${lines.join("\n")}\n\n${body}${suffix}`.trim();
}

module.exports = {
  SAMPLE_PGN,
  cleanPgnMoves,
  parsePgn,
  buildRenderGrid,
  formatStandardPgn,
};
