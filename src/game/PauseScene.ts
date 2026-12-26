// Пауза: игра и HUD приостановлены (не обновляются, но видны), фон размыт, поверх — окно
// с кнопками «Продолжить», «Настройки» (звук, громкость, управление — те же, что в главном меню),
// «Рестарт» (с подтверждением) и «Выйти в меню».

import Phaser from 'phaser';
import { COLORS, PAUSE_BLUR_STRENGTH } from './balance';
import type { GameScene } from './GameScene';
import { TUTORIAL } from './sim/Tutorial';
import { REMOTE, onRemoteKey } from './Remote';
import { Sound } from './Sound';
import { FocusNav } from './ui/FocusNav';
import { addControlsWindow, addSettingsWindow } from './ui/SettingsWindow';
import { TutorialPointer } from './ui/TutorialPointer';
import { addTooltip, makeButton, makePanel, textStyle } from './ui/widgets';
import type { Button } from './ui/widgets';

const WIDTH = 300;
const BUTTON_H = 42;

type PauseView = 'main' | 'confirm' | 'settings' | 'controls';

export class PauseScene extends Phaser.Scene {
  /** Фильтры размытия на камерах игры и HUD — снимаем их при выходе из паузы. */
  private blurs: { camera: Phaser.Cameras.Scene2D.Camera; blur: Phaser.Filters.Blur }[] = [];
  private objects: Phaser.GameObjects.GameObject[] = [];
  /** Какое окно показано: основное, вопрос «Вы уверены?», настройки или список управления. */
  private view: PauseView = 'main';
  /** Указатель обучения: «Настройки», затем «Управление» (шаг обучения «управление»). */
  private pointer!: TutorialPointer;

  constructor() {
    super('PauseScene');
  }

  private get gameScene(): GameScene {
    return this.scene.get('GameScene') as GameScene;
  }

  create(): void {
    this.view = 'main';
    this.blurBackground();
    this.pointer = new TutorialPointer(this);
    this.build();

    const kb = this.input.keyboard;
    kb?.on('keydown-P', () => this.resumeGame());
    // Esc (или «Назад» на пульте) — на шаг назад: управление → настройки → пауза → игра.
    if (REMOTE) this.setupRemote();
    else kb?.on('keydown-ESC', () => this.goBack());

    this.scale.on('resize', this.build, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.build, this);
      this.removeBlur();
    });
  }

  private goBack(): void {
    if (this.view === 'controls') this.showView('settings');
    else if (this.view !== 'main') this.showView('main');
    else this.resumeGame();
  }

  /** Пульт: стрелки и «ОК» — по кнопкам окна, «Назад» — как Esc. */
  private setupRemote(): void {
    const focus = new FocusNav(this, () => ({ x: this.scale.width / 2, y: 0 }));
    const off = onRemoteKey((key) => (key === 'back' ? this.goBack() : focus.handle(key)));
    this.events.once('shutdown', off);
  }

  /** Размываем всё, что под паузой: мир (GameScene) и интерфейс (UIScene). */
  private blurBackground(): void {
    this.blurs = [];
    for (const key of ['GameScene', 'UIScene']) {
      const camera = this.scene.get(key).cameras.main;
      const blur = camera.filters.internal.addBlur(1, 2, 2, PAUSE_BLUR_STRENGTH);
      this.blurs.push({ camera, blur });
    }
  }

  private removeBlur(): void {
    for (const { camera, blur } of this.blurs) camera.filters.internal.remove(blur);
    this.blurs = [];
  }

  /** Строит окно заново: при открытии, при смене размера экрана и при переходе к вопросу «Вы уверены?». */
  private build(): void {
    for (const o of this.objects) o.destroy();
    this.objects = [];
    const w = this.scale.width;
    const h = this.scale.height;
    this.cameras.main.setSize(w, h);

    // Лёгкое затемнение поверх размытого фона; ловит клики, чтобы под ним ничего не нажималось.
    this.objects.push(this.add.rectangle(0, 0, w, h, 0x05070a, 0.45).setOrigin(0, 0).setInteractive());
    this.pointer.point(null);
    if (this.view === 'confirm') this.buildConfirm(w, h);
    else if (this.view === 'settings') this.buildSettings(w, h);
    else if (this.view === 'controls') this.objects.push(...addControlsWindow(this, w, h, () => this.showView('settings')));
    else this.buildMain(w, h);
  }

  /** Шаг обучения «управление»: стрелка справа от кнопки, которую нужно нажать. */
  private pointTutorial(b: Button): void {
    if (this.gameScene.world.tutorial !== TUTORIAL.controls) return;
    this.pointer.point({ x: b.container.x + b.bg.width + 4, y: b.container.y + b.bg.height / 2, dir: 3 });
  }

  private buildMain(w: number, h: number): void {
    // [надпись, действие, подсказка при наведении]
    const buttons: [string, () => void, string?][] = [
      ['Продолжить (Esc)', () => this.resumeGame()],
      ['Настройки', () => this.showView('settings'), 'Звук, громкость и управление'],
      ['Рестарт', () => this.showView('confirm')],
      ['Выйти в меню', () => this.gameScene.exitToMenu()],
    ];
    const panelH = 76 + buttons.length * (BUTTON_H + 10) + 10;
    const x = Math.round(w / 2 - WIDTH / 2);
    const y = Math.round(h / 2 - panelH / 2);

    const panel = makePanel(this, WIDTH, panelH, 0.97).setPosition(x, y).setStrokeStyle(2, COLORS.accent);
    const title = this.add.text(w / 2, y + 36, 'Пауза', textStyle(28, COLORS.accentText, true)).setOrigin(0.5);
    this.objects.push(panel, title);

    buttons.forEach(([label, onClick, tooltip], i) => {
      const b = makeButton(this, label, WIDTH - 40, BUTTON_H, onClick, 16);
      if (tooltip) addTooltip(this, b, tooltip);
      b.container.setPosition(x + 20, y + 76 + i * (BUTTON_H + 10));
      if (i === 0) b.setActive(true);
      this.objects.push(b.container);
      if (label === 'Настройки') this.pointTutorial(b);
    });
  }

  private buildConfirm(w: number, h: number): void {
    const panelH = 180;
    const x = Math.round(w / 2 - WIDTH / 2);
    const y = Math.round(h / 2 - panelH / 2);
    const panel = makePanel(this, WIDTH, panelH, 0.97).setPosition(x, y).setStrokeStyle(2, COLORS.bad);
    const text = this.add.text(w / 2, y + 50, 'Вы уверены?\nВесь прогресс будет потерян.', { ...textStyle(16), align: 'center' })
      .setOrigin(0.5);
    const yes = makeButton(this, 'Да, заново', 120, BUTTON_H, () => this.gameScene.restartGame(), 15);
    yes.container.setPosition(x + 20, y + panelH - BUTTON_H - 20);
    const no = makeButton(this, 'Отмена', 120, BUTTON_H, () => this.showView('main'), 15);
    no.container.setPosition(x + WIDTH - 140, y + panelH - BUTTON_H - 20);
    this.objects.push(panel, text, yes.container, no.container);
  }

  private buildSettings(w: number, h: number): void {
    const settings = addSettingsWindow(this, w, h, {
      onControls: () => this.showView('controls'),
      onClose: () => this.showView('main'),
      refresh: () => this.build(),
    });
    this.objects.push(...settings.objects);
    this.pointTutorial(settings.controlsButton);
  }

  update(time: number): void {
    this.pointer.update(time);
  }

  private showView(view: PauseView): void {
    this.view = view;
    Sound.click();
    // Обучение: игрок нашёл управление в настройках.
    const world = this.gameScene.world;
    if (view === 'controls' && world.tutorial === TUTORIAL.controls) world.setTutorial(TUTORIAL.demolish);
    this.build();
  }

  /** Снять паузу: убрать размытие, продолжить игру и HUD, закрыть окно. */
  private resumeGame(): void {
    this.removeBlur();
    this.scene.resume('GameScene');
    this.scene.resume('UIScene');
    this.scene.stop();
  }
}
