// Пауза: игра и HUD приостановлены (не обновляются, но видны), фон размыт, поверх — окно
// с кнопками «Продолжить», «Звук», «Управление» (список всех клавиш), «Рестарт» (с подтверждением) и «Выйти в меню».

import Phaser from 'phaser';
import { COLORS, PAUSE_BLUR_STRENGTH } from './balance';
import type { GameScene } from './GameScene';
import { TUTORIAL } from './sim/Tutorial';
import { isSoundOn, Sound, toggleSound } from './Sound';
import { TutorialPointer } from './ui/TutorialPointer';
import { addTooltip, makeButton, makePanel, textStyle } from './ui/widgets';

const WIDTH = 300;
const BUTTON_H = 42;
const CONTROLS_W = 560;

/** Все клавиши и действия мыши: [что нажать, что делает]. */
const CONTROLS: [string, string][] = [
  ['ЛКМ', 'Поставить постройку, протянуть конвейер (зажать и тянуть), выбрать здание'],
  ['ПКМ (зажать)', 'Двигать камеру'],
  ['Колесо мыши', 'Приближение и отдаление'],
  ['WASD / стрелки', 'Двигать камеру'],
  ['B или Tab', 'Меню построек'],
  ['Q', 'Режим конвейера'],
  ['E', 'Режим удаления'],
  ['R', 'Повернуть постройку (в обычном режиме — ленту под курсором)'],
  ['U', 'Дерево навыков (улучшения)'],
  ['J', 'Справочник рецептов'],
  ['P', 'Пауза'],
  ['Esc', 'Закрыть окно → выйти из режима → пауза'],
  ['F1', 'Отладочная панель'],
];

export class PauseScene extends Phaser.Scene {
  /** Фильтры размытия на камерах игры и HUD — снимаем их при выходе из паузы. */
  private blurs: { camera: Phaser.Cameras.Scene2D.Camera; blur: Phaser.Filters.Blur }[] = [];
  private objects: Phaser.GameObjects.GameObject[] = [];
  /** Какое окно показано: основное, вопрос «Вы уверены?» или список управления. */
  private view: 'main' | 'confirm' | 'controls' = 'main';
  /** Указатель обучения на кнопку «Управление» (шаг обучения «управление»). */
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
    kb?.on('keydown-ESC', () => {
      if (this.view !== 'main') this.showView('main');
      else this.resumeGame();
    });

    this.scale.on('resize', this.build, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.build, this);
      this.removeBlur();
    });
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
    else if (this.view === 'controls') this.buildControls(w, h);
    else this.buildMain(w, h);
  }

  private buildMain(w: number, h: number): void {
    // [надпись, действие, подсказка при наведении]
    const buttons: [string, () => void, string?][] = [
      ['Продолжить (Esc)', () => this.resumeGame()],
      [soundLabel(), () => this.toggleSoundButton()],
      ['Управление', () => this.showView('controls'), 'Все клавиши и действия мыши'],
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
      // Обучение: стрелка справа показывает на «Управление».
      if (label === 'Управление' && this.gameScene.world.tutorial === TUTORIAL.controls) {
        this.pointer.point({ x: b.container.x + b.bg.width + 4, y: b.container.y + BUTTON_H / 2, dir: 3 });
      }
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

  /** Список управления: клавиша слева, действие справа. */
  private buildControls(w: number, h: number): void {
    const rowH = 28;
    const panelH = 76 + CONTROLS.length * rowH + BUTTON_H + 30;
    const x = Math.round(w / 2 - CONTROLS_W / 2);
    const y = Math.round(h / 2 - panelH / 2);
    const panel = makePanel(this, CONTROLS_W, panelH, 0.97).setPosition(x, y).setStrokeStyle(2, COLORS.accent);
    const title = this.add.text(w / 2, y + 36, 'Управление', textStyle(26, COLORS.accentText, true)).setOrigin(0.5);
    this.objects.push(panel, title);
    CONTROLS.forEach(([key, action], i) => {
      const ry = y + 70 + i * rowH;
      this.objects.push(
        this.add.text(x + 24, ry, key, textStyle(15, COLORS.accentText, true)),
        this.add.text(x + 180, ry, action, { ...textStyle(14, COLORS.text), wordWrap: { width: CONTROLS_W - 200 } }),
      );
    });
    const back = makeButton(this, 'Назад (Esc)', 160, BUTTON_H, () => this.showView('main'), 15);
    back.container.setPosition(Math.round(w / 2 - 80), y + panelH - BUTTON_H - 16);
    this.objects.push(back.container);
  }

  update(time: number): void {
    this.pointer.update(time);
  }

  private showView(view: 'main' | 'confirm' | 'controls'): void {
    this.view = view;
    Sound.click();
    // Обучение: игрок нашёл управление в меню паузы.
    const world = this.gameScene.world;
    if (view === 'controls' && world.tutorial === TUTORIAL.controls) world.setTutorial(TUTORIAL.demolish);
    this.build();
  }

  private toggleSoundButton(): void {
    toggleSound();
    Sound.click();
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

function soundLabel(): string {
  return isSoundOn() ? 'Звук: вкл' : 'Звук: выкл';
}
