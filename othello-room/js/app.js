import { OviceClient } from './ovice-client.js';
import { Room } from './room.js';
import { BLACK, WHITE, SIZE, initialBoard, countStones, legalMoves } from './rules.js';

const $ = id => document.getElementById(id);
const client = new OviceClient({ pollMs: 3500 });
const room = new Room(client, render);
const opening = initialBoard();
const files = 'ABCDEFGH';
let setupOpen = false;
let selectedGame = null;
let rosterKey = '';
let endAction = '';

const cells = opening.map((_, index) => {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.className = 'cell';
  cell.classList.toggle('alt', (Math.floor(index / SIZE) + index % SIZE) % 2 === 1);
  cell.addEventListener('click', () => room.action('move', { position: index }));
  $('board').append(cell);
  return cell;
});
for (let index = 0; index < SIZE; index++) {
  const file = document.createElement('span');
  file.textContent = files[index];
  $('files').append(file);
  const rank = document.createElement('span');
  rank.textContent = String(index + 1);
  $('ranks').append(rank);
}

function colorName(color) {
  return color === BLACK ? '黒' : '白';
}

function setSetup(open) {
  setupOpen = open;
  $('setup').hidden = !open;
  $('play').hidden = open;
  $('toggle').textContent = open ? '盤面に戻る' : '対戦設定';
  $('toggle').setAttribute('aria-expanded', String(open));
  $('confirm-end').hidden = true;
  render();
}

function renderBoard(game, canMove) {
  const board = game?.board ?? opening;
  const legal = canMove ? legalMoves(board, game.turn) : new Set();
  const counts = countStones(board);
  $('black-count').textContent = counts[BLACK];
  $('white-count').textContent = counts[WHITE];
  cells.forEach((cell, index) => {
    const stone = board[index];
    const coordinate = files[index % SIZE] + (Math.floor(index / SIZE) + 1);
    const description = stone ? colorName(stone) : legal.has(index) ? '置けます' : '空き';
    cell.dataset.stone = stone;
    cell.disabled = !legal.has(index);
    cell.classList.toggle('hint', legal.has(index));
    cell.classList.toggle('last', game?.last === index);
    cell.setAttribute('aria-label', `${coordinate} ${description}`);
  });
}

function statusText(game, { self, ready, seat, missing }) {
  if (!self) return 'oviceに接続中…';
  if (!ready) return '盤面を同期中…';
  if (room.pending) return '操作を送信中…';
  if (!game) return '対戦設定から2人を選んで開始';
  if (game.result) {
    const { winner, reason } = game.result;
    if (reason === 'ended') return '対戦を終了しました';
    if (!winner) return '引き分け';
    return `${colorName(winner)}の勝ち${reason === 'resigned' ? '（投了）' : ''}`;
  }
  if (missing.length) return '対戦者の再接続を待っています';
  const turn = seat === game.turn ? 'あなたの番' : `${colorName(game.turn)}の番`;
  return game.passed ? `${colorName(game.passed)}はパス · ${turn}` : turn;
}

function refreshOptions(participants, self) {
  const key = JSON.stringify(participants.map(p => [p.id, p.name]));
  if (key === rosterKey) return;
  rosterKey = key;
  for (const [index, id] of ['black-select', 'white-select'].entries()) {
    const select = $(id);
    const current = select.value;
    const placeholder = new Option('参加者を選択', '');
    select.replaceChildren(placeholder, ...participants.map(p =>
      new Option(`${p.name || p.id}${p.isSelf ? '（自分）' : ''}`, p.id)));
    if (participants.some(p => p.id === current)) {
      select.value = current;
    } else if (index === 0) {
      select.value = self?.id ?? '';
    } else {
      select.value = participants.find(p => p.id !== $('black-select').value)?.id ?? '';
    }
  }
}

function render() {
  const { self, participants } = client.snapshot;
  const { game, ready, pending } = room;
  const active = !!game && !game.result;
  const seat = game ? game.players.findIndex(p => p.id === self?.id) + 1 : 0;
  const missing = game?.players.filter(p => !participants.some(user => user.id === p.id)) ?? [];
  const newGame = game && game.id !== selectedGame;
  selectedGame = game?.id ?? null;
  if (newGame && active && setupOpen) {
    setSetup(false);
    return;
  }

  for (const [index, side] of ['black', 'white'].entries()) {
    const player = game?.players[index];
    const connected = participants.find(user => user.id === player?.id);
    const name = connected?.name || player?.name || '未選択';
    $(side + '-name').textContent = name;
    $(side + '-name').title = name;
    $(side + '-card').classList.toggle('active', active && game.turn === index + 1);
  }

  const status = statusText(game, { self, ready, seat, missing });
  if ($('status').textContent !== status) $('status').textContent = status;
  $('people').textContent = self ? `接続 ${participants.length}人` : '接続を確認中';
  $('people').parentElement.classList.toggle('online', !!self);
  $('role').textContent = game ? (seat ? `あなたは${colorName(seat)}` : '観戦中') : (self?.name ?? '');
  renderBoard(game, ready && !pending && active && !missing.length && seat === game.turn);

  $('setup-title').textContent = active ? '対戦中' : '対戦する2人を選ぶ';
  $('lineup').hidden = active;
  $('setup-note').textContent = active
    ? (missing.length ? '対戦者が戻るまで着手を一時停止します。' : `${game.players[0].name}（黒） 対 ${game.players[1].name}（白）`)
    : (!ready ? '参加者と盤面を同期しています。'
      : participants.length < 2 ? 'もう1人がオブジェクトの範囲に入ると開始できます。'
        : '接続中の参加者から黒と白を選べます。');
  refreshOptions(participants, self);
  $('black-select').disabled = $('white-select').disabled = !ready || pending;
  const black = $('black-select').value;
  const white = $('white-select').value;
  $('start').disabled = !ready || pending || active || !black || !white || black === white;
  if (!active && black && black === white) $('setup-note').textContent = '黒と白には別々の参加者を選んでください。';

  const canEnd = active && (seat || missing.length === 2);
  $('management').hidden = !canEnd;
  const nextEndAction = missing.length ? 'end' : 'resign';
  if (!canEnd || nextEndAction !== endAction) $('confirm-end').hidden = true;
  endAction = nextEndAction;
  const endLabel = endAction === 'resign' ? '投了する' : '対戦を終了';
  $('end').textContent = endLabel;
  $('end').disabled = $('approve-end').disabled = !ready || pending;
  $('end').hidden = !$('confirm-end').hidden;
  $('confirm-text').textContent = endAction === 'resign' ? 'この対戦で投了しますか？' : '中断中の対戦を終了しますか？';
  $('approve-end').textContent = endLabel;
}

$('toggle').addEventListener('click', () => setSetup(!setupOpen));
$('black-select').addEventListener('change', render);
$('white-select').addEventListener('change', render);
$('lineup').addEventListener('submit', event => {
  event.preventDefault();
  if (!$('start').disabled) {
    room.action('start', { black: $('black-select').value, white: $('white-select').value });
  }
});
$('end').addEventListener('click', () => {
  $('confirm-end').hidden = false;
  render();
  $('cancel-end').focus();
});
$('cancel-end').addEventListener('click', () => {
  $('confirm-end').hidden = true;
  render();
  $('end').focus();
});
$('approve-end').addEventListener('click', () => {
  room.action(endAction);
  setSetup(false);
});

render();
client.start();
