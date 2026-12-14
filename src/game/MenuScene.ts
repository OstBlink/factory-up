// Стартовый экран: название, «Продолжить» (если есть сохранение), «Новая игра» с подтверждением
// и «Настройки» (звук, громкость, управление). На фоне — небольшая «фабрика»: четыре цветные ленты
// и две вертикальные дорожки, которые пересекают их по мостам, делятся сплиттером и вливаются объединителями.

import Phaser from 'phaser';
import { CELL, COLORS, ITEMS } from './balance';
import { beltTexture } from './BootScene';
import { clearSave, hasSave } from './sim/Save';
import type { Dir, ItemId } from './sim/types';
import { getVolume, isSoundOn, setVolume, Sound, toggleSound } from './Sound';
import { startSession } from './Telemetry';
import { CONTROLS, CONTROLS_ROW_H, addControlsList } from './ui/ControlsList';
import { makeButton, makePanel, makeSlider, textStyle } from './ui/widgets';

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

// --- Настройки ---------------------------------------------------------------
const SETTINGS_W = 360;
const CONTROLS_W = 560;
const BUTTON_H = 42;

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

type ModalView = 'settings' | 'controls';

export class MenuScene extends Phaser.Scene {
  private bg: Phaser.GameObjects.GameObject[] = [];
  private ui: Phaser.GameObjects.GameObject[] = [];
  private modal: Phaser.GameObjects.GameObject[] = [];
  private emitters: BgEmitter[] = [];
  private items: BgItem[] = [];
  /** Открытое окно настроек (или null). */
  private view: ModalView | null = null;

  constructor() {
    super('MenuScene');
  }

  create(): void {
    startSession(hasSave()); // срабатывает один раз за загрузку страницы
    this.view = null;
    this.cameras.main.setBackgroundColor(COLORS.mapBg);
    this.build();
    this.scale.on('resize', this.build, this);
    this.input.keyboard?.on('keydown-ESC', () => this.showModal(this.view === 'controls' ? 'settings' : null));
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
    const touchOnly = isTouchOnly();
    const buttonsCount = saved ? 3 : 2;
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
    addButton('Новая игра', () => (saved ? this.confirmNewGame() : this.startGame(false)), !saved);
    addButton('Настройки', () => this.showModal('settings'), false);

    // На сенсорном экране честно говорим, что игра рассчитана на мышь и клавиатуру.
    if (touchOnly) {
      const warn = this.add.text(cx, y + 20, TOUCH_WARNING,
        { ...textStyle(13, COLORS.accentText, true), align: 'center', wordWrap: { width: panelW - 32 } }).setOrigin(0.5);
      this.ui.push(warn);
    }
  }

  /** «Новая игра» при наличии сохранения: спрашиваем подтверждение. */
  private confirmNewGame(): void {
    const w = this.scale.width;
    const h = this.scale.height;
    const items: Phaser.GameObjects.GameObject[] = [];
    const dim = this.add.rectangle(0, 0, w, h, 0x05070a, 0.75).setOrigin(0, 0).setInteractive();
    const box = makePanel(this, 380, 160, 1).setPosition(w / 2 - 190, h / 2 - 80).setStrokeStyle(2, COLORS.accent);
    const text = this.add.text(w / 2, h / 2 - 40, 'Начать заново?\nТекущий прогресс будет потерян.', { ...textStyle(16), align: 'center' }).setOrigin(0.5);
    const close = () => items.forEach((o) => o.destroy());
    const yes = makeButton(this, 'Да, заново', 150, 40, () => {
      close();
      clearSave();
      this.startGame(false);
    }, 15);
    yes.container.setPosition(w / 2 - 160, h / 2 + 18);
    const no = makeButton(this, 'Отмена', 150, 40, close, 15);
    no.container.setPosition(w / 2 + 10, h / 2 + 18);
    items.push(dim, box, text, yes.container, no.container);
    this.ui.push(...items);
  }

  // ---------------------------------------------------------------------------
  // Настройки
  // ---------------------------------------------------------------------------

  /** Показать окно настроек, список управления или закрыть окно (null). */
  private showModal(view: ModalView | null): void {
    if (view !== this.view) Sound.click();
    this.view = view;
    for (const o of this.modal) o.destroy();
    this.modal = [];
    if (!view) return;
    const w = this.scale.width;
    const h = this.scale.height;
    // Затемнение ловит клики, чтобы под окном ничего не нажималось.
    this.modal.push(this.add.rectangle(0, 0, w, h, 0x05070a, 0.75).setOrigin(0, 0).setInteractive().setDepth(10));
    if (view === 'settings') this.buildSettings(w, h);
    else this.buildControls(w, h);
    for (const o of this.modal) (o as unknown as Phaser.GameObjects.Components.Depth).setDepth(10);
  }

  private buildSettings(w: number, h: number): void {
    const panelH = 300;
    const x = Math.round(w / 2 - SETTINGS_W / 2);
    const y = Math.round(h / 2 - panelH / 2);
    const bw = SETTINGS_W - 40;
    const panel = makePanel(this, SETTINGS_W, panelH, 0.98).setPosition(x, y).setStrokeStyle(2, COLORS.accent);
    const title = this.add.text(w / 2, y + 34, 'Настройки', textStyle(26, COLORS.accentText, true)).setOrigin(0.5);

    const sound = makeButton(this, isSoundOn() ? 'Звук: вкл' : 'Звук: выкл', bw, BUTTON_H, () => {
      toggleSound();
      this.showModal('settings');
    }, 16);
    sound.container.setPosition(x + 20, y + 66);
    sound.setActive(isSoundOn());

    const volumeLabel = this.add.text(x + 20, y + 124, 'Громкость звуков', textStyle(15, COLORS.text, true));
    const percent = (v: number) => `${Math.round(v * 100)}%`;
    const volumeValue = this.add.text(x + SETTINGS_W - 20, y + 124, percent(getVolume()), textStyle(15, COLORS.accentText, true)).setOrigin(1, 0);
    const slider = makeSlider(this, bw - 20, getVolume(), (v) => {
      setVolume(v);
      volumeValue.setText(percent(v));
    }, () => Sound.click()); // после отпускания — пробный звук на новой громкости
    slider.setPosition(x + 30, y + 162);
    if (!isSoundOn()) for (const o of [volumeLabel, volumeValue, slider]) o.setAlpha(0.45);

    const controls = makeButton(this, 'Управление', bw, BUTTON_H, () => this.showModal('controls'), 16);
    controls.container.setPosition(x + 20, y + 190);
    const close = makeButton(this, 'Закрыть (Esc)', bw, BUTTON_H, () => this.showModal(null), 16);
    close.container.setPosition(x + 20, y + 242);

    this.modal.push(panel, title, sound.container, volumeLabel, volumeValue, slider, controls.container, close.container);
  }

  private buildControls(w: number, h: number): void {
    const panelH = 76 + CONTROLS.length * CONTROLS_ROW_H + BUTTON_H + 30;
    const x = Math.round(w / 2 - CONTROLS_W / 2);
    const y = Math.round(h / 2 - panelH / 2);
    const panel = makePanel(this, CONTROLS_W, panelH, 0.98).setPosition(x, y).setStrokeStyle(2, COLORS.accent);
    const title = this.add.text(w / 2, y + 36, 'Управление', textStyle(26, COLORS.accentText, true)).setOrigin(0.5);
    const back = makeButton(this, 'Назад (Esc)', 160, BUTTON_H, () => this.showModal('settings'), 15);
    back.container.setPosition(Math.round(w / 2 - 80), y + panelH - BUTTON_H - 16);
    this.modal.push(panel, title, ...addControlsList(this, x + 24, y + 70, CONTROLS_W - 44), back.container);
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
