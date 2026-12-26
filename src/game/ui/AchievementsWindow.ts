// Окно достижений: шапка с полосой «получено N / всего» и список карточек в 3 столбца.
// Список листается колесом мыши или перетаскиванием ЛКМ по пустому месту (с инерцией, как дерево навыков).
// Одно и то же окно открывается в игре (кнопка «Достижения» справа сверху) и в главном меню;
// кнопка «Сбросить» есть только в меню.

import Phaser from 'phaser';
import { COLORS } from '../balance';
import { achievements, bestTime, earnedAchievements } from '../sim/Achievements';
import { makeAchievementCard } from './AchievementCard';
import { makeButton, makePanel, popIn, popOut, textStyle } from './widgets';

const MARGIN = 24;
const MAX_W = 1080;
const HEADER_H = 64;
const COLUMNS = 3;
const GAP = 12;
const PROGRESS_W = 260;
const PROGRESS_H = 20;
const WHEEL_STEP = 0.6;
/** Инерция прокрутки — как в дереве навыков. */
const SCROLL_FRICTION = 0.92;
const SCROLL_MIN_SPEED = 0.02;
const FLING_MAX_PAUSE = 80;

export interface AchievementsWindowActions {
  onClose: () => void;
  /** Есть только в главном меню: открыть вопрос «Сбросить достижения?». */
  onReset?: () => void;
}

export class AchievementsWindow {
  readonly container: Phaser.GameObjects.Container;
  private dim: Phaser.GameObjects.Rectangle;
  private content: Phaser.GameObjects.Container;
  private header: Phaser.GameObjects.Container;
  private topBand: Phaser.GameObjects.Rectangle;
  private footer: Phaser.GameObjects.Rectangle;
  private scroll = 0;
  private contentH = 0;
  private left = 0;
  private drag: { y: number; scroll: number; lastY: number; lastTime: number } | null = null;
  private velocity = 0;
  private open = false;

  private readonly onWheel = (_p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
    if (!this.open) return;
    this.velocity = 0;
    this.scrollTo(this.scroll + dy * WHEEL_STEP);
  };

  private readonly onMove = (p: Phaser.Input.Pointer) => {
    if (!this.drag) return;
    if (!p.leftButtonDown()) {
      this.drag = null;
      return;
    }
    const now = performance.now();
    const speed = (this.drag.lastY - p.y) / Math.max(1, now - this.drag.lastTime);
    this.velocity = this.velocity * 0.6 + speed * 0.4;
    this.drag.lastY = p.y;
    this.drag.lastTime = now;
    this.scrollTo(this.drag.scroll - (p.y - this.drag.y));
  };

  private readonly onUp = () => {
    if (this.drag && performance.now() - this.drag.lastTime > FLING_MAX_PAUSE) this.velocity = 0;
    this.drag = null;
  };

  constructor(private scene: Phaser.Scene, private actions: AchievementsWindowActions, depth: number) {
    this.container = scene.add.container(0, 0).setVisible(false).setDepth(depth);
    // Затемнение ловит клики (под окном ничего не нажимается); перетаскивание по нему листает список.
    this.dim = scene.add.rectangle(0, 0, 10, 10, 0x05070a, 0.85).setOrigin(0, 0).setInteractive();
    this.dim.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (!p.leftButtonDown()) return;
      this.drag = { y: p.y, scroll: this.scroll, lastY: p.y, lastTime: performance.now() };
      this.velocity = 0;
    });
    this.content = scene.add.container(0, 0);
    this.header = scene.add.container(0, 0);
    this.topBand = scene.add.rectangle(0, 0, 10, 10, 0x05070a, 1).setOrigin(0, 0).setInteractive();
    this.footer = scene.add.rectangle(0, 0, 10, 10, 0x05070a, 1).setOrigin(0, 0).setInteractive();
    this.container.add([this.dim, this.content, this.footer, this.topBand, this.header]);

    scene.input.on('wheel', this.onWheel);
    scene.input.on('pointermove', this.onMove);
    scene.input.on('pointerup', this.onUp);
    this.container.once('destroy', () => {
      scene.input.off('wheel', this.onWheel);
      scene.input.off('pointermove', this.onMove);
      scene.input.off('pointerup', this.onUp);
    });
  }

  get visible(): boolean {
    return this.open;
  }

  show(animate = true): void {
    this.open = true;
    this.velocity = 0;
    this.rebuild();
    if (animate) popIn(this.scene, this.container, 0);
    else this.container.setVisible(true).setAlpha(1);
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    this.drag = null;
    this.velocity = 0;
    popOut(this.scene, this.container, 0);
  }

  destroy(): void {
    this.open = false;
    this.container.destroy();
  }

  /** Каждый кадр: прокрутка по инерции. */
  update(delta: number): void {
    if (!this.open || this.drag || this.velocity === 0) return;
    const before = this.scroll;
    this.scrollTo(this.scroll + this.velocity * delta);
    this.velocity *= Math.pow(SCROLL_FRICTION, delta / (1000 / 60));
    if (this.scroll === before || Math.abs(this.velocity) < SCROLL_MIN_SPEED) this.velocity = 0;
  }

  /** Перестроить окно (при открытии, новом достижении, смене размера экрана). */
  rebuild(): void {
    if (!this.open) return;
    const w = this.scene.scale.width;
    const h = this.scene.scale.height;
    const panelW = Math.min(MAX_W, w - 2 * MARGIN);
    this.left = Math.round(w / 2 - panelW / 2);
    this.dim.setSize(w, h);
    this.topBand.setSize(w, MARGIN);
    this.footer.setPosition(0, h - MARGIN).setSize(w, MARGIN);

    const list = achievements();
    const earned = earnedAchievements();
    this.buildHeader(panelW, earned.size, list.length);

    this.content.removeAll(true);
    const cardW = (panelW - (COLUMNS - 1) * GAP) / COLUMNS;
    let y = 0;
    for (let i = 0; i < list.length; i += COLUMNS) {
      const row = list.slice(i, i + COLUMNS).map((a) => makeAchievementCard(this.scene, a, cardW, earned.has(a.id), bestTime(a.id)));
      const rowH = Math.max(...row.map((c) => c.height));
      row.forEach((c, k) => {
        c.bg.setSize(cardW, rowH);
        c.container.setPosition(k * (cardW + GAP), y);
        this.content.add(c.container);
      });
      y += rowH + GAP;
    }
    this.contentH = y;
    this.scrollTo(this.scroll);
  }

  /** Шапка: название, полоса прогресса с числами поверх, «Сбросить» (в меню) и крестик. */
  private buildHeader(panelW: number, got: number, total: number): void {
    const s = this.scene;
    this.header.removeAll(true);
    this.header.setPosition(this.left, MARGIN);
    const bg = makePanel(s, panelW, HEADER_H, 1).setStrokeStyle(1, COLORS.accent);
    const title = s.add.text(20, HEADER_H / 2, 'Достижения', textStyle(24, COLORS.accentText, true)).setOrigin(0, 0.5);
    const px = Math.max(title.x + title.width + 24, Math.round(panelW / 2 - PROGRESS_W / 2));
    const py = (HEADER_H - PROGRESS_H) / 2;
    const track = s.add.rectangle(px, py, PROGRESS_W, PROGRESS_H, 0x000000, 0.5).setOrigin(0, 0);
    track.setRounded(PROGRESS_H / 2);
    const fill = s.add.rectangle(px, py, Math.max(PROGRESS_H, PROGRESS_W * (got / total)), PROGRESS_H, COLORS.accent).setOrigin(0, 0);
    fill.setRounded(PROGRESS_H / 2).setVisible(got > 0);
    const count = s.add.text(px + PROGRESS_W / 2, HEADER_H / 2, `${got}/${total}`, textStyle(14, COLORS.text, true)).setOrigin(0.5);
    count.setStroke('#0f1115', 4);
    const close = makeButton(s, '✕', 40, 36, () => this.actions.onClose(), 18);
    close.container.setPosition(panelW - 52, (HEADER_H - 36) / 2);
    this.header.add([bg, title, track, fill, count, close.container]);
    if (this.actions.onReset) {
      const reset = makeButton(s, 'Сбросить', 120, 36, this.actions.onReset, 15);
      reset.container.setPosition(panelW - 52 - 12 - 120, (HEADER_H - 36) / 2);
      this.header.add(reset.container);
    }
  }

  private viewHeight(): number {
    return this.scene.scale.height - 2 * MARGIN - HEADER_H - 12;
  }

  private scrollTo(value: number): void {
    const max = Math.max(0, this.contentH - this.viewHeight());
    this.scroll = Phaser.Math.Clamp(value, 0, max);
    this.content.setPosition(this.left, MARGIN + HEADER_H + 12 - this.scroll);
  }
}
