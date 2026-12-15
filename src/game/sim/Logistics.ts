// Логистические блоки 1×1: объединитель, сплиттер и мост (перекрёсток).

import { MERGER_SLOT_SIZE } from '../balance';
import { advanceLane, canEnter, entryRoom, laneRoom, stepLength } from './Belts';
import { DX, DY, opposite, turnLeft, turnRight } from './types';
import type { Bridge, Dir, Merger, Splitter } from './types';
import type { World } from './World';

// ---------------------------------------------------------------------------
// Объединитель: входы сзади, слева и справа, выход вперёд.
// У каждого входа своя очередь на MERGER_SLOT_SIZE предметов; блок забирает из очередей по кругу,
// поэтому ни одна входящая лента не «голодает». За тик забирается столько, сколько влезает на выход,
// поэтому объединитель пропускает полный поток (например, все три выхода прокачанного здания).
// ---------------------------------------------------------------------------

/** Входные стороны объединителя по порядку обслуживания: сзади, слева, справа. */
function mergerInputs(m: Merger): Dir[] {
  return [opposite(m.dir), turnLeft(m.dir), turnRight(m.dir)];
}

/** Место для предмета, входящего в объединитель со стороны side. */
export function mergerRoom(m: Merger, side: Dir): number | null {
  if (side === m.dir) return null; // спереди не принимает
  return m.slots[side].length < MERGER_SLOT_SIZE ? 1 : null;
}

export function updateMerger(world: World, m: Merger): void {
  advanceLane(world, m.x, m.y, m.items, () => m.dir);

  // Пока на выходной дорожке есть место — забираем предметы из очередей по кругу.
  const inputs = mergerInputs(m);
  for (;;) {
    const room = laneRoom(world, m.items);
    if (!canEnter(room)) return;
    const index = nextFilledInput(m, inputs);
    if (index === null) return;
    const mi = m.slots[inputs[index]].shift();
    if (!mi) return;
    mi.pos = Math.min(room, stepLength(world));
    m.items.push(mi);
    m.next = (index + 1) % inputs.length;
  }
}

/** Индекс следующего по кругу входа, у которого в очереди есть предмет, или null. */
function nextFilledInput(m: Merger, inputs: Dir[]): number | null {
  for (let k = 0; k < inputs.length; k++) {
    const index = (m.next + k) % inputs.length;
    if (m.slots[inputs[index]].length > 0) return index;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Сплиттер: вход сзади, выдаёт по кругу налево, вперёд и направо,
// пропуская выходы, где нет приёмника или нет места.
// ---------------------------------------------------------------------------

export function updateSplitter(world: World, s: Splitter): void {
  const outs: Dir[] = [turnLeft(s.dir), s.dir, turnRight(s.dir)];

  const moved = advanceLane(world, s.x, s.y, s.items, (mi) => {
    // Перебираем выходы начиная со следующего по кругу; берём первый, где есть место.
    for (let k = 0; k < outs.length; k++) {
      const d = outs[(s.next + k) % outs.length];
      const room = entryRoom(world, s.x + DX[d], s.y + DY[d], opposite(d), mi.item);
      if (canEnter(room)) return d;
    }
    return null;
  });

  if (moved !== null) {
    s.next = (outs.indexOf(moved) + 1) % outs.length;
  }
}

// ---------------------------------------------------------------------------
// Мост: предмет выходит с противоположной стороны. Горизонтальный и вертикальный
// потоки независимы (разные очереди), поэтому две ленты могут пересечься.
// ---------------------------------------------------------------------------

export function updateBridge(world: World, b: Bridge): void {
  advanceLane(world, b.x, b.y, b.h, (mi) => mi.out);
  advanceLane(world, b.x, b.y, b.v, (mi) => mi.out);
}
