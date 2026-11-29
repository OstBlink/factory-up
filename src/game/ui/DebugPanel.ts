// Отладочная панель (F1): FPS, время кадра, сколько объектов живёт в сценах, память JS
// и последние события телеметрии. Обновляется раз в DEBUG_PANEL_INTERVAL мс. Логику игры не меняет.

import Phaser from 'phaser';
import { COLORS, DEBUG_PANEL_INTERVAL } from '../balance';
import { forEachMovingItem } from '../sim/World';
import type { World } from '../sim/World';
import { recentEvents } from '../Telemetry';
import { makePanel, textStyle } from './widgets';

/** Сколько последних событий телеметрии показывать. */
const EVENTS_SHOWN = 6;
const WIDTH = 420;

/** Память JS есть не во всех браузерах (только в Chromium). */
type PerformanceWithMemory = Performance & { memory?: { usedJSHeapSize: number } };

export class DebugPanel {
  readonly container: Phaser.GameObjects.Container;
  private bg: Phaser.GameObjects.Rectangle;
  private text: Phaser.GameObjects.Text;
  private elapsed = DEBUG_PANEL_INTERVAL;

  constructor(private scene: Phaser.Scene) {
    this.container = scene.add.container(0, 0).setVisible(false);
    this.bg = makePanel(scene, WIDTH, 100, 0.92);
    this.text = scene.add.text(12, 10, '', {
      ...textStyle(12, COLORS.text), fontFamily: 'Consolas, monospace', wordWrap: { width: WIDTH - 24, useAdvancedWrap: true },
    });
    this.container.add([this.bg, this.text]);
  }

  get visible(): boolean {
    return this.container.visible;
  }

  toggle(): void {
    this.container.setVisible(!this.visible);
    this.elapsed = DEBUG_PANEL_INTERVAL; // сразу обновить
  }

  /** Вызывать каждый кадр из UIScene. gameScene — сцена мира, в ней живут почти все объекты. */
  update(delta: number, gameScene: Phaser.Scene, world: World): void {
    if (!this.visible) return;
    this.elapsed += delta;
    if (this.elapsed < DEBUG_PANEL_INTERVAL) return;
    this.elapsed = 0;

    const loop = this.scene.game.loop;
    let items = 0;
    forEachMovingItem(world, () => items++);
    const memory = (performance as PerformanceWithMemory).memory;
    const lines = [
      `FPS ............ ${Math.round(loop.actualFps)}`,
      `кадр ........... ${loop.delta.toFixed(1)} мс`,
      `объектов мира .. ${gameScene.children.length}`,
      `объектов HUD ... ${this.scene.children.length}`,
      `твинов ......... ${gameScene.tweens.getTweens().length + this.scene.tweens.getTweens().length}`,
      `построек ....... ${world.entities.size}`,
      `предметов ...... ${items}`,
      `память JS ...... ${memory ? `${Math.round(memory.usedJSHeapSize / 1048576)} МБ` : 'нет данных'}`,
      '',
      'События телеметрии:',
      ...recentEvents().slice(-EVENTS_SHOWN).map((r) => `${r.t.toFixed(0).padStart(5)}с ${r.event} ${JSON.stringify(r.params)}`),
    ];
    this.text.setText(lines.join('\n'));
    this.bg.setSize(WIDTH, this.text.height + 20);
    this.layout(this.scene.scale.height);
  }

  /** Левый нижний угол — там нет другого интерфейса. */
  layout(screenH: number): void {
    this.container.setPosition(12, screenH - this.bg.height - 12);
  }
}
