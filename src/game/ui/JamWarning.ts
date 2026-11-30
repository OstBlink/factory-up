// Предупреждение о заторе: красная рамка вокруг ленты, которая стоит у здания, и плашка с причиной.
// Крестик скрывает предупреждение навсегда (запоминается в localStorage, как настройка звука).

import Phaser from 'phaser';
import { BUILDINGS, COLORS } from '../balance';
import { findJam } from '../sim/Jams';
import type { Jam } from '../sim/Jams';
import type { World } from '../sim/World';
import { makeButton, makePanel, textStyle } from './widgets';

const HIDDEN_KEY = 'factory-jam-warning-hidden';
const PANEL_W = 330;
const PAD = 12;
const CLOSE_SIZE = 26;
/** Расстояние от плашки до клетки с затором, px экрана. */
const GAP = 18;
/** Минимальный отступ плашки от края экрана, px. */
const EDGE = 8;
const DEPTH = 30;

/** Клетка карты на экране: левый верхний угол и размер (зависит от зума). */
export interface ScreenCell {
  x: number;
  y: number;
  size: number;
}

export class JamWarning {
  private marker: Phaser.GameObjects.Rectangle;
  private line: Phaser.GameObjects.Graphics;
  private panel: Phaser.GameObjects.Container;
  private bg: Phaser.GameObjects.Rectangle;
  private title: Phaser.GameObjects.Text;
  private body: Phaser.GameObjects.Text;
  /** Лента, о которой сейчас предупреждаем (null — окна нет). */
  private shownId: number | null = null;
  private textKey = '';
  private dismissed = readDismissed();

  constructor(private scene: Phaser.Scene) {
    this.marker = scene.add.rectangle(0, 0, 10, 10).setOrigin(0, 0).setStrokeStyle(3, COLORS.bad).setDepth(DEPTH);
    scene.tweens.add({ targets: this.marker, alpha: 0.3, duration: 500, yoyo: true, repeat: -1 });
    this.line = scene.add.graphics().setDepth(DEPTH);

    this.bg = makePanel(scene, PANEL_W, 80).setStrokeStyle(2, COLORS.bad);
    this.title = scene.add.text(PAD, PAD, '', { ...textStyle(15, '#ffb3b3', true), wordWrap: { width: PANEL_W - 2 * PAD - CLOSE_SIZE } });
    this.body = scene.add.text(PAD, 0, '', { ...textStyle(13, COLORS.text), wordWrap: { width: PANEL_W - 2 * PAD } });
    const close = makeButton(scene, '✕', CLOSE_SIZE, 24, () => this.dismiss(), 13);
    close.container.setPosition(PANEL_W - CLOSE_SIZE - 8, 8);
    this.panel = scene.add.container(0, 0, [this.bg, this.title, this.body, close.container]).setDepth(DEPTH);
    this.setVisible(false);
  }

  /** Каждый кадр: найти затор и поставить плашку над ним. toScreen переводит клетку карты в экран. */
  update(world: World, toScreen: (x: number, y: number) => ScreenCell): void {
    const jam = this.dismissed ? null : findJam(world, this.shownId);
    this.shownId = jam?.beltId ?? null;
    this.setVisible(jam !== null);
    if (!jam) return;
    this.setText(jam);
    this.place(toScreen(jam.x, jam.y));
  }

  private setText(jam: Jam): void {
    const key = `${jam.reason}|${jam.machine}`;
    if (key === this.textKey) return;
    this.textKey = key;
    const name = BUILDINGS[jam.machine].name;
    if (jam.reason === 'slow') {
      this.title.setText('Затор: здание не успевает');
      this.body.setText(`«${name}» работает медленнее, чем лента подвозит ресурсы. `
        + 'Поставь ещё одно такое же здание и раздели поток.');
    } else {
      this.title.setText('Затор: неправильный вход');
      this.body.setText(`Лента подведена к выходу здания «${name}» (оранжевая стрелка), а не ко входу. `
        + 'Подведи её к зелёной стрелке.');
    }
    this.body.setY(this.title.y + this.title.height + 6);
    this.bg.setSize(PANEL_W, this.body.y + this.body.height + PAD);
  }

  /** Плашка над клеткой (если сверху не влезает — под ней), линия от плашки к рамке. */
  private place(cell: ScreenCell): void {
    const w = this.scene.scale.width;
    const h = this.scene.scale.height;
    const panelH = this.bg.height;
    this.marker.setPosition(cell.x, cell.y).setSize(cell.size, cell.size);

    const cx = cell.x + cell.size / 2;
    const px = Phaser.Math.Clamp(cx - PANEL_W / 2, EDGE, w - PANEL_W - EDGE);
    const above = cell.y - GAP - panelH >= EDGE;
    const py = Phaser.Math.Clamp(above ? cell.y - GAP - panelH : cell.y + cell.size + GAP, EDGE, h - panelH - EDGE);
    this.panel.setPosition(px, py);

    const lx = Phaser.Math.Clamp(cx, px + PAD, px + PANEL_W - PAD);
    this.line.clear().lineStyle(2, COLORS.bad, 0.9)
      .lineBetween(lx, above ? py + panelH : py, cx, above ? cell.y : cell.y + cell.size);
  }

  private setVisible(visible: boolean): void {
    this.marker.setVisible(visible);
    this.line.setVisible(visible);
    this.panel.setVisible(visible);
  }

  /** Крестик: больше не показывать никогда. */
  private dismiss(): void {
    this.dismissed = true;
    this.setVisible(false);
    try {
      localStorage.setItem(HIDDEN_KEY, '1');
    } catch {
      // нет доступа к хранилищу — скрываем только до перезагрузки
    }
  }
}

function readDismissed(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}
