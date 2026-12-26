// Стартовый экран: название, «Продолжить» (если есть сохранение), «Новая игра» с подтверждением,
// «Достижения» (здесь же их сброс) и «Настройки» (звук, громкость, управление). На фоне — небольшая «фабрика»: четыре цветные ленты
// и две вертикальные дорожки, которые пересекают их по мостам, делятся сплиттером и вливаются объединителями.

import Phaser from 'phaser';
import { CELL, COLORS, ITEMS } from './balance';
import { beltTexture } from './BootScene';
import { earnedAchievements, resetAchievements } from './sim/Achievements';
import { clearSave, hasSave } from './sim/Save';
import type { Dir, ItemId } from './sim/types';
import { REMOTE, onRemoteKey } from './Remote';
import { Sound } from './Sound';
import { startSession } from './Telemetry';
import { AchievementsWindow } from './ui/AchievementsWindow';
import { FocusNav } from './ui/FocusNav';
import { addControlsWindow, addSettingsWindow } from './ui/SettingsWindow';
import { makeButton, makePanel, textStyle } from './ui/widgets';
import type { Button } from './ui/widgets';

export const GAME_TITLE = 'Factory UP!';

const TOUCH_WARNING = 'Игра рассчитана на компьютер с мышью и клавиатурой.\n'
  + 'На телефоне и планшете камеру не подвинуть — откройте игру на компьютере.';

// --- Фон ---------------------------------------------------------------------
/** Горизонтальные ленты сверху вниз: высота (доля экрана) и цвет (индекс в BELT_COLORS). */
const BG_ROWS = [
  { at: 0.16, color: 3 }, // синяя
  { at: 0.3, color: 5 }, // голубая
  { at: 0.72, color: 4 }, // фиолетовая
  { at: 0.86, color: 0 }, // серая
];
/** Вертикальные дорожки стоят на 7-й клетке от левого (красная) и от правого (зелёная) края. */
const BG_SIDE_CELL = 7;
const BG_RED = 2;
const BG_GREEN = 1;
/** Скорость предметов на вертикальных дорожках, px/с, и расстояние между ними, клеток. */
const BG_LINE_SPEED = 70;
const BG_LINE_SPACING = 2.5;
/** Прозрачность лент и предметов фона. */
const BG_BELT_ALPHA = 0.5;
const BG_ITEM_ALPHA = 0.8;
/** Сколько секунд «прокрутить» фон при построении, чтобы предметы сразу были по всему экрану. */
const BG_WARMUP_SEC = 40;

/** Устройство только с сенсорным экраном (нет мыши или тачпада). */
function isTouchOnly(): boolean {
  return window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches;
}

/** Путь предмета на фоне: ломаная в пикселях. */
interface BgPath {
  points: { x: number; y: number }[];
  length: number;
}

/** Источник предметов: выпускает их по очереди на свои пути (два пути — это сплиттер). */
interface BgEmitter {
  paths: BgPath[];
  speed: number;
  interval: number;
  timer: number;
  next: number;
  count: number;
}

interface BgItem {
  img: Phaser.GameObjects.Image;
  path: BgPath;
  d: number;
  speed: number;
}

type ModalView = 'settings' | 'controls' | 'achievements' | 'resetAchievements';

/** Глубина окон меню (поверх фона и кнопок). */
const MODAL_DEPTH = 10;

export class MenuScene extends Phaser.Scene {
  private bg: Phaser.GameObjects.GameObject[] = [];
  private ui: Phaser.GameObjects.GameObject[] = [];
  private modal: Phaser.GameObjects.GameObject[] = [];
  private emitters: BgEmitter[] = [];
  private items: BgItem[] = [];
  /** Открытое окно (или null). */
  private view: ModalView | null = null;
  /** Окно достижений, пока оно открыто. */
  private achievementsWindow: AchievementsWindow | null = null;
  /** Галочка «и лучшее время» в вопросе о сбросе достижений. */
  private resetTimes = false;

  constructor() {
    super('MenuScene');
  }

  create(): void {
    startSession(hasSave()); // срабатывает один раз за загрузку страницы
    this.view = null;
    this.cameras.main.setBackgroundColor(COLORS.mapBg);
    this.build();
    this.scale.on('resize', this.build, this);
    if (REMOTE) {
      // Пульт: стрелки и «ОК» — по кнопкам, «Назад» — как Esc.
      const focus = new FocusNav(this, () => ({ x: this.scale.width / 2, y: 0 }));
      const off = onRemoteKey((key) => (key === 'back' ? this.showModal(this.backView()) : focus.handle(key)));
      this.events.once('shutdown', off);
    } else {
      this.input.keyboard?.on('keydown-ESC', () => this.showModal(this.backView()));
    }
    this.events.once('shutdown', () => this.scale.off('resize', this.build, this));
  }

  /** Строит экран заново (и при изменении размера окна). */
  private build(): void {
    for (const o of [...this.bg, ...this.ui]) o.destroy();
    for (const it of this.items) it.img.destroy();
    this.bg = [];
    this.ui = [];
    this.items = [];
    this.emitters = [];
    const w = this.scale.width;
    const h = this.scale.height;
    this.cameras.main.setSize(w, h);
    this.buildBackground(w, h);
    this.buildMenu(w, h);
    this.showModal(this.view);
  }

  // ---------------------------------------------------------------------------
  // Фон
  // ---------------------------------------------------------------------------

  private buildBackground(w: number, h: number): void {
    const grid = this.add.graphics().setDepth(-3);
    grid.fillStyle(COLORS.grid, 1);
    for (let x = 0; x < w; x += CELL) grid.fillRect(x, 0, 1, h);
    for (let y = 0; y < h; y += CELL) grid.fillRect(0, y, w, 1);
    this.bg.push(grid);

    const px = (cell: number) => cell * CELL + CELL / 2;
    const rows = BG_ROWS.map((r) => Math.floor((h * r.at) / CELL));
    // Ленты чередуются: первая и третья едут вправо, вторая и четвёртая — влево.
    const rowDir = (i: number): Dir => (i % 2 === 0 ? 1 : 3);
    const rowEnd = (i: number) => (rowDir(i) === 1 ? w + CELL : -CELL);
    const lastCol = Math.ceil(w / CELL);
    const lastRow = Math.ceil(h / CELL);

    // Клетки фона: ключ «x,y» → текстура и поворот. Вертикальные дорожки ставятся поверх лент (мосты, объединители).
    const cells = new Map<string, { key: string; angle: number }>();
    const put = (x: number, y: number, key: string, dir: Dir) => cells.set(`${x},${y}`, { key, angle: key === 'bridge' ? 0 : dir * 90 });
    rows.forEach((y, i) => {
      for (let x = -1; x <= lastCol; x++) put(x, y, beltTexture('straight', BG_ROWS[i].color, 0), rowDir(i));
    });
    // Вертикальный отрезок дорожки (dir 0 — вверх, 2 — вниз): ленты, а там, где она пересекает ленту фона, — мост.
    // Если места на отрезок нет (очень низкое окно), он просто не рисуется.
    const line = (x: number, from: number, to: number, dir: Dir, color: number) => {
      const step = dir === 0 ? -1 : 1;
      for (let y = from; dir === 0 ? y >= to : y <= to; y += step) {
        if (rows.includes(y)) put(x, y, 'bridge', dir);
        else put(x, y, beltTexture('straight', color, 0), dir);
      }
    };

    // Красная едет вверх: мост через 4-ю ленту, сплиттер; прямо — по мостам через 3-ю и 2-ю и объединитель в 1-ю,
    // направо (к центру экрана) — объединитель в 3-ю.
    const red = BG_SIDE_CELL - 1;
    const redSplit = Math.max(rows[2] + 1, Math.floor((rows[2] + rows[3]) / 2));
    line(red, lastRow, redSplit + 1, 0, BG_RED);
    put(red, redSplit, 'splitter', 0);
    line(red, redSplit - 1, rows[0] + 1, 0, BG_RED);
    put(red, rows[0], 'merger', rowDir(0));
    put(red + 1, redSplit, beltTexture('left', BG_RED, 0), 0);
    line(red + 1, redSplit - 1, rows[2] + 1, 0, BG_RED);
    put(red + 1, rows[2], 'merger', rowDir(2));

    // Зелёная — так же, но едет вниз: сплиттер между 1-й и 2-й; прямо — по мостам в 4-ю,
    // направо (по ходу движения — к центру экрана) — объединитель во 2-ю.
    const green = lastCol - BG_SIDE_CELL;
    const greenSplit = Math.max(rows[0] + 1, Math.floor((rows[0] + rows[1]) / 2));
    line(green, -1, greenSplit - 1, 2, BG_GREEN);
    put(green, greenSplit, 'splitter', 2);
    line(green, greenSplit + 1, rows[3] - 1, 2, BG_GREEN);
    put(green, rows[3], 'merger', rowDir(3));
    put(green - 1, greenSplit, beltTexture('left', BG_GREEN, 0), 2);
    line(green - 1, greenSplit + 1, rows[1] - 1, 2, BG_GREEN);
    put(green - 1, rows[1], 'merger', rowDir(1));

    for (const [k, c] of cells) {
      const [x, y] = k.split(',').map(Number);
      this.bg.push(this.add.image(px(x), px(y), c.key).setAngle(c.angle).setAlpha(BG_BELT_ALPHA).setDepth(-2));
    }

    // Пути предметов (в пикселях) и их источники.
    rows.forEach((y, i) => {
      const path = makePath([{ x: rowDir(i) === 1 ? -CELL : w + CELL, y: px(y) }, { x: rowEnd(i), y: px(y) }]);
      const spacing = CELL * (1.5 + (i % 3));
      const speed = 60 + i * 12;
      this.emitters.push({ paths: [path], speed, interval: spacing / speed, timer: 0, next: 0, count: i * 5 });
    });
    const lineInterval = (BG_LINE_SPACING * CELL) / BG_LINE_SPEED;
    this.emitters.push({
      paths: [
        makePath([{ x: px(red), y: h + CELL }, { x: px(red), y: px(rows[0]) }, { x: rowEnd(0), y: px(rows[0]) }]),
        makePath([
          { x: px(red), y: h + CELL }, { x: px(red), y: px(redSplit) }, { x: px(red + 1), y: px(redSplit) },
          { x: px(red + 1), y: px(rows[2]) }, { x: rowEnd(2), y: px(rows[2]) },
        ]),
      ],
      speed: BG_LINE_SPEED, interval: lineInterval, timer: 0, next: 0, count: 3,
    });
    this.emitters.push({
      paths: [
        makePath([{ x: px(green), y: -CELL }, { x: px(green), y: px(rows[3]) }, { x: rowEnd(3), y: px(rows[3]) }]),
        makePath([
          { x: px(green), y: -CELL }, { x: px(green), y: px(greenSplit) }, { x: px(green - 1), y: px(greenSplit) },
          { x: px(green - 1), y: px(rows[1]) }, { x: rowEnd(1), y: px(rows[1]) },
        ]),
      ],
      speed: BG_LINE_SPEED, interval: lineInterval, timer: 0, next: 0, count: 7,
    });

    // «Прокручиваем» фон, чтобы предметы сразу лежали по всем лентам.
    for (let t = 0; t < BG_WARMUP_SEC; t += 0.1) this.stepBackground(0.1);
  }

  /** Сдвиг фона на dt секунд: источники выпускают предметы, предметы едут, доехавшие до края исчезают. */
  private stepBackground(dt: number): void {
    const itemIds = Object.keys(ITEMS) as ItemId[];
    for (const e of this.emitters) {
      e.timer -= dt;
      while (e.timer <= 0) {
        const late = -e.timer; // предмет должен был появиться late секунд назад
        e.timer += e.interval;
        const id = itemIds[(e.count * 5) % itemIds.length];
        e.count++;
        const img = this.add.image(0, 0, `item_${id}`).setAlpha(BG_ITEM_ALPHA).setDepth(-1);
        // Ниже весь шаг dt прибавится всем предметам — вычитаем его, чтобы новый проехал ровно late.
        this.items.push({ img, path: e.paths[e.next], d: (late - dt) * e.speed, speed: e.speed });
        e.next = (e.next + 1) % e.paths.length;
      }
    }
    this.items = this.items.filter((it) => {
      it.d += it.speed * dt;
      if (it.d >= it.path.length) {
        it.img.destroy();
        return false;
      }
      const p = pointAt(it.path, it.d);
      it.img.setPosition(p.x, p.y);
      return true;
    });
  }

  update(_time: number, delta: number): void {
    this.stepBackground(Math.min(delta, 100) / 1000);
    this.achievementsWindow?.update(delta);
  }

  // ---------------------------------------------------------------------------
  // Меню
  // ---------------------------------------------------------------------------

  private buildMenu(w: number, h: number): void {
    const cx = w / 2;
    const cy = h / 2;
    const panelW = Math.min(520, w - 32);
    const top = cy - 175;
    const saved = hasSave();
    const touchOnly = !REMOTE && isTouchOnly(); // на ТВ с пультом предупреждение о мыши не нужно
    const buttonsCount = saved ? 4 : 3;
    const panelH = 135 + buttonsCount * 58 + (touchOnly ? 60 : 12);
    const panel = makePanel(this, panelW, panelH, 0.95).setPosition(cx - panelW / 2, top);
    const title = this.add.text(cx, cy - 130, GAME_TITLE, textStyle(52, COLORS.accentText, true)).setOrigin(0.5);
    title.setStroke('#0f1115', 8);
    const sub = this.add.text(cx, cy - 82, 'Ставь буры, тяни конвейеры, выполняй заказы базы', textStyle(15, COLORS.textDim)).setOrigin(0.5);
    this.ui.push(panel, title, sub);
    this.tweens.add({ targets: title, scale: 1.04, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });

    let y = cy - 40;
    const addButton = (label: string, onClick: () => void, active: boolean) => {
      const b = makeButton(this, label, 240, 46, onClick, 18);
      b.setActive(active);
      b.container.setPosition(cx - 120, y);
      this.ui.push(b.container);
      y += 58;
    };
    if (saved) addButton('Продолжить', () => this.startGame(true), true);
    // Подтверждение нужно, если есть что терять: сохранение или достижения (их можно сбросить там же).
    const ask = saved || earnedAchievements().size > 0;
    addButton('Новая игра', () => (ask ? this.confirmNewGame(saved) : this.startGame(false)), !saved);
    addButton('Достижения', () => this.showModal('achievements'), false);
    addButton('Настройки', () => this.showModal('settings'), false);

    // На сенсорном экране честно говорим, что игра рассчитана на мышь и клавиатуру.
    if (touchOnly) {
      const warn = this.add.text(cx, y + 20, TOUCH_WARNING,
        { ...textStyle(13, COLORS.accentText, true), align: 'center', wordWrap: { width: panelW - 32 } }).setOrigin(0.5);
      this.ui.push(warn);
    }
  }

  /**
   * «Новая игра», когда есть что терять: подтверждение (если есть сохранение) и вопрос,
   * сбросить ли достижения (галочка, по умолчанию выключена; лучшее время при этом остаётся).
   */
  private confirmNewGame(saved: boolean): void {
    const w = this.scale.width;
    const h = this.scale.height;
    const hasAchievements = earnedAchievements().size > 0;
    const boxH = hasAchievements ? 210 : 160;
    const top = h / 2 - boxH / 2;
    const items: Phaser.GameObjects.GameObject[] = [];
    const dim = this.add.rectangle(0, 0, w, h, 0x05070a, 0.75).setOrigin(0, 0).setInteractive();
    const box = makePanel(this, 380, boxH, 1).setPosition(w / 2 - 190, top).setStrokeStyle(2, COLORS.accent);
    const message = saved ? 'Начать заново?\nТекущий прогресс будет потерян.' : 'Начать новую игру?';
    const text = this.add.text(w / 2, top + 40, message, { ...textStyle(16), align: 'center' }).setOrigin(0.5);
    items.push(dim, box, text);
    let resetAll = false;
    if (hasAchievements) {
      const check = this.makeCheckbox('Сбросить достижения', 300, () => resetAll, (v) => (resetAll = v));
      check.container.setPosition(w / 2 - 150, top + 84);
      items.push(check.container);
    }
    const close = () => items.forEach((o) => o.destroy());
    const yes = makeButton(this, saved ? 'Да, заново' : 'Начать', 150, 40, () => {
      close();
      if (resetAll) resetAchievements(false);
      clearSave();
      this.startGame(false);
    }, 15);
    yes.container.setPosition(w / 2 - 160, top + boxH - 58);
    const no = makeButton(this, 'Отмена', 150, 40, close, 15);
    no.container.setPosition(w / 2 + 10, top + boxH - 58);
    items.push(yes.container, no.container);
    this.ui.push(...items);
  }

  /** Галочка: кнопка с квадратиком, клик переключает значение. */
  private makeCheckbox(label: string, width: number, get: () => boolean, set: (v: boolean) => void): Button {
    const b = makeButton(this, label, width, 38, () => {
      set(!get());
      paint();
      Sound.click();
    }, 15, 'icon_check_off');
    const paint = () => {
      b.setLabel(label, get() ? 'icon_check_on' : 'icon_check_off');
      b.setActive(get());
    };
    paint();
    return b;
  }

  // ---------------------------------------------------------------------------
  // Настройки
  // ---------------------------------------------------------------------------

  /** Куда ведёт Esc из открытого окна. */
  private backView(): ModalView | null {
    if (this.view === 'controls') return 'settings';
    if (this.view === 'resetAchievements') return 'achievements';
    return null;
  }

  /** Показать окно настроек, список управления, достижения (и вопрос об их сбросе) или закрыть окно (null). */
  private showModal(view: ModalView | null): void {
    if (view !== this.view) Sound.click();
    if (view === 'resetAchievements' && this.view !== view) this.resetTimes = false;
    this.view = view;
    for (const o of this.modal) o.destroy();
    this.modal = [];
    this.achievementsWindow?.destroy();
    this.achievementsWindow = null;
    if (!view) return;
    if (view === 'achievements') {
      // У окна достижений своё затемнение и своя прокрутка.
      this.achievementsWindow = new AchievementsWindow(this, {
        onClose: () => this.showModal(null),
        onReset: () => this.showModal('resetAchievements'),
      }, MODAL_DEPTH);
      this.achievementsWindow.show(false);
      return;
    }
    const w = this.scale.width;
    const h = this.scale.height;
    // Затемнение ловит клики, чтобы под окном ничего не нажималось.
    this.modal.push(this.add.rectangle(0, 0, w, h, 0x05070a, 0.75).setOrigin(0, 0).setInteractive().setDepth(10));
    if (view === 'settings') {
      this.modal.push(...addSettingsWindow(this, w, h, {
        onControls: () => this.showModal('controls'),
        onClose: () => this.showModal(null),
        refresh: () => this.showModal('settings'),
      }).objects);
    } else if (view === 'controls') {
      this.modal.push(...addControlsWindow(this, w, h, () => this.showModal('settings')));
    } else {
      this.modal.push(...this.addResetConfirm(w, h));
    }
    for (const o of this.modal) (o as unknown as Phaser.GameObjects.Components.Depth).setDepth(MODAL_DEPTH);
  }

  /** «Вы уверены?» перед сбросом достижений. Лучшее время сбрасывается, только если поставить галочку. */
  private addResetConfirm(w: number, h: number): Phaser.GameObjects.GameObject[] {
    const boxW = 400;
    const boxH = 220;
    const x = Math.round(w / 2 - boxW / 2);
    const y = Math.round(h / 2 - boxH / 2);
    const box = makePanel(this, boxW, boxH, 1).setPosition(x, y).setStrokeStyle(2, COLORS.bad);
    const text = this.add.text(w / 2, y + 44, 'Вы уверены?\nВсе достижения будут сброшены.', { ...textStyle(16), align: 'center' }).setOrigin(0.5);
    const check = this.makeCheckbox('Сбросить и лучшее время', 320, () => this.resetTimes, (v) => (this.resetTimes = v));
    check.container.setPosition(w / 2 - 160, y + 90);
    const yes = makeButton(this, 'Да, сбросить', 160, 40, () => {
      resetAchievements(this.resetTimes);
      this.build(); // кнопка «Новая игра» могла перестать спрашивать
      this.showModal('achievements');
    }, 15);
    yes.container.setPosition(w / 2 - 170, y + boxH - 60);
    const no = makeButton(this, 'Отмена', 160, 40, () => this.showModal('achievements'), 15);
    no.container.setPosition(w / 2 + 10, y + boxH - 60);
    return [box, text, check.container, yes.container, no.container];
  }

  private startGame(load: boolean): void {
    Sound.click();
    this.scene.start('GameScene', { load });
  }
}

/** Ломаная с заранее посчитанной длиной. */
function makePath(points: { x: number; y: number }[]): BgPath {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Phaser.Math.Distance.BetweenPoints(points[i - 1], points[i]);
  return { points, length };
}

/** Точка на ломаной на расстоянии d от начала. */
function pointAt(path: BgPath, d: number): { x: number; y: number } {
  let left = d;
  for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i - 1];
    const b = path.points[i];
    const seg = Phaser.Math.Distance.BetweenPoints(a, b);
    if (left <= seg) return { x: a.x + ((b.x - a.x) * left) / seg, y: a.y + ((b.y - a.y) * left) / seg };
    left -= seg;
  }
  return path.points[path.points.length - 1];
}
