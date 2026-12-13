// Постройки поверх конвейеров: постройка «притягивается» к ленте рядом с курсором, берёт её направление
// и заменяет ленты в своих клетках, не разрывая поток.
//  - здания 3×3 и больше — только на прямую ленту, которая проходит через центр здания по всей его длине:
//    лента сзади входит в центральный вход, а выход здания продолжает ленту спереди;
//  - логистика 1×1 — на любую ленту, прямую или угловую; направление подбирается так, чтобы поток шёл дальше.

import { BUILDINGS } from '../balance';
import { beltShape } from './Belts';
import { isUnlocked } from './Progression';
import { DX, DY, turnLeft, turnRight } from './types';
import type { Belt, BuildingType, Dir, PlaceCheck } from './types';
import type { World } from './World';

/** Куда встанет постройка поверх лент: левый верхний угол и направление выхода. */
export interface OverBeltPlacement {
  x: number;
  y: number;
  dir: Dir;
}

function beltAt(world: World, x: number, y: number): Belt | null {
  const cell = world.cellAt(x, y);
  return cell !== null && cell !== 'base' && cell.kind === 'belt' ? cell : null;
}

/**
 * Направление логистики 1×1 на ленте. Объединитель и мост смотрят туда же, куда лента.
 * Сплиттер принимает предметы только сзади, поэтому на повороте он смотрит по ходу входящего потока —
 * прежний выход ленты окажется одним из его боковых выходов.
 */
function logisticsDir(world: World, type: BuildingType, b: Belt): Dir {
  const shape = beltShape(world, b);
  if (type !== 'splitter' || shape === 'straight') return b.dir;
  return shape === 'left' ? turnRight(b.dir) : turnLeft(b.dir);
}

/**
 * Притягивание к ленте: если в клетках будущей постройки (центр — под курсором) есть лента,
 * постройка встаёт на линию ближайшей к курсору ленты. null — лент рядом нет, ставим как обычно.
 */
export function overBeltPlacement(world: World, type: BuildingType, hx: number, hy: number): OverBeltPlacement | null {
  if (type === 'belt' || type === 'drill') return null;
  const size = BUILDINGS[type].size;
  if (size === 1) {
    const b = beltAt(world, hx, hy);
    return b ? { x: hx, y: hy, dir: logisticsDir(world, type, b) } : null;
  }

  const half = (size - 1) / 2;
  let best: Belt | null = null;
  let bestDist = Infinity;
  for (let dy = -half; dy <= half; dy++) {
    for (let dx = -half; dx <= half; dx++) {
      const b = beltAt(world, hx + dx, hy + dy);
      const dist = Math.abs(dx) + Math.abs(dy);
      if (b && dist < bestDist) {
        best = b;
        bestDist = dist;
      }
    }
  }
  if (!best) return null;

  // Поперёк ленты центр встаёт на её линию, вдоль ленты остаётся под курсором.
  const horizontal = best.dir === 1 || best.dir === 3;
  let cx = horizontal ? hx : best.x;
  let cy = horizontal ? best.y : hy;
  if (beltAt(world, cx, cy)?.dir !== best.dir) {
    cx = best.x;
    cy = best.y;
  }
  return { x: cx - half, y: cy - half, dir: best.dir };
}

/** Можно ли поставить постройку поверх лент в этом месте (см. правила в начале файла). */
export function checkPlaceOverBelts(world: World, type: BuildingType, x: number, y: number, dir: Dir): PlaceCheck {
  const def = BUILDINGS[type];
  if (!isUnlocked(world, type)) return { ok: false, reason: `Откроется на уровне ${def.unlockLevel}` };

  if (def.size === 1) {
    const b = beltAt(world, x, y);
    if (!b) return { ok: false, reason: 'Здесь нет конвейера' };
    if (type === 'bridge' && beltShape(world, b) !== 'straight') {
      return { ok: false, reason: 'Мост ставится только на прямой конвейер — на повороте он разорвёт ленту' };
    }
    return { ok: true, reason: '' };
  }

  // Линия через центр здания по всей длине: только прямые ленты того же направления.
  const half = (def.size - 1) / 2;
  const cx = x + half;
  const cy = y + half;
  for (let k = -half; k <= half; k++) {
    const b = beltAt(world, cx + DX[dir] * k, cy + DY[dir] * k);
    if (!b || b.dir !== dir || beltShape(world, b) !== 'straight') {
      return { ok: false, reason: `Нужна прямая лента через всё здание (${def.size}×${def.size}) по его центру` };
    }
  }

  // Остальные клетки — как при обычной постройке (рельеф, база, месторождения, другие постройки).
  const horizontal = dir === 1 || dir === 3;
  for (let ty = y; ty < y + def.size; ty++) {
    for (let tx = x; tx < x + def.size; tx++) {
      if (horizontal ? ty === cy : tx === cx) continue;
      const check = world.checkPlace('belt', tx, ty);
      if (!check.ok) return check;
    }
  }
  return { ok: true, reason: '' };
}
