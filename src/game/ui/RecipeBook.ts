// Справочник рецептов (клавиша J): все рецепты всех зданий — что из чего делается и где.
// Закрытые здания затемнены, рецепт текущего задания базы подсвечен.

import Phaser from 'phaser';
import { BUILDINGS, COLORS, DEPOSITS, ITEMS } from '../balance';
import type { Recipe } from '../balance';
import { recipesFor } from '../sim/Buildings';
import { isUnlocked } from '../sim/Progression';
import type { ItemId, MachineType } from '../sim/types';
import type { World } from '../sim/World';
import { makeButton, makePanel, popIn, popOut, textStyle } from './widgets';

const COL_W = 380;
const PAD = 16;
const TOP = 56;
const ROW_H = 46;
const HEADER_H = 30;
const ORE_ROW_H = 26;
/** Здания по колонкам: в первой — простые цепочки, во второй — сложные. На узком экране колонка одна. */
const COLUMNS: MachineType[][] = [['drill', 'smelter', 'press', 'foundry'], ['assembler', 'fabricator']];
const NOTE = 'Плавильня и пресс сами выбирают рецепт по входящему предмету. Литейной, сборщику и конструктору '
  + 'рецепт выбирают кликом по зданию. Время — базовое, без улучшений и ускорения фазы.';
/** Затемнение строк закрытых зданий. */
const LOCKED_ALPHA = 0.45;

export class RecipeBook {
  readonly container: Phaser.GameObjects.Container;
  private content: Phaser.GameObjects.Container;
  private width = 0;
  private height = 0;
  /** Что сейчас нарисовано: уровень, предмет задания, число колонок. */
  private shownKey = '';
  /** Открыт ли справочник (контейнер ещё виден, пока доигрывает анимация закрытия). */
  private open = false;

  constructor(private scene: Phaser.Scene) {
    this.container = scene.add.container(0, 0).setVisible(false);
    this.content = scene.add.container(0, 0);
    this.container.add(this.content);
  }

  get visible(): boolean {
    return this.open;
  }

  show(world: World): void {
    this.open = true;
    this.container.setVisible(true);
    this.update(world);
    this.layout(this.scene.scale.width, this.scene.scale.height);
    popIn(this.scene, this.container, this.container.y);
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    popOut(this.scene, this.container, this.container.y);
  }

  /** Пока справочник открыт, перерисовываем его, если изменился уровень, задание или ширина экрана. */
  update(world: World): void {
    if (!this.visible) return;
    const key = `${world.level}|${world.goal.item}|${this.columns().length}`;
    if (key === this.shownKey) return;
    this.shownKey = key;
    this.rebuild(world);
  }

  layout(screenW: number, screenH: number): void {
    if (this.width === 0) return;
    // Если справочник не влезает в окно, он целиком уменьшается.
    const scale = Math.min(1, (screenW - 24) / this.width, (screenH - 24) / this.height);
    this.scene.tweens.killTweensOf(this.container);
    this.container.setVisible(this.open).setAlpha(1);
    this.container.setScale(scale).setPosition(
      Math.round((screenW - this.width * scale) / 2),
      Math.round((screenH - this.height * scale) / 2),
    );
  }

  private columns(): MachineType[][] {
    return this.scene.scale.width >= 2 * COL_W + 3 * PAD + 24 ? COLUMNS : [COLUMNS.flat()];
  }

  private rebuild(world: World): void {
    const s = this.scene;
    this.content.removeAll(true);
    const columns = this.columns();
    const parts: Phaser.GameObjects.GameObject[] = [];
    let bottom = TOP;
    columns.forEach((types, i) => {
      let y = TOP;
      for (const type of types) y = this.addSection(world, type, PAD + i * (COL_W + PAD), y, parts);
      bottom = Math.max(bottom, y);
    });
    this.width = columns.length * COL_W + (columns.length + 1) * PAD;

    const note = s.add.text(PAD, bottom + 4, NOTE, { ...textStyle(12, COLORS.textDim), wordWrap: { width: this.width - 2 * PAD } });
    this.height = note.y + note.height + PAD;

    const bg = makePanel(s, this.width, this.height, 0.98).setStrokeStyle(2, COLORS.accent);
    const title = s.add.text(PAD, 16, 'Справочник рецептов', textStyle(18, COLORS.accentText, true));
    const hint = s.add.text(PAD + title.width + 12, 20, 'J — закрыть', textStyle(12, COLORS.textDim));
    const close = makeButton(s, '✕', 28, 26, () => this.hide(), 14);
    close.container.setPosition(this.width - 42, 14);
    this.content.add([bg, title, hint, close.container, ...parts, note]);
    this.layout(s.scale.width, s.scale.height);
  }

  /** Раздел одного здания: заголовок и его рецепты. Возвращает y под разделом. */
  private addSection(world: World, type: MachineType, x: number, y: number, parts: Phaser.GameObjects.GameObject[]): number {
    const s = this.scene;
    const def = BUILDINGS[type];
    const unlocked = isUnlocked(world, type);
    const header = s.add.text(x, y + 6, def.name, textStyle(15, COLORS.accentText, true));
    const note = unlocked ? (type === 'drill' ? 'добывает руду месторождения' : '') : `откроется на уровне ${def.unlockLevel}`;
    parts.push(header, s.add.text(x + header.width + 10, y + 8, note, textStyle(12, COLORS.textDim)));
    y += HEADER_H;

    if (type === 'drill') {
      oreList().forEach((ore, i) => {
        const ox = x + (i % 2) * (COL_W / 2);
        const oy = y + Math.floor(i / 2) * ORE_ROW_H;
        parts.push(s.add.image(ox + 12, oy + 10, `item_${ore}`), s.add.text(ox + 28, oy + 2, ITEMS[ore].name, textStyle(13)));
      });
      return y + Math.ceil(oreList().length / 2) * ORE_ROW_H + 8;
    }

    for (const r of recipesFor(type)) {
      const row = this.recipeRow(r, x, y, r.output === world.goal.item);
      if (!unlocked) for (const o of row) o.setAlpha(LOCKED_ALPHA);
      parts.push(...row);
      y += ROW_H;
    }
    return y + 6;
  }

  /** Строка рецепта: иконка продукта, название, время и ингредиенты. Рецепт задания — в рамке. */
  private recipeRow(r: Recipe, x: number, y: number, isGoal: boolean): (Phaser.GameObjects.Rectangle | Phaser.GameObjects.Image | Phaser.GameObjects.Text)[] {
    const s = this.scene;
    const h = ROW_H - 6;
    const bg = s.add.rectangle(x, y, COL_W, h, isGoal ? 0x3a2c12 : 0x1d212a, 1).setOrigin(0, 0)
      .setStrokeStyle(isGoal ? 2 : 1, isGoal ? COLORS.accent : COLORS.panelBorder);
    bg.setRounded(8);
    const icon = s.add.image(x + 22, y + h / 2, `item_${r.output}`).setScale(1.4);
    const name = s.add.text(x + 44, y + 4, `${ITEMS[r.output].name} ×${r.outCount}`,
      textStyle(14, isGoal ? COLORS.accentText : COLORS.text, true));
    const time = s.add.text(x + COL_W - 10, y + 6, `${r.time} с`, textStyle(12, COLORS.textDim)).setOrigin(1, 0);
    const from = r.inputs.map((i) => `${i.count} ${ITEMS[i.item].name}`).join(' + ');
    const info = s.add.text(x + 44, y + 22, `из: ${from}`, textStyle(12, COLORS.textDim));
    return [bg, icon, name, time, info];
  }
}

/** Виды руды на карте без повторов, в порядке списка месторождений. */
function oreList(): ItemId[] {
  return [...new Set(DEPOSITS.map((d) => d.ore))];
}
