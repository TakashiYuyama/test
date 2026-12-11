export const BLACK = 1;
export const WHITE = 2;
export const SIZE = 8;
export const opponent = color => color === BLACK ? WHITE : BLACK;

const directions = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

export function initialBoard() {
  const board = Array(SIZE * SIZE).fill(0);
  board[27] = board[36] = WHITE;
  board[28] = board[35] = BLACK;
  return board;
}

function flipsFor(board, position, color) {
  if (board[position] !== 0) return [];
  const row = Math.floor(position / SIZE);
  const column = position % SIZE;
  const flips = [];
  for (const [dy, dx] of directions) {
    const line = [];
    let y = row + dy;
    let x = column + dx;
    while (y >= 0 && y < SIZE && x >= 0 && x < SIZE) {
      const index = y * SIZE + x;
      if (board[index] !== opponent(color)) {
        if (board[index] === color) flips.push(...line);
        break;
      }
      line.push(index);
      y += dy;
      x += dx;
    }
  }
  return flips;
}

export function legalMoves(board, color) {
  return new Set(board.flatMap((_, index) => flipsFor(board, index, color).length ? [index] : []));
}

export function countStones(board) {
  const counts = [0, 0, 0];
  for (const color of board) counts[color]++;
  return counts;
}

export function playMove(game, position) {
  if (!Number.isInteger(position) || position < 0 || position >= SIZE * SIZE) return null;
  const color = game.turn;
  const flips = flipsFor(game.board, position, color);
  if (!flips.length) return null;

  const board = game.board.slice();
  board[position] = color;
  for (const index of flips) board[index] = color;
  const next = { ...game, board, last: position, turn: opponent(color), passed: 0 };
  if (legalMoves(board, next.turn).size) return next;
  if (legalMoves(board, color).size) return { ...next, turn: color, passed: next.turn };

  const counts = countStones(board);
  const winner = counts[BLACK] === counts[WHITE] ? 0 : counts[BLACK] > counts[WHITE] ? BLACK : WHITE;
  return { ...next, turn: 0, result: { reason: 'score', winner } };
}
