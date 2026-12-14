// Дерево навыков: окно на весь экран со списком улучшений, который листается колесом мыши
// или перетаскиванием (зажатая ЛКМ на пустом месте). Категории сворачиваются кликом по заголовку.
//  - Постройки: у каждого здания (и у конвейера) — скорость и количество предметов;
//  - Прокачка misc: опыт и снос препятствий;
//  - Легендарные навыки: покупаются один раз.
// У каждого улучшения полоска секций на всю ширину: купленные — оранжевые (цвет акцента игры), остальные — тёмные.
// Список листается с инерцией: после перетаскивания он ещё немного едет и плавно останавливается.

import Phaser from 'phaser';
import { BUILDINGS, COLORS } from '../balance';
import { beltTexture } from '../BootScene';
import {
  LEGENDARY, canBuyUpgrade, isUnlocked, upgradeCost, upgradeLevel, upgradeMax, upgradeTitle, upgradeValueText,
} from '../sim/Progression';
import { MACHINE_TYPES } from '../sim/types';
import type { MachineType } from '../sim/types';
import type { World } from '../sim/World';
import { makeButton, makePanel, popIn, popOut, textStyle } from './widgets';

const MARGIN = 24;
const HEADER_H = 64;
const PAD = 20;
const CATEGORY_H = 36;
const IMAGE = 68;
const ROW_H = 36;
const BAR_H = 18;
const SECTION_GAP = 3;
const LEGEND_H = 118;
const WHEEL_STEP = 0.6;
const DEPTH = 50;
/** Инерция прокрутки: затухание скорости за кадр (60 к/с) и скорость, ниже которой список останавливается, px/мс. */
const SCROLL_FRICTION = 0.92;
const SCROLL_MIN_SPEED = 0.02;
/** Если перед отпусканием кнопки мышь стояла дольше этого (мс), список не «бросается». */
const FLING_MAX_PAUSE = 80;

/** Цвета — из палитры остального интерфейса. */
const COLOR_BOUGHT = COLORS.accent;
const COLOR_LEFT = 0x2c323d;
/** Следующая секция, которую можно купить прямо сейчас. */
const COLOR_NEXT = 0x5a4420;
const COLOR_CATEGORY = 0x222731;
const COLOR_CARD = 0x1d212a;
const TEXT_TITLE = COLORS.text;
const TEXT_COST = COLORS.accentText;

type CategoryId = 'buildings' | 'misc' | 'legendary';

/** Строка дерева: здание (или конвейер) и два его улучшения. */
interface BuildingBlock {
  name: string;
  image: string;
  imageScale: number;
  locked: string;
  upgrades: string[];
}

export class SkillTree {
  readonly container: Phaser.GameObjects.Container;
  private dim: Phaser.GameObjects.Rectangle;
  private content: Phaser.GameObjects.Container;
  private header: Phaser.GameObjects.Container;
  private headerBg: Phaser.GameObjects.Rectangle;
  private footer: Phaser.GameObjects.Rectangle;
  private topBand: Phaser.GameObjects.Rectangle;
  private points: Phaser.GameObjects.Text;
  private close: ReturnType<typeof makeButton>;
  private collapsed = new Set<CategoryId>();
  private scroll = 0;
  private contentH = 0;
  private drag: { y: number; scroll: number; lastY: number; lastTime: number } | null = null;
  /** Скорость прокрутки по инерции, px/мс (положительная — список едет вверх). */
  private velocity = 0;
  private world: World | null = null;
  /** Открыто ли окно (контейнер ещё виден, пока доигрывает анимация закрытия). */
  private open = false;

  constructor(private scene: Phaser.Scene, private onBuy: (id: string) => void, private onClose: () => void) {
    this.container = scene.add.container(0, 0).setVisible(false).setDepth(DEPTH);
    // Затемнение ловит клики (под окном ничего не строится); перетаскивание по пустому месту листает список.
    this.dim = scene.add.rectangle(0, 0, 10, 10, 0x05070a, 0.85).setOrigin(0, 0).setInteractive();
    this.dim.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (!p.leftButtonDown()) return;
      this.drag = { y: p.y, scroll: this.scroll, lastY: p.y, lastTime: performance.now() };
      this.velocity = 0;
    });
    this.content = scene.add.container(0, 0);
    // Шапка и нижняя полоса непрозрачные и поверх списка: строки, ушедшие за край, под ними не видны.
    this.headerBg = makePanel(scene, 10, HEADER_H, 1).setStrokeStyle(1, COLORS.accent);
    const title = scene.add.text(PAD, HEADER_H / 2, 'Дерево навыков', textStyle(24, COLORS.accentText, true)).setOrigin(0, 0.5);
    this.points = scene.add.text(0, HEADER_H / 2, '', textStyle(16, COLORS.text, true)).setOrigin(0, 0.5);
    this.close = makeButton(scene, '✕', 40, 36, () => this.onClose(), 18);
    this.header = scene.add.container(0, 0, [this.headerBg, title, this.points, this.close.container]);
    this.footer = scene.add.rectangle(0, 0, 10, 10, 0x05070a, 1).setOrigin(0, 0).setInteractive();
    this.topBand = scene.add.rectangle(0, 0, 10, 10, 0x05070a, 1).setOrigin(0, 0).setInteractive();
    this.container.add([this.dim, this.content, this.footer, this.topBand, this.header]);

    scene.input.on('wheel', (_p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      if (!this.visible) return;
      this.velocity = 0;
      this.scrollTo(this.scroll + dy * WHEEL_STEP);
    });
    scene.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!this.drag) return;
      if (!p.leftButtonDown()) {
        this.drag = null;
        return;
      }
      // Скорость пальца/мыши сглаживаем: по ней список «бросается» после отпускания.
      const now = performance.now();
      const speed = (this.drag.lastY - p.y) / Math.max(1, now - this.drag.lastTime);
      this.velocity = this.velocity * 0.6 + speed * 0.4;
      this.drag.lastY = p.y;
      this.drag.lastTime = now;
      this.scrollTo(this.drag.scroll - (p.y - this.drag.y));
    });
    scene.input.on('pointerup', () => {
      if (this.drag && performance.now() - this.drag.lastTime > FLING_MAX_PAUSE) this.velocity = 0;
      this.drag = null;
    });
  }

  get visible(): boolean {
    return this.open;
  }

  show(world: World): void {
    this.world = world;
    this.open = true;
    this.velocity = 0;
    this.rebuild();
    popIn(this.scene, this.container, 0);
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    this.drag = null;
    this.velocity = 0;
    popOut(this.scene, this.container, 0);
  }

  /** Каждый кадр: прокрутка по инерции после перетаскивания. */
  update(delta: number): void {
    if (!this.open || this.drag || this.velocity === 0) return;
    const before = this.scroll;
    this.scrollTo(this.scroll + this.velocity * delta);
    this.velocity *= Math.pow(SCROLL_FRICTION, delta / (1000 / 60));
    // Упёрлись в край или почти остановились — стоп.
    if (this.scroll === before || Math.abs(this.velocity) < SCROLL_MIN_SPEED) this.velocity = 0;
  }

  /** Перестроить список (после покупки, сворачивания категории или смены размера экрана). */
  rebuild(): void {
    const world = this.world;
    if (!world || !this.visible) return;
    const w = this.scene.scale.width;
    const h = this.scene.scale.height;
    const panelW = w - 2 * MARGIN;

    this.dim.setSize(w, h);
    this.header.setPosition(MARGIN, MARGIN);
    this.headerBg.setSize(panelW, HEADER_H);
    this.close.container.setPosition(panelW - 52, (HEADER_H - 36) / 2);
    this.points.setText(`Очки навыков: ${world.skillPoints}`).setX(panelW - 72 - this.points.width);
    this.footer.setPosition(0, h - MARGIN).setSize(w, MARGIN);
    this.topBand.setSize(w, MARGIN);

    this.content.removeAll(true);
    const width = panelW - 2 * PAD;
    let y = 0;
    y = this.addCategory('buildings', 'Постройки', y, width, (top) => this.addBuildings(world, top, width));
    y = this.addCategory('misc', 'Прокачка misc', y, width, (top) => this.addRows(world, ['xp', 'demolish'], top, 0, width));
    y = this.addCategory('legendary', 'Легендарные навыки', y, width, (top) => this.addLegendary(world, top, width));
    this.contentH = y;
    this.scrollTo(this.scroll);
  }

  private viewHeight(): number {
    return this.scene.scale.height - 2 * MARGIN - HEADER_H - 12;
  }

  private scrollTo(value: number): void {
    const max = Math.max(0, this.contentH - this.viewHeight());
    this.scroll = Phaser.Math.Clamp(value, 0, max);
    this.content.setPosition(MARGIN + PAD, MARGIN + HEADER_H + 12 - this.scroll);
  }

  /** Заголовок категории (клик сворачивает) и, если она развёрнута, её содержимое. */
  private addCategory(id: CategoryId, title: string, y: number, width: number, fill: (top: number) => number): number {
    const s = this.scene;
    const open = !this.collapsed.has(id);
    const bar = s.add.rectangle(0, y, width, CATEGORY_H, COLOR_CATEGORY).setOrigin(0, 0).setInteractive({ useHandCursor: true });
    bar.setStrokeStyle(1, COLORS.accent).setRounded(6);
    bar.on('pointerover', () => bar.setFillStyle(0x2c3240));
    bar.on('pointerout', () => bar.setFillStyle(COLOR_CATEGORY));
    bar.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (!p.leftButtonDown()) return;
      if (open) this.collapsed.add(id);
      else this.collapsed.delete(id);
      this.rebuild();
    });
    const label = s.add.text(width / 2, y + CATEGORY_H / 2, `${title}  ${open ? '▲' : '▼'}`, textStyle(15, COLORS.accentText, true)).setOrigin(0.5);
    this.content.add([bar, label]);
    y += CATEGORY_H + 10;
    return open ? fill(y) + 8 : y;
  }

  private addBuildings(world: World, y: number, width: number): number {
    const blocks: BuildingBlock[] = MACHINE_TYPES.map((t: MachineType) => ({
      name: BUILDINGS[t].name,
      image: `bld_${t}`,
      imageScale: (IMAGE - 8) / (BUILDINGS[t].size * 32),
      locked: isUnlocked(world, t) ? '' : `Откроется на уровне ${BUILDINGS[t].unlockLevel}`,
      upgrades: [`speed:${t}`, `output:${t}`],
    }));
    blocks.push({ name: 'Конвейер', image: beltTexture('straight', 0, 0), imageScale: 1.8, locked: '', upgrades: ['beltSpeed', 'beltCapacity'] });

    for (const b of blocks) {
      const s = this.scene;
      const name = s.add.text(0, y, b.locked ? `${b.name} · ${b.locked}` : b.name, textStyle(14, COLORS.accentText, true));
      const box = s.add.rectangle(0, y + 20, IMAGE, IMAGE, COLOR_CARD).setOrigin(0, 0).setStrokeStyle(1, COLORS.panelBorder);
      box.setRounded(6);
      const img = s.add.image(IMAGE / 2, y + 20 + IMAGE / 2, b.image).setScale(b.imageScale);
      this.content.add([name, box, img]);
      if (b.locked) for (const o of [name, box, img]) o.setAlpha(0.45);
      this.addRows(world, b.upgrades, y + 20, IMAGE + 14, width, b.locked !== '');
      y += 20 + Math.max(IMAGE, b.upgrades.length * ROW_H) + 12;
    }
    return y;
  }

  /** Строки улучшений: название, текущее значение, цена, кнопка «Купить» и полоска секций до правого края. */
  private addRows(world: World, ids: string[], y: number, x: number, width: number, locked = false): number {
    const s = this.scene;
    for (const id of ids) {
      const level = upgradeLevel(world, id);
      const max = upgradeMax(id);
      const check = canBuyUpgrade(world, id);
      const title = s.add.text(x, y, upgradeTitle(id), textStyle(13, TEXT_TITLE, true));
      const value = s.add.text(x, y + 17, upgradeValueText(world, id), textStyle(12, COLORS.textDim));
      const cost = s.add.text(x + 112, y + 17, `${upgradeCost(id)} оч.`, textStyle(12, TEXT_COST, true));
      const label = level >= max ? 'Максимум' : 'Купить';
      const buy = makeButton(s, label, 84, 26, () => this.onBuy(id), 13);
      buy.container.setPosition(x + 160, y + 3);
      buy.setEnabled(check.ok);
      this.content.add([title, value, cost, buy.container]);

      const barX = x + 260;
      const barW = width - barX;
      const section = (barW - (max - 1) * SECTION_GAP) / max;
      for (let i = 0; i < max; i++) {
        const color = i < level ? COLOR_BOUGHT : i === level && check.ok ? COLOR_NEXT : COLOR_LEFT;
        const r = s.add.rectangle(barX + i * (section + SECTION_GAP), y + (ROW_H - BAR_H) / 2 - 2, section, BAR_H, color)
          .setOrigin(0, 0);
        r.setRounded(Math.min(4, section / 2));
        this.content.add(r);
        if (locked) r.setAlpha(0.45);
      }
      if (locked) for (const o of [title, value, cost]) o.setAlpha(0.45);
      y += ROW_H;
    }
    return y;
  }

  /** Легендарные навыки — карточки в ряд: название, описание, цена и кнопка. */
  private addLegendary(world: World, y: number, width: number): number {
    const s = this.scene;
    const gap = 12;
    const cardW = (width - (LEGENDARY.length - 1) * gap) / LEGENDARY.length;
    LEGENDARY.forEach((l, i) => {
      const id = `legend:${l.id}`;
      const x = i * (cardW + gap);
      const owned = upgradeLevel(world, id) > 0;
      const bg = s.add.rectangle(x, y, cardW, LEGEND_H, COLOR_CARD).setOrigin(0, 0).setStrokeStyle(2, owned ? COLORS.accent : COLORS.panelBorder);
      bg.setRounded(8);
      const title = s.add.text(x + 14, y + 10, l.title, textStyle(15, COLORS.accentText, true));
      const text = s.add.text(x + 14, y + 34, l.text, { ...textStyle(12, COLORS.text), wordWrap: { width: cardW - 28 } });
      const cost = s.add.text(x + cardW - 120, y + LEGEND_H - 30, `${upgradeCost(id)} оч.`, textStyle(13, TEXT_COST, true)).setOrigin(1, 0);
      const buy = makeButton(s, owned ? 'Куплено' : 'Купить', 96, 28, () => this.onBuy(id), 13);
      buy.container.setPosition(x + cardW - 110, y + LEGEND_H - 36);
      buy.setEnabled(canBuyUpgrade(world, id).ok);
      if (owned) buy.setActive(true);
      this.content.add([bg, title, text, cost, buy.container]);
    });
    return y + LEGEND_H;
  }
}
