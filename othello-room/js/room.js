import { BLACK, WHITE, SIZE, initialBoard, opponent, playMove } from './rules.js';

const PREFIX = 'othello-room:';
const HEARTBEAT_MS = 7500;
const RETRY_MS = 3000;

function validGame(game) {
  return game === null || (
    game && typeof game.id === 'string' &&
    game.players?.length === 2 &&
    Array.isArray(game.players) &&
    game.players.every(player => typeof player?.id === 'string' && typeof player?.name === 'string') &&
    Array.isArray(game.board) && game.board.length === SIZE * SIZE &&
    game.board.every(stone => [0, BLACK, WHITE].includes(stone)) &&
    [0, BLACK, WHITE].includes(game.turn) &&
    (game.result === null || (
      ['score', 'resigned', 'ended'].includes(game.result?.reason) &&
      [0, BLACK, WHITE].includes(game.result?.winner)
    ))
  );
}

export class Room {
  constructor(client, onChange) {
    this.client = client;
    this.onChange = onChange;
    this.state = { revision: 0, game: null };
    this.ready = false;
    this.pending = false;
    this.authority = null;
    this.scope = '';
    for (const type of ['action', 'state', 'request', 'recover', 'cache']) {
      client.onMessage(PREFIX + type, message => this.receive(type, message));
    }
    client.subscribe(() => this.updateRoster());
    setInterval(() => {
      if (this.ready && this.isAuthority) this.send('state', { state: this.state });
    }, HEARTBEAT_MS);
    setInterval(() => this.requestIfNeeded(), RETRY_MS);
  }

  get isAuthority() {
    return !!this.authority && this.authority === this.client.snapshot.self?.id;
  }

  get game() {
    return this.state.game;
  }

  updateRoster() {
    const { self, participants } = this.client.snapshot;
    const scope = self ? JSON.stringify([self.workspaceId, self.objectId]) : '';
    if (scope !== this.scope) {
      this.scope = scope;
      this.state = { revision: 0, game: null };
      this.authority = null;
      this.ready = false;
      clearTimeout(this.recoveryTimer);
      this.recoveryTimer = null;
      this.cancelPending();
    }
    const ranked = participants.slice().sort((a, b) =>
      Number(!!b.isHost) - Number(!!a.isHost) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const authority = self ? ranked[0]?.id ?? null : null;
    if (authority !== this.authority) {
      this.authority = authority;
      this.ready = false;
      clearTimeout(this.recoveryTimer);
      this.recoveryTimer = null;
      if (this.isAuthority) {
        // Recover the newest copy before accepting commands after a leadership change.
        if (participants.length > 1) {
          this.send('recover');
          this.recoveryTimer = setTimeout(() => this.finishRecovery(), 650);
        } else {
          this.finishRecovery();
        }
      } else {
        this.requestIfNeeded();
      }
    }
    this.onChange();
  }

  finishRecovery() {
    this.recoveryTimer = null;
    this.ready = true;
    this.send('state', { state: this.state });
    this.onChange();
  }

  requestIfNeeded() {
    if (this.authority && !this.ready && !this.isAuthority) this.send('request');
  }

  send(type, fields = {}, to) {
    const self = this.client.snapshot.self;
    if (!self) return;
    const message = { ...fields, scope: this.scope, from: self.id };
    if (to) this.client.emit(to, PREFIX + type, message);
    else this.client.broadcast(PREFIX + type, message);
  }

  receive(type, message) {
    const self = this.client.snapshot.self;
    if (!self || message?.scope !== this.scope ||
        typeof message.from !== 'string' || !message.from || message.from.length > 256 ||
        message.from === self.id) return;

    if (type === 'request' && this.isAuthority && this.ready) {
      this.send('state', { state: this.state }, message.from);
    }
    if (type === 'recover' && this.state.revision > 0) {
      this.send('cache', { state: this.state }, message.from);
    }
    if (type === 'cache' && this.isAuthority && this.recoveryTimer !== null) {
      this.acceptState(message.state);
    }
    if (type === 'state' && message.from === this.authority) {
      this.acceptState(message.state);
    }
    if (type === 'action' && this.isAuthority && this.ready) {
      this.applyAction(message);
    }
  }

  acceptState(state) {
    if (!state || !Number.isSafeInteger(state.revision) ||
        state.revision < this.state.revision || !validGame(state.game)) return;

    if (state.revision > this.state.revision) this.cancelPending();
    if (state.revision > this.state.revision || !this.ready) this.state = state;
    if (!this.isAuthority) this.ready = true;
    this.onChange();
  }

  action(type, fields = {}) {
    const self = this.client.snapshot.self;
    if (!self || !this.ready || this.pending) return;
    const command = { ...fields, type, revision: this.state.revision, from: self.id };
    if (this.isAuthority) {
      this.applyAction(command);
    } else {
      this.pending = true;
      this.pendingTimer = setTimeout(() => {
        this.cancelPending();
        this.onChange();
      }, 2200);
      this.send('action', command, this.authority);
      this.onChange();
    }
  }

  cancelPending() {
    clearTimeout(this.pendingTimer);
    this.pending = false;
  }

  applyAction(command) {
    const { participants } = this.client.snapshot;
    if (command.revision !== this.state.revision || !participants.some(p => p.id === command.from)) return;
    const game = this.game;
    const active = game && !game.result;
    const revision = this.state.revision + 1;
    let next;

    if (command.type === 'start' && !active && command.black !== command.white) {
      const seats = [command.black, command.white].map(id => participants.find(p => p.id === id));
      if (seats.every(Boolean)) {
        next = {
          id: JSON.stringify([this.authority, revision]),
          players: seats.map(({ id, name }) => ({ id, name: name || id })),
          board: initialBoard(),
          turn: BLACK,
          last: -1,
          passed: 0,
          result: null,
        };
      }
    }

    if (active) {
      const seat = game.players.findIndex(p => p.id === command.from) + 1;
      const present = game.players.filter(p => participants.some(user => user.id === p.id)).length;
      if (command.type === 'move' && present === 2 && seat === game.turn) {
        next = playMove(game, command.position);
      }
      if (command.type === 'resign' && present === 2 && seat) {
        next = { ...game, turn: 0, passed: 0, result: { reason: 'resigned', winner: opponent(seat) } };
      }
      if (command.type === 'end' && present < 2 && (seat || present === 0)) {
        next = { ...game, turn: 0, passed: 0, result: { reason: 'ended', winner: 0 } };
      }
    }

    if (!next) return;
    this.state = { revision, game: next };
    this.onChange();
    this.send('state', { state: this.state });
  }
}
