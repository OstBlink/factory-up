// Фокус для пульта: стрелки переводят рамку на ближайший в эту сторону интерактивный элемент сцены,
// «ОК» нажимает его (как клик левой кнопкой). Элементы не регистрируются: фокус сам ищет в сцене всё,
// на что можно кликнуть, и берёт только то, что сейчас видно и не закрыто другим окном.

import Phaser from 'phaser';
import { COLORS } from '../balance';
import type { RemoteKey } from '../Remote';

/** Рамка фокуса: отступ от элемента, толщина линии, px, и глубина (поверх всех окон сцены). */
const FRAME_PAD = 4;
const FRAME_LINE = 3;
const FRAME_DEPTH = 1000;
/** Элемент больше этой доли экрана по обеим сторонам — затемнение под окном, а не кнопка. */
const MAX_SCREEN_SHARE = 0.6;
/** Во сколько раз смещение поперёк стрелки «дороже» смещения вдоль неё. */
const ACROSS_WEIGHT = 2;
/** Если по стрелке вверх/вниз элементов нет — окно листается, как колесом мыши на столько единиц. */
const SCROLL_WHEEL_DY = 200;
/** Сколько кадров ждать после moveTo: только что показанное окно попадает в порядок отрисовки со следующего кадра. */
const MOVE_DELAY_FRAMES = 2;
/** Ключ данных элемента, который стрелки влево/вправо меняют, а не покидают (ползунок громкости). */
export const FOCUS_ADJUST = 'focusAdjust';

type Obj = Phaser.GameObjects.GameObject;
type Rect = { left: number; right: number; top: number; bottom: number; x: number; y: number };

/** Точка экрана в виде указателя мыши: для проверки, что под ней, и для «нажатия». */
function fakePointer(x: number, y: number): Phaser.Input.Pointer {
  return {
    x, y, worldX: x, worldY: y, camera: null, isDown: true, button: 0,
    leftButtonDown: () => true, rightButtonDown: () => false, middleButtonDown: () => false,
  } as unknown as Phaser.Input.Pointer;
}

function boundsOf(o: Obj): Rect | null {
  const g = o as unknown as { getBounds?: () => Phaser.Geom.Rectangle };
  if (typeof g.getBounds !== 'function') return null;
  const b = g.getBounds();
  if (b.width <= 0 || b.height <= 0) return null;
  return { left: b.x, right: b.right, top: b.y, bottom: b.bottom, x: b.centerX, y: b.centerY };
}

/** Зазор между отрезками [a1, a2] и [b1, b2] (0, если перекрываются). */
function gap(a1: number, a2: number, b1: number, b2: number): number {
  return Math.max(0, b1 - a2, a1 - b2);
}

export class FocusNav {
  private focused: Obj | null = null;
  /** Где была рамка: после закрытия окна фокус переходит на ближайший к этому месту элемент. */
  private last: { x: number; y: number } | null = null;
  private enabled = true;
  /** Кадров до перевода фокуса после moveTo. */
  private delay = 0;
  private frame: Phaser.GameObjects.Graphics;

  /** home — куда ставить фокус, если раньше его не было (например, к нижней панели кнопок). */
  constructor(private scene: Phaser.Scene, private home: () => { x: number; y: number }) {
    this.frame = scene.add.graphics().setDepth(FRAME_DEPTH);
    scene.events.on('postupdate', this.refresh, this);
    scene.events.once('shutdown', () => scene.events.off('postupdate', this.refresh, this));
  }

  /** Выключенный фокус не виден и не реагирует на стрелки (в игре — пока пульт управляет картой). */
  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (!on) this.blur();
  }

  /** Открылось окно: фокус переходит на ближайший к точке (x, y) элемент — обычно центр этого окна. */
  moveTo(x: number, y: number): void {
    this.blur();
    this.last = { x, y };
    this.delay = MOVE_DELAY_FRAMES;
  }

  /** Кнопка пульта: стрелки двигают фокус, «ОК» нажимает. «Назад» обрабатывает сама сцена. */
  handle(key: RemoteKey): void {
    if (!this.enabled) return;
    if (key === 'ok') this.press();
    else if (key !== 'back') this.move(key);
  }

  private move(dir: 'up' | 'down' | 'left' | 'right'): void {
    if (this.delay > 0) return;
    const cur = this.focused;
    if (cur === null || !this.isCandidate(cur)) {
      this.refocus();
      return;
    }
    if (dir === 'left' || dir === 'right') {
      const adjust = cur.getData(FOCUS_ADJUST) as ((step: number) => void) | undefined;
      if (adjust) {
        adjust(dir === 'left' ? -1 : 1);
        return;
      }
    }
    let next = this.pick(cur, dir);
    if (next === null && (dir === 'up' || dir === 'down')) {
      // Ниже (выше) кнопок не видно — возможно, они за краем прокручиваемого окна: листаем.
      const c = boundsOf(cur);
      if (c) this.scene.input.emit('wheel', fakePointer(c.x, c.y), [], 0, dir === 'down' ? SCROLL_WHEEL_DY : -SCROLL_WHEEL_DY, 0);
      next = this.pick(cur, dir);
    }
    if (next !== null) this.setFocus(next);
  }

  private press(): void {
    const o = this.focused;
    if (o === null || !this.isCandidate(o) || o.getData(FOCUS_ADJUST)) return;
    const b = boundsOf(o);
    if (!b) return;
    o.emit('pointerdown', fakePointer(b.x, b.y), 0, 0, { stopPropagation: () => undefined });
  }

  /** Каждый кадр: рамка следует за элементом; элемент пропал или закрыт окном — фокус на ближайший. */
  private refresh(): void {
    this.frame.clear();
    if (!this.enabled) return;
    if (this.delay > 0) {
      this.delay--;
      return;
    }
    if (this.focused === null || !this.isCandidate(this.focused)) this.refocus();
    const b = this.focused ? boundsOf(this.focused) : null;
    if (!b) return;
    this.last = { x: b.x, y: b.y };
    this.frame.lineStyle(FRAME_LINE, COLORS.accent, 1);
    this.frame.strokeRoundedRect(b.left - FRAME_PAD, b.top - FRAME_PAD, b.right - b.left + 2 * FRAME_PAD, b.bottom - b.top + 2 * FRAME_PAD, 8);
  }

  private refocus(): void {
    const from = this.last ?? this.home();
    let best: Obj | null = null;
    let bestDist = Infinity;
    for (const o of this.candidates()) {
      const b = boundsOf(o);
      if (!b) continue;
      const d = Math.hypot(b.x - from.x, b.y - from.y);
      if (d < bestDist) {
        bestDist = d;
        best = o;
      }
    }
    this.setFocus(best);
  }

  /** Ближайший элемент в сторону стрелки: зазор вдоль стрелки плюс (дороже) смещение поперёк неё. */
  private pick(cur: Obj, dir: 'up' | 'down' | 'left' | 'right'): Obj | null {
    const c = boundsOf(cur);
    if (!c) return null;
    const horizontal = dir === 'left' || dir === 'right';
    let best: Obj | null = null;
    let bestScore = Infinity;
    for (const o of this.candidates()) {
      if (o === cur) continue;
      const b = boundsOf(o);
      if (!b) continue;
      const ahead = { left: c.x - b.x, right: b.x - c.x, up: c.y - b.y, down: b.y - c.y }[dir];
      if (ahead <= 1) continue;
      const along = horizontal
        ? gap(c.left, c.right, b.left, b.right)
        : gap(c.top, c.bottom, b.top, b.bottom);
      const across = horizontal
        ? gap(c.top, c.bottom, b.top, b.bottom)
        : gap(c.left, c.right, b.left, b.right);
      // Последнее слагаемое — при равных зазорах ближе тот, чей центр ближе к центру текущего.
      const score = along + ACROSS_WEIGHT * across + 0.1 * Math.abs(horizontal ? b.y - c.y : b.x - c.x);
      if (score < bestScore) {
        bestScore = score;
        best = o;
      }
    }
    return best;
  }

  private setFocus(o: Obj | null): void {
    if (o === this.focused) return;
    this.blur();
    this.focused = o;
    // Подсветка как при наведении мыши (и подсказка к кнопке).
    const b = o ? boundsOf(o) : null;
    if (o && b) o.emit('pointerover', fakePointer(b.x, b.y), 0, 0, { stopPropagation: () => undefined });
  }

  private blur(): void {
    const o = this.focused;
    this.focused = null;
    if (o && o.scene) o.emit('pointerout', fakePointer(0, 0), { stopPropagation: () => undefined });
  }

  /** Все элементы сцены, которые сейчас можно нажать. */
  private candidates(): Obj[] {
    const out: Obj[] = [];
    const visit = (list: Obj[]) => {
      for (const o of list) {
        if (o instanceof Phaser.GameObjects.Container) {
          if (o.visible && o.alpha > 0) visit(o.list);
        } else if (this.isCandidate(o)) {
          out.push(o);
        }
      }
    };
    visit(this.scene.children.list);
    return out;
  }

  /** Можно ли нажать: кликабельный, не затемнение, на экране и сверху (не закрыт другим окном). */
  private isCandidate(o: Obj): boolean {
    if (!o.scene || !o.input?.enabled) return false;
    if (o.listenerCount('pointerdown') === 0 && !o.getData(FOCUS_ADJUST)) return false;
    const b = boundsOf(o);
    if (!b) return false;
    const w = this.scene.scale.width;
    const h = this.scene.scale.height;
    if (b.right - b.left > w * MAX_SCREEN_SHARE && b.bottom - b.top > h * MAX_SCREEN_SHARE) return false;
    if (b.x < 0 || b.y < 0 || b.x > w || b.y > h) return false;
    const input = this.scene.input;
    // hitTestPointer запоминает в указателе камеру — по ней sortGameObjects ставит верхний элемент первым.
    const pointer = fakePointer(b.x, b.y);
    const under = input.hitTestPointer(pointer);
    if (under.length === 0) return false;
    const top = input.sortGameObjects([...under], pointer);
    return top[0] === o;
  }
}
