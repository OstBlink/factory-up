// Затор у здания: лента упёрлась в здание и стоит. Считаем, сколько она простояла и почему.
// Причины, о которых предупреждаем игрока:
//  slow       — здание работает, но не успевает перерабатывать: его входной буфер полон;
//  wrongInput — лента подведена к выходу здания (передней стороне), а не ко входу;
//  noRecipe   — в здание с выбором рецепта поступает ресурс, а рецепт не выбран;
//  wrongItem  — в здание поступает ресурс, который оно не обрабатывает.
// Другие причины (нет второго ингредиента, лента не напротив входа) сюда не входят.

import { BUFFER_MAX, BUILDINGS, JAM_WARNING_TIME, TICKS_PER_SECOND } from '../balance';
import { getRecipe, isInputPort, needsItem, recipesFor } from './Buildings';
import { DX, DY, opposite } from './types';
import type { Belt, ItemId, Machine, MachineType } from './types';
import type { World } from './World';

export type JamReason = 'slow' | 'wrongInput' | 'noRecipe' | 'wrongItem';

/** Накопленный простой ленты в тиках: простой прибавляет тик, движение отнимает. */
export interface JamState {
  ticks: number;
  reason: JamReason;
}

/** Затор для предупреждения: где стоит лента, в какое здание она упёрлась и почему. */
export interface Jam {
  beltId: number;
  x: number;
  y: number;
  machine: MachineType;
  reason: JamReason;
  /** Что пришло по ленте. */
  item: ItemId;
  /** Что здание ждёт (для wrongItem). */
  expects: ItemId[];
}

const JAM_WARNING_TICKS = JAM_WARNING_TIME * TICKS_PER_SECOND;

/** Здание в клетке, куда смотрит лента, или null. */
function machineAhead(world: World, b: Belt): Machine | null {
  const cell = world.cellAt(b.x + DX[b.dir], b.y + DY[b.dir]);
  return cell !== null && cell !== 'base' && cell.kind === 'machine' ? cell : null;
}

/** Почему лента сейчас не может отдать передний предмет зданию (null — не стоит или причина другая). */
function jamReason(world: World, b: Belt): JamReason | null {
  const front = b.items[0];
  if (!front || front.pos < 1) return null; // передний предмет ещё не доехал до края
  const m = machineAhead(world, b);
  if (!m) return null;
  const side = opposite(b.dir); // сторона здания, в которую упирается лента
  if (side === m.dir) return 'wrongInput';
  if (!isInputPort(m, b.x + DX[b.dir], b.y + DY[b.dir], side)) return null;
  if (BUILDINGS[m.type].recipeMode === 'select' && m.recipe === null) return 'noRecipe';
  if (!needsItem(m, front.item)) return 'wrongItem';
  // Здание работает, а вход всё равно полон — значит, не успевает.
  return m.busy && (m.inBuf[front.item] ?? 0) >= BUFFER_MAX ? 'slow' : null;
}

/** Один тик: обновить простой всех лент, упёршихся в здания. */
export function updateJams(world: World): void {
  for (const id of world.jams.keys()) {
    if (world.entities.get(id)?.kind !== 'belt') world.jams.delete(id); // ленту удалили
  }
  for (const e of world.entities.values()) {
    if (e.kind !== 'belt') continue;
    const reason = jamReason(world, e);
    const state = world.jams.get(e.id);
    if (reason) {
      if (state) {
        state.ticks = Math.min(state.ticks + 1, JAM_WARNING_TICKS);
        state.reason = reason;
      } else {
        world.jams.set(e.id, { ticks: 1, reason });
      }
    } else if (state) {
      state.ticks -= 1;
      if (state.ticks <= 0) world.jams.delete(e.id);
    }
  }
}

function toJam(world: World, id: number): Jam | null {
  const b = world.entities.get(id);
  const state = world.jams.get(id);
  if (!b || b.kind !== 'belt' || !state) return null;
  const m = machineAhead(world, b);
  if (!m) return null;
  const item = b.items[0]?.item;
  if (!item) return null;
  return { beltId: id, x: b.x, y: b.y, machine: m.type, reason: state.reason, item, expects: expectedItems(m) };
}

/** Что здание принимает: ингредиенты выбранного рецепта или всех его рецептов (для авто-зданий). */
function expectedItems(m: Machine): ItemId[] {
  const recipes = BUILDINGS[m.type].recipeMode === 'select' ? [getRecipe(m.recipe)] : recipesFor(m.type);
  const items = recipes.flatMap((r) => r?.inputs.map((i) => i.item) ?? []);
  return [...new Set(items)];
}

/**
 * Затор, о котором стоит предупредить. Уже показанный (shownId) держим, пока лента не разгрузится,
 * чтобы окно не мигало; новый показываем после JAM_WARNING_TIME секунд простоя.
 */
export function findJam(world: World, shownId: number | null, allowed: (reason: JamReason) => boolean): Jam | null {
  if (shownId !== null) {
    const shown = toJam(world, shownId);
    if (shown && allowed(shown.reason)) return shown;
  }
  for (const [id, state] of world.jams) {
    if (state.ticks < JAM_WARNING_TICKS || !allowed(state.reason)) continue;
    const jam = toJam(world, id);
    if (jam) return jam;
  }
  return null;
}
