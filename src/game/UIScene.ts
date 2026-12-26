// HUD поверх игры (своя неподвижная камера): уровень и опыт, задание, кнопки режимов,
// меню построек, выбор цвета ленты, панель здания, выбор рецепта, дерево навыков, достижения, подсказки и обучение.

import Phaser from 'phaser';
import {
  BASE_Y, BELT_COLORS, COLORS, DEPOSITS, DEPOSIT_SIZE, ITEMS, OBSTACLES, PHASE2_LEVEL, REMOTE_ZOOM_STEP, TUTORIAL_DEPOSIT,
} from './balance';
import type { GameScene, Mode } from './GameScene';
import { skillPointsNeeded, xpToNext } from './sim/Progression';
import { TUTORIAL, cheapestObstacle, tutorialWaiting } from './sim/Tutorial';
import type { BuildingType, Dir, GameEvent, Machine } from './sim/types';
import type { World } from './sim/World';
import { QUICK_DELETE_HINT, QUICK_PAINT_HINT, isQuickDeleteOn, isQuickPaintOn, setQuickDeleteOn, setQuickPaintOn } from './Settings';
import { REMOTE } from './Remote';
import { Sound } from './Sound';
import { track } from './Telemetry';
import { AchievementToasts } from './ui/AchievementToasts';
import { AchievementsWindow } from './ui/AchievementsWindow';
import { BuildMenu } from './ui/BuildMenu';
import { BuildingPanel } from './ui/BuildingPanel';
import { ColorPicker } from './ui/ColorPicker';
import { DebugPanel } from './ui/DebugPanel';
import { FocusNav } from './ui/FocusNav';
import { RecipeBook } from './ui/RecipeBook';
import { RecipePicker } from './ui/RecipePicker';
import { SkillTree } from './ui/SkillTree';
import { GoalGuide } from './ui/GoalGuide';
import { JamWarning } from './ui/JamWarning';
import { TutorialPointer } from './ui/TutorialPointer';
import {
  POPUP_MS, addTooltip, formatNumber, formatTime, makeAttentionRing, makeButton, makePanel, popIn, popOut, pulseRing, stopRing, textStyle,
} from './ui/widgets';
import type { Button } from './ui/widgets';

/** Кнопки нижней панели: размер, шрифт и отступ между ними. */
const BTN_W = 154;
const BTN_H = 46;
const BTN_FONT = 17;
const BTN_GAP = 10;
/** Кнопки, всплывающие над нижней панелью (поворот, цвет, быстрое удаление). */
const POP_H = 38;
const POP_GAP = 8;

/** Тексты обучения по шагам (номер шага — TUTORIAL в sim/Tutorial.ts). */
const TUTORIAL_TEXT: Record<number, string> = {
  [TUTORIAL.drill]: 'Шаг 1: поставь бур на железное месторождение — нажми B, выбери «Бур» и кликни по подсвеченному месторождению',
  [TUTORIAL.belt]: 'Шаг 2: нажми Q и протяни конвейер от бура (оранжевая стрелка) к базе — зажми ЛКМ и тяни',
  [TUTORIAL.firstGoal]: 'Отлично! База принимает любые ресурсы — за них даётся опыт. Выполни первое задание: доставь железную руду',
  [TUTORIAL.smelter]: 'Новое задание — железные слитки. Плавильню можно поставить прямо на конвейер: нажми B, выбери «Плавильня» и наведи на ленту — она встанет в разрыв',
  [TUTORIAL.ingots]: 'Плавильня переплавляет руду в слитки, а лента везёт их дальше на базу. Выполни задание',
  [TUTORIAL.upgrades]: 'За уровни даются очки навыков. Открой «Улучшения» (U) и купи любое улучшение',
  [TUTORIAL.controls]: 'Все клавиши управления — в настройках: нажми P, открой «Настройки» и «Управление»',
  [TUTORIAL.demolish]: 'Монет хватает на снос препятствия! Кликни по скале или воде — у курсора видна цена',
  [TUTORIAL.coins]: 'Монеты дают за каждое выполненное задание: чем сложнее предмет, тем больше. Копи их на снос остальных препятствий',
};

/** Те же шаги для пульта (ТВ): вместо клавиш и мыши — кнопки HUD, рамка-курсор и «ОК». Остальные шаги — как в TUTORIAL_TEXT. */
const REMOTE_TUTORIAL_TEXT: Record<number, string> = {
  [TUTORIAL.drill]: 'Шаг 1: поставь бур на железное месторождение — выбери «Постройки» → «Бур», стрелками наведи рамку на подсвеченное месторождение и нажми ОК',
  [TUTORIAL.belt]: 'Шаг 2: «Назад» — к кнопкам внизу. Включи «Конвейер» и протяни ленту от бура (оранжевая стрелка) к базе: ОК — начало, стрелки — путь, ОК — конец',
  [TUTORIAL.smelter]: 'Новое задание — железные слитки. Плавильню можно поставить прямо на конвейер: «Постройки» → «Плавильня», наведи рамку на ленту — она встанет в разрыв',
  [TUTORIAL.upgrades]: 'За уровни даются очки навыков. Открой «Улучшения» (слева сверху) и купи любое улучшение',
  [TUTORIAL.controls]: 'Все кнопки пульта — в настройках: «Пауза» → «Настройки» → «Управление»',
  [TUTORIAL.demolish]: 'Монет хватает на снос препятствия! Наведи рамку на скалу или воду и нажми ОК — рядом видна цена',
};

/** Подпись кнопки с клавишей в скобках; с пультом клавиатуры нет — только название. */
function withKey(label: string, key: string): string {
  return REMOTE ? label : `${label} (${key})`;
}

export class UIScene extends Phaser.Scene {
  private gameScene!: GameScene;

  // Верх слева: уровень и опыт
  private levelPanel!: Phaser.GameObjects.Container;
  private levelText!: Phaser.GameObjects.Text;
  private xpText!: Phaser.GameObjects.Text;
  private xpBar!: Phaser.GameObjects.Rectangle;
  private xpShown = 0;

  // Верх по центру: задание
  private goalPanel!: Phaser.GameObjects.Container;
  private goalIcon!: Phaser.GameObjects.Image;
  private goalName!: Phaser.GameObjects.Text;
  private goalCount!: Phaser.GameObjects.Text;
  private goalBar!: Phaser.GameObjects.Rectangle;
  private goalShown = 0;

  // Кнопки нижней панели и всплывающие над ними
  private buildButton!: Button;
  private beltButton!: Button;
  private deleteButton!: Button;
  private recipeBookButton!: Button;
  private recipeBookOpen = false;
  /** Поворот следующей постройки — над «Постройки» (стройка) или над «Выбрать цвет» (конвейер). */
  private rotateButton!: Button;
  /** Цвет новых лент — над «Конвейер» в режиме конвейера. */
  private colorButton!: Button;
  /** Переключатель быстрого удаления — над «Удаление» в режиме удаления. */
  private quickDeleteButton!: Button;
  private quickPaintButton!: Button;
  // Слева под уровнем — дерево навыков; число очков в «шарике» в правом верхнем углу кнопки.
  private upgradeButton!: Button;
  private badge!: Phaser.GameObjects.Container;
  private badgeBg!: Phaser.GameObjects.Rectangle;
  private badgeText!: Phaser.GameObjects.Text;
  /** Сколько очков показано в «шарике» (перерисовываем только при изменении). */
  private pointsShown = -1;
  private pauseButton!: Button;
  /** Справа сверху, под «Пауза»: окно достижений. */
  private achievementsButton!: Button;
  /** Только с пультом: зум карты (колеса мыши нет). Справа от нижней панели. */
  private zoomButtons: Button[] = [];
  /** Фокус пульта на кнопках HUD (null — режим пульта выключен). Включает и выключает его GameScene. */
  focus: FocusNav | null = null;

  // Подсказки и уведомления
  private toast!: Phaser.GameObjects.Text;
  private notice!: Phaser.GameObjects.Text;
  private tutorialBox!: Phaser.GameObjects.Container;
  private tutorialBg!: Phaser.GameObjects.Rectangle;
  private tutorialText!: Phaser.GameObjects.Text;
  /** Пульсирующая рамка вокруг плашки обучения — чтобы на неё смотрели в первую очередь. */
  private tutorialRing!: Phaser.GameObjects.Rectangle;
  private tutorialShown = -1;
  private goalGuide!: GoalGuide;
  private jamWarning!: JamWarning;
  private pointer!: TutorialPointer;

  // Верх справа: фаза и таймер игрового времени
  private timerPanel!: Phaser.GameObjects.Container;
  private timerText!: Phaser.GameObjects.Text;
  /** Подсказка под таймером, как попасть в фазу 2 (видна только в фазе 1). */
  private phaseHint!: Phaser.GameObjects.Text;
  /** Монеты за задания (для сноса препятствий); скрыты, когда препятствий не осталось. */
  private moneyPanel!: Phaser.GameObjects.Container;
  private moneyText!: Phaser.GameObjects.Text;
  /** Подсказка у курсора: цена сноса препятствия. */
  private cursorHint!: Phaser.GameObjects.Text;
  /** Уведомления этого кадра (артефакт, снос всех препятствий) — показываются одной надписью. */
  private pendingNotice = '';

  private buildMenu!: BuildMenu;
  private colorPicker!: ColorPicker;
  private buildingPanel!: BuildingPanel;
  private recipePicker!: RecipePicker;
  private recipeBook!: RecipeBook;
  private debugPanel!: DebugPanel;
  private skillTree!: SkillTree;
  private achievementsWindow!: AchievementsWindow;
  private achievementToasts!: AchievementToasts;

  constructor() {
    super('UIScene');
  }

  private get world(): World {
    return this.gameScene.world;
  }

  create(): void {
    this.gameScene = this.scene.get('GameScene') as GameScene;
    this.tutorialShown = -1;
    this.pendingNotice = '';
    this.xpShown = 0;
    this.goalShown = 0;
    this.recipeBookOpen = false;
    this.pointsShown = -1;
    this.zoomButtons = [];
    this.world.upgradeMenuOpen = false;

    this.createLevelPanel();
    this.createGoalPanel();
    this.createButtons();
    this.createTimer();
    this.createMessages();
    this.goalGuide = new GoalGuide(this);
    this.jamWarning = new JamWarning(this);
    this.pointer = new TutorialPointer(this);

    this.buildMenu = new BuildMenu(this, (type) => this.pickBuilding(type));
    this.colorPicker = new ColorPicker(this, (color) => this.pickColor(color));
    this.buildingPanel = new BuildingPanel(this, (id) => this.openRecipePicker(id));
    this.recipePicker = new RecipePicker(this, (id, recipe) => {
      this.world.setRecipe(id, recipe);
      Sound.click();
    });
    this.recipeBook = new RecipeBook(this);
    this.recipeBook.container.setDepth(40);
    this.debugPanel = new DebugPanel(this);
    this.debugPanel.container.setDepth(80);
    this.skillTree = new SkillTree(this, (id) => this.buyUpgrade(id), () => this.closeUpgrades());
    this.achievementsWindow = new AchievementsWindow(this, { onClose: () => this.closeAchievements() }, 50);
    this.achievementToasts = new AchievementToasts(this);
    this.notice.setDepth(60);
    // Без прошлой позиции фокус встаёт на «Постройки» — с неё начинается игра.
    const b = this.buildButton;
    this.focus = REMOTE ? new FocusNav(this, () => ({ x: b.container.x + BTN_W / 2, y: b.container.y + BTN_H / 2 })) : null;

    // Сообщения от сцены игры.
    const g = this.gameScene.events;
    g.on('mode', this.onModeChanged, this);
    g.on('hint', this.showToast, this);
    g.on('select', this.onSelect, this);
    g.on('pickRecipe', this.openRecipePicker, this);
    g.on('removed', this.onRemoved, this);
    g.on('sim', this.onSimEvent, this);
    this.events.once('shutdown', () => {
      g.off('mode', this.onModeChanged, this);
      g.off('hint', this.showToast, this);
      g.off('select', this.onSelect, this);
      g.off('pickRecipe', this.openRecipePicker, this);
      g.off('removed', this.onRemoved, this);
      g.off('sim', this.onSimEvent, this);
      this.scale.off('resize', this.layout, this);
    });

    // J — справочник рецептов, F1 — отладочная панель (F1 перехватываем, чтобы браузер не открыл справку).
    this.input.keyboard?.on('keydown-J', () => this.toggleRecipeBook());
    // U — дерево навыков.
    this.input.keyboard?.on('keydown-U', () => {
      if (this.achievementsWindow.visible) return;
      if (this.skillTree.visible) this.closeUpgrades();
      else this.openUpgrades();
    });
    this.input.keyboard?.addCapture('F1');
    this.input.keyboard?.on('keydown-F1', () => this.debugPanel.toggle());

    this.scale.on('resize', this.layout, this);
    this.layout();
    this.onModeChanged(this.gameScene.mode);
  }

  // ---------------------------------------------------------------------------
  // Создание элементов
  // ---------------------------------------------------------------------------

  private createLevelPanel(): void {
    this.levelPanel = this.add.container(12, 12);
    const bg = makePanel(this, 260, 66);
    this.levelText = this.add.text(14, 10, '', textStyle(18, COLORS.accentText, true));
    const barBg = this.add.rectangle(14, 38, 232, 10, 0x000000, 0.5).setOrigin(0, 0);
    barBg.setRounded(4);
    this.xpBar = this.add.rectangle(14, 38, 232, 10, COLORS.accent).setOrigin(0, 0);
    this.xpText = this.add.text(246, 13, '', textStyle(12, COLORS.textDim)).setOrigin(1, 0);
    this.levelPanel.add([bg, this.levelText, barBg, this.xpBar, this.xpText]);
  }

  private createGoalPanel(): void {
    this.goalPanel = this.add.container(0, 12);
    const bg = makePanel(this, 360, 66).setStrokeStyle(1, COLORS.accent);
    const caption = this.add.text(56, 8, 'ЗАДАНИЕ БАЗЫ', textStyle(11, COLORS.textDim, true));
    this.goalIcon = this.add.image(30, 33, 'item_iron_ore').setScale(1.7);
    this.goalName = this.add.text(56, 22, '', textStyle(15, COLORS.text, true));
    this.goalCount = this.add.text(346, 22, '', textStyle(15, COLORS.accentText, true)).setOrigin(1, 0);
    const barBg = this.add.rectangle(56, 46, 290, 8, 0x000000, 0.5).setOrigin(0, 0);
    this.goalBar = this.add.rectangle(56, 46, 290, 8, COLORS.good).setOrigin(0, 0);
    this.goalPanel.add([bg, caption, this.goalIcon, this.goalName, this.goalCount, barBg, this.goalBar]);
  }

  private createButtons(): void {
    const gs = this.gameScene;
    this.buildButton = makeButton(this, withKey('Постройки', 'B'), BTN_W, BTN_H, () => this.toggleBuildMenu(), BTN_FONT, 'icon_build');
    this.beltButton = makeButton(this, withKey('Конвейер', 'Q'), BTN_W, BTN_H, () => gs.setMode(gs.mode === 'belt' ? 'normal' : 'belt'), BTN_FONT, 'icon_belt');
    this.deleteButton = makeButton(this, withKey('Удаление', 'E'), BTN_W, BTN_H, () => gs.setMode(gs.mode === 'delete' ? 'normal' : 'delete'), BTN_FONT, 'icon_delete');
    this.recipeBookButton = makeButton(this, withKey('Рецепты', 'J'), BTN_W, BTN_H, () => this.toggleRecipeBook(), BTN_FONT, 'icon_recipes');
    this.rotateButton = makeButton(this, withKey('Поворот', 'R'), BTN_W, POP_H, () => gs.rotate(), 15, 'icon_rotate');
    this.colorButton = makeButton(this, '', BTN_W, POP_H, () => this.toggleColorPicker(), 14);
    this.quickDeleteButton = makeButton(this, '', BTN_W + 40, POP_H, () => this.toggleQuickDelete(), 14);
    this.quickPaintButton = makeButton(this, '', BTN_W + 40, POP_H, () => this.toggleQuickPaint(), 14);
    this.pauseButton = makeButton(this, withKey('Пауза', 'P'), 130, 36, () => gs.openPause(), 14, 'icon_pause');
    this.upgradeButton = makeButton(this, withKey('Улучшения', 'U'), 180, 40, () => this.openUpgrades(), 15, 'icon_upgrade');
    this.achievementsButton = makeButton(this, 'Достижения', 130, 36, () => this.openAchievements(), 14, 'icon_trophy');
    if (REMOTE) {
      this.zoomButtons = [
        makeButton(this, '+', BTN_H, BTN_H, () => gs.zoomBy(REMOTE_ZOOM_STEP), 24),
        makeButton(this, '−', BTN_H, BTN_H, () => gs.zoomBy(1 / REMOTE_ZOOM_STEP), 24),
      ];
    }
    this.createBadge();
    this.updateColorButton();
    this.updateQuickDeleteButton();
    this.updateQuickPaintButton();

    addTooltip(this, this.buildButton, 'Меню построек: здания и логистика по категориям (B или Tab)');
    addTooltip(this, this.beltButton, 'Режим конвейера: зажми ЛКМ и тяни ленту от выхода здания к входу');
    addTooltip(this, this.deleteButton, 'Режим удаления: ЛКМ или протяжка удаляет постройки');
    addTooltip(this, this.recipeBookButton, 'Справочник: что из чего делается и в каком здании');
    addTooltip(this, this.rotateButton, 'Повернуть выход следующей постройки по часовой стрелке');
    addTooltip(this, this.colorButton, 'Цвет новых лент. Клик по ленте другого цвета перекрашивает её');
    addTooltip(this, this.quickDeleteButton, QUICK_DELETE_HINT);
    addTooltip(this, this.quickPaintButton, QUICK_PAINT_HINT);
    addTooltip(this, this.pauseButton, 'Пауза: звук, управление, рестарт и выход в меню');
    addTooltip(this, this.upgradeButton, 'Дерево навыков: очки за уровни тратятся на улучшения (U)');
    addTooltip(this, this.achievementsButton, 'Достижения: общие для всех миров, сохраняются и после новой игры');
  }

  /** «Шарик» с числом очков навыков в правом верхнем углу кнопки «Улучшения». */
  private createBadge(): void {
    this.badgeBg = this.add.rectangle(0, 0, 24, 24, COLORS.accent).setStrokeStyle(2, 0x0f1115);
    this.badgeText = this.add.text(0, 0, '0', textStyle(13, '#14161b', true)).setOrigin(0.5);
    this.badge = this.add.container(0, 0, [this.badgeBg, this.badgeText]);
  }

  /**
   * Число в «шарике»: шарик растягивается, если число в него не помещается, и сжимается обратно.
   * Когда прокачано всё и очков не осталось, шарик пропадает.
   */
  private updateBadge(points: number): void {
    this.badge.setVisible(points > 0 || skillPointsNeeded(this.world) > 0);
    if (points === this.pointsShown) return;
    if (points > this.pointsShown && this.pointsShown >= 0) {
      this.tweens.add({ targets: this.upgradeButton.container, scale: 1.08, duration: 200, yoyo: true, repeat: 2 });
    }
    this.pointsShown = points;
    this.badgeText.setText(String(points));
    const w = Math.max(24, this.badgeText.width + 12);
    this.badgeBg.setSize(w, 24).setFillStyle(points > 0 ? COLORS.accent : 0x4a505c);
    this.badgeBg.setRounded(12);
    this.badgeBg.setDisplayOrigin(w / 2, 12);
  }

  private createTimer(): void {
    this.timerPanel = this.add.container(0, 12);
    const bg = makePanel(this, 150, 34);
    this.timerText = this.add.text(75, 17, '', textStyle(14, COLORS.text, true)).setOrigin(0.5);
    this.timerPanel.add([bg, this.timerText]);

    this.phaseHint = this.add.text(0, 0, `Для перехода на фазу 2 получите ${PHASE2_LEVEL}-й уровень`,
      textStyle(13, COLORS.accentText, true)).setOrigin(1, 0);
    this.phaseHint.setStroke('#0f1115', 4);
  }

  private createMessages(): void {
    this.moneyPanel = this.add.container(0, 12);
    const moneyBg = makePanel(this, 140, 34);
    this.moneyText = this.add.text(70, 17, '', textStyle(14, '#f5d76e', true)).setOrigin(0.5);
    this.moneyPanel.add([moneyBg, this.moneyText]);
    this.cursorHint = this.add.text(0, 0, '', { ...textStyle(13, COLORS.text, true), backgroundColor: '#0b0d12', padding: { x: 8, y: 4 } })
      .setDepth(90).setVisible(false);
    this.toast = this.add.text(0, 0, '', { ...textStyle(15, '#ffd6d6', true), backgroundColor: '#2a1618', padding: { x: 12, y: 6 } })
      .setOrigin(0.5).setAlpha(0);
    this.notice = this.add.text(0, 0, '', { ...textStyle(20, COLORS.accentText, true), backgroundColor: '#171a21', padding: { x: 18, y: 10 }, align: 'center' })
      .setOrigin(0.5).setAlpha(0);

    this.tutorialBox = this.add.container(0, 0).setVisible(false);
    this.tutorialBg = makePanel(this, 400, 60, 0.97).setStrokeStyle(2, COLORS.accent);
    this.tutorialText = this.add.text(16, 12, '', { ...textStyle(15, COLORS.text, true), wordWrap: { width: 560 } });
    this.tutorialRing = makeAttentionRing(this, COLORS.accent);
    this.tutorialBox.add([this.tutorialRing, this.tutorialBg, this.tutorialText]);
  }

  // ---------------------------------------------------------------------------
  // Расположение (перестраивается при изменении размера окна)
  // ---------------------------------------------------------------------------

  private layout(): void {
    const w = this.scale.width;
    const h = this.scale.height;
    this.cameras.main.setSize(w, h);

    this.levelPanel.setPosition(12, 12);
    this.goalPanel.setPosition(Math.round(w / 2 - 180), 12);
    this.upgradeButton.container.setPosition(12, 88);
    this.badge.setPosition(12 + 180 - 4, 88 + 4);
    this.buildingPanel.layout(w);
    this.pauseButton.container.setPosition(w - 142, 12);
    this.achievementsButton.container.setPosition(w - 142, 54);
    this.timerPanel.setPosition(w - 142 - 12 - 150, 12);
    this.moneyPanel.setPosition(w - 142 - 12 - 150 - 12 - 140, 12);
    this.phaseHint.setPosition(w - 12, 98);
    this.goalGuide.layout(w);

    // Нижняя панель — по центру экрана.
    const barW = 4 * BTN_W + 3 * BTN_GAP;
    const bx = Math.round(w / 2 - barW / 2);
    const by = h - BTN_H - 12;
    const buttons = [this.buildButton, this.beltButton, this.deleteButton, this.recipeBookButton];
    buttons.forEach((b, i) => b.container.setPosition(bx + i * (BTN_W + BTN_GAP), by));
    this.zoomButtons.forEach((b, i) => b.container.setPosition(bx + barW + BTN_GAP + i * (BTN_H + BTN_GAP), by));
    this.buildMenu.layout(bx + BTN_W / 2, by);
    this.layoutPopups();

    this.toast.setPosition(w / 2, by - 3 * (POP_H + POP_GAP) - 30);
    this.notice.setPosition(w / 2, Math.round(h * 0.3));
    this.layoutTutorial();
    this.recipePicker.layout(w, h);
    this.recipeBook.layout(w, h);
    this.debugPanel.layout(h);
    this.skillTree.rebuild();
    this.achievementsWindow.rebuild();
  }

  /**
   * Всплывающие кнопки над нажатой кнопкой режима: в стройке — «Поворот» над «Постройки»;
   * в режиме конвейера — «Выбрать цвет» над «Конвейер» и «Поворот» над ней; в удалении — переключатель быстрого удаления.
   */
  private layoutPopups(): void {
    const mode = this.gameScene.mode;
    const by = this.buildButton.container.y;
    // Над кнопкой anchor на level-й «этаж», по центру относительно неё.
    const place = (b: Button, visible: boolean, anchor: Button, level: number) => {
      this.placePopup(b.container, visible, anchor.container.x + (BTN_W - b.bg.width) / 2, by - level * (POP_H + POP_GAP));
    };
    place(this.colorButton, mode === 'belt', this.beltButton, 1);
    place(this.quickPaintButton, mode === 'belt', this.beltButton, 2);
    place(this.rotateButton, mode === 'build' || mode === 'belt', mode === 'belt' ? this.beltButton : this.buildButton, mode === 'belt' ? 3 : 1);
    place(this.quickDeleteButton, mode === 'delete', this.deleteButton, 1);
    if (mode !== 'belt') this.colorPicker.hide();
  }

  /**
   * Всплывающая кнопка: появляется и прячется с анимацией (как меню построек),
   * а уже видимая — плавно переезжает на новое место (например, «Поворот» из-над «Постройки» над «Цвет»).
   */
  private placePopup(c: Phaser.GameObjects.Container, visible: boolean, x: number, y: number): void {
    const shown = c.getData('shown') === true;
    c.setData('shown', visible);
    if (visible && !shown) {
      c.setX(x);
      popIn(this, c, y);
    } else if (!visible && shown) {
      popOut(this, c, c.getData('y') as number); // уходит оттуда, где стояла
      return;
    } else if (visible) {
      this.tweens.killTweensOf(c);
      c.setAlpha(1);
      this.tweens.add({ targets: c, x, y, duration: POPUP_MS, ease: 'Cubic.easeOut' });
    } else if (!this.tweens.isTweening(c)) {
      c.setVisible(false).setPosition(x, y);
    }
    c.setData('y', y);
  }

  private layoutTutorial(): void {
    const w = this.scale.width;
    const maxW = Math.min(620, w - 24);
    this.tutorialText.setWordWrapWidth(maxW - 32);
    const boxW = Math.min(maxW, this.tutorialText.width + 32);
    const boxH = this.tutorialText.height + 24;
    this.tutorialBg.setSize(boxW, boxH);
    this.tutorialRing.setSize(boxW, boxH).setPosition(boxW / 2, boxH / 2);
    this.tutorialBox.setPosition(Math.round(w / 2 - boxW / 2), 90);
  }

  // ---------------------------------------------------------------------------
  // Покадровое обновление
  // ---------------------------------------------------------------------------

  update(_time: number, delta: number): void {
    const world = this.world;

    // Уровень и плавное заполнение полосы опыта.
    const need = xpToNext(world.level);
    this.levelText.setText(`Уровень ${world.level}`);
    this.xpText.setText(`${formatNumber(world.xp)} / ${need} опыта`);
    const xpFrac = Math.min(1, world.xp / need);
    this.xpShown = xpFrac < this.xpShown ? xpFrac : this.xpShown + (xpFrac - this.xpShown) * 0.15;
    this.xpBar.scaleX = this.xpShown;

    // Задание.
    const goal = world.goal;
    this.goalIcon.setTexture(`item_${goal.item}`);
    this.goalName.setText(ITEMS[goal.item].name);
    this.goalCount.setText(`${goal.delivered} / ${goal.amount}`);
    const goalFrac = goal.delivered / goal.amount;
    this.goalShown = goalFrac < this.goalShown ? goalFrac : this.goalShown + (goalFrac - this.goalShown) * 0.2;
    this.goalBar.scaleX = this.goalShown;

    this.updateBadge(world.skillPoints);
    if (this.pendingNotice && !this.skillTree.visible && !this.achievementsWindow.visible) {
      this.showNotice(this.pendingNotice);
      this.pendingNotice = '';
    }

    // Фаза и игровое время (на паузе не идёт — время считает сама симуляция).
    this.timerText.setText(`Фаза ${world.phase} · ${formatTime(world.playTime)}`);
    this.phaseHint.setVisible(world.phase === 1);
    this.moneyPanel.setVisible(!world.currencyRetired);
    this.moneyText.setText(`Монеты: ${world.money}`);

    this.buildMenu.update(world);
    this.buildingPanel.update(world);
    this.goalGuide.update(world, this.tutorialBox.visible);
    this.recipeBook.update(world);
    // Кнопка подсвечена, пока справочник открыт (его закрывают и крестиком, и Esc).
    if (this.recipeBookOpen !== this.recipeBook.visible) {
      this.recipeBookOpen = this.recipeBook.visible;
      this.recipeBookButton.setActive(this.recipeBookOpen);
    }
    this.skillTree.update(delta);
    this.achievementsWindow.update(delta);
    this.debugPanel.update(delta, this.gameScene, world);
    this.jamWarning.update(world, (x, y) => this.gameScene.cellToScreen(x, y));
    this.updateTutorial();
    this.updatePointer(_time);
  }

  /** Плашка обучения: текст шага; шаг, который ждёт условия (нет очков, не хватает монет), пока не виден. */
  private updateTutorial(): void {
    const step = tutorialWaiting(this.world) ? -1 : this.world.tutorial;
    if (step === this.tutorialShown) return;
    this.tutorialShown = step;
    const text = (REMOTE ? REMOTE_TUTORIAL_TEXT[step] : undefined) ?? TUTORIAL_TEXT[step];
    if (!text) {
      this.tweens.killTweensOf(this.tutorialBox);
      this.tweens.add({ targets: this.tutorialBox, alpha: 0, duration: 400, onComplete: () => this.tutorialBox.setVisible(false) });
      stopRing(this, this.tutorialRing);
      return;
    }
    this.tutorialText.setText(text);
    const color = step === TUTORIAL.firstGoal || step === TUTORIAL.coins ? COLORS.good : COLORS.accent;
    this.tutorialBg.setStrokeStyle(2, color);
    this.tutorialRing.setStrokeStyle(3, color);
    this.layoutTutorial();
    this.tweens.killTweensOf(this.tutorialBox);
    this.tutorialBox.setVisible(true).setAlpha(0);
    this.tweens.add({ targets: this.tutorialBox, alpha: 1, duration: 300 });
    pulseRing(this, this.tutorialRing, -1);
  }

  /** Указатель обучения: на кнопку или клетку карты, о которой говорит текущий шаг. */
  private updatePointer(time: number): void {
    const covered = this.skillTree.visible || this.achievementsWindow.visible;
    this.pointer.point(this.tutorialShown >= 0 && !covered ? this.pointerTarget(this.tutorialShown) : null);
    this.pointer.update(time);
  }

  private pointerTarget(step: number): { x: number; y: number; dir: Dir } | null {
    const top = (b: Button) => ({ x: b.container.x + b.bg.width / 2, y: b.container.y, dir: 2 as Dir });
    const cell = (x: number, y: number) => {
      const c = this.gameScene.cellToScreen(x, y);
      return { x: c.x + c.size / 2, y: c.y, dir: 2 as Dir };
    };
    if (step === TUTORIAL.drill) return top(this.buildButton);
    if (step === TUTORIAL.belt) return top(this.beltButton);
    if (step === TUTORIAL.smelter) {
      // На ленту обучения между буром и базой.
      const d = DEPOSITS[TUTORIAL_DEPOSIT];
      const y = Math.round((d.y + DEPOSIT_SIZE + BASE_Y) / 2);
      const c = this.world.cellAt(d.x + 1, y);
      return c !== null && c !== 'base' && c.kind === 'belt' ? cell(d.x + 1, y) : top(this.buildButton);
    }
    if (step === TUTORIAL.upgrades) {
      const b = this.upgradeButton;
      return { x: b.container.x + b.bg.width + 4, y: b.container.y + b.bg.height / 2, dir: 3 };
    }
    if (step === TUTORIAL.controls) {
      const b = this.pauseButton;
      return { x: b.container.x + b.bg.width / 2, y: b.container.y + b.bg.height + 4, dir: 0 };
    }
    if (step === TUTORIAL.demolish) {
      const index = cheapestObstacle(this.world);
      if (index === null) return null;
      const o = OBSTACLES[index];
      return cell(o.x + Math.floor(o.w / 2), o.y);
    }
    if (step === TUTORIAL.coins) {
      return { x: this.moneyPanel.x + 70, y: this.moneyPanel.y + 38, dir: 0 };
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Реакции на события
  // ---------------------------------------------------------------------------

  private onModeChanged(mode: Mode): void {
    this.buildButton.setActive(mode === 'build');
    this.beltButton.setActive(mode === 'belt');
    this.deleteButton.setActive(mode === 'delete');
    this.layoutPopups();
  }

  private onSelect(machineId: number | null): void {
    if (machineId === null) {
      this.buildingPanel.hide();
      return;
    }
    this.buildingPanel.show(machineId);
    this.focusPanel(this.buildingPanel.container);
  }

  /** Пульт: открылось окно — фокус переходит в него (на ближайший к его центру элемент). */
  private focusPanel(panel: Phaser.GameObjects.Container): void {
    if (!this.focus) return;
    const b = panel.getBounds();
    this.focus.moveTo(b.centerX, b.centerY);
  }

  private onRemoved(entityId: number): void {
    if (this.buildingPanel.machineId === entityId) this.buildingPanel.hide();
    this.recipePicker.hide();
  }

  private openRecipePicker(machineId: number): void {
    const m = this.world.entities.get(machineId);
    if (!m || m.kind !== 'machine') return;
    this.buildingPanel.show(machineId);
    this.recipePicker.show(m as Machine);
    this.focusPanel(this.recipePicker.container);
  }

  private onSimEvent(ev: GameEvent): void {
    // О новом уровне, открытой постройке и фазе 2 теперь сообщают достижения — здесь только «покачивание» панелей.
    if (ev.type === 'unlock') {
      this.tweens.add({ targets: this.buildButton.container, scale: 1.1, duration: 200, yoyo: true, repeat: 5 });
    }
    if (ev.type === 'levelUp') {
      this.tweens.add({ targets: this.levelPanel, scale: 1.08, duration: 160, yoyo: true, ease: 'Quad.easeOut' });
      // Игра под деревом навыков идёт дальше: новые очки сразу видны в окне.
      if (this.skillTree.visible) this.skillTree.rebuild();
    }
    if (ev.type === 'artifact') this.addNotice(`Археолог: бур нашёл артефакт! +${formatNumber(ev.xp)} опыта`);
    if (ev.type === 'obstacleCleared') {
      this.tweens.add({ targets: this.moneyPanel, scale: 1.08, duration: 160, yoyo: true, ease: 'Quad.easeOut' });
    }
    if (ev.type === 'currencyRetired') {
      this.addNotice(`Все препятствия снесены! Монеты превращены в опыт (+${ev.xp}).\nДальше задания дают больше опыта вместо монет`);
    }
    if (ev.type === 'phase') this.tweens.add({ targets: this.timerPanel, scale: 1.12, duration: 200, yoyo: true, repeat: 3 });
    if (ev.type === 'goalDone') {
      this.tweens.add({ targets: this.goalPanel, scale: 1.05, duration: 160, yoyo: true, ease: 'Quad.easeOut' });
      this.goalShown = 0;
    }
  }

  /** Добавить строку к уведомлению; всё, что пришло за кадр, покажется одной надписью (см. updateUpgrades). */
  private addNotice(text: string): void {
    this.pendingNotice = this.pendingNotice ? `${this.pendingNotice}\n${text}` : text;
  }

  /** Открыть дерево навыков (кнопка «Улучшения» или U). Игра идёт, но управление картой заблокировано. */
  openUpgrades(): void {
    if (this.skillTree.visible || this.achievementsWindow.visible) return;
    this.closeSmallPanels();
    this.world.upgradeMenuOpen = true;
    this.skillTree.show(this.world);
    track('skill_tree_opened', { level: this.world.level, skill_points: this.world.skillPoints });
    Sound.click();
  }

  /** Перед большим окном (дерево навыков, достижения) закрываем мелкие. */
  private closeSmallPanels(): void {
    this.recipePicker.hide();
    this.recipeBook.hide();
    this.colorPicker.hide();
    this.buildMenu.setOpen(false);
  }

  /** Окно достижений (кнопка справа сверху). Как и дерево навыков: игра идёт, карта не управляется. */
  private openAchievements(): void {
    if (this.achievementsWindow.visible) return;
    if (this.skillTree.visible) this.closeUpgrades();
    this.closeSmallPanels();
    this.world.upgradeMenuOpen = true;
    this.achievementsWindow.show();
    Sound.click();
  }

  private closeAchievements(): void {
    this.achievementsWindow.hide();
    this.world.upgradeMenuOpen = false;
  }

  /** Из GameScene: получены новые достижения — уведомление сверху, открытое окно обновляется. */
  showAchievements(ids: string[]): void {
    if (ids.length === 0) return;
    this.achievementToasts.push(ids);
    this.achievementsWindow.rebuild();
  }

  /** Закрыть дерево навыков: неистраченные очки остаются на кнопке «Улучшения». */
  private closeUpgrades(): void {
    this.skillTree.hide();
    this.world.upgradeMenuOpen = false;
  }

  /** Покупка секции улучшения в дереве навыков. */
  private buyUpgrade(id: string): void {
    const w = this.world;
    if (!w.buyUpgrade(id)) {
      Sound.error();
      return;
    }
    track('upgrade_selected', { upgrade_id: id, level: w.level, phase: w.phase, play_time_sec: Math.round(w.playTime), skill_points_left: w.skillPoints });
    Sound.click();
    this.skillTree.rebuild();
  }

  /** Выбор цвета ленты: запоминается в сцене игры, кнопка показывает выбранный цвет. */
  private pickColor(color: number): void {
    this.gameScene.beltColor = color;
    this.colorPicker.hide();
    this.updateColorButton();
    Sound.click();
  }

  private toggleColorPicker(): void {
    Sound.click();
    if (this.colorPicker.visible) {
      this.colorPicker.hide();
      return;
    }
    const b = this.colorButton.container;
    this.colorPicker.show(b.x + BTN_W / 2, b.y, this.gameScene.beltColor);
    this.focusPanel(this.colorPicker.container);
  }

  private updateColorButton(): void {
    const c = BELT_COLORS[this.gameScene.beltColor];
    // Серый образец слился бы с кнопкой — у стандартного цвета иконка красится как текст.
    this.colorButton.setLabel(`Цвет: ${c.name}`, 'icon_color', this.gameScene.beltColor === 0 ? undefined : c.chevron);
  }

  private toggleQuickDelete(): void {
    setQuickDeleteOn(!isQuickDeleteOn());
    track('setting_changed', { setting: 'quick_delete', value: isQuickDeleteOn() });
    this.updateQuickDeleteButton();
    Sound.click();
  }

  private toggleQuickPaint(): void {
    setQuickPaintOn(!isQuickPaintOn());
    track('setting_changed', { setting: 'quick_paint', value: isQuickPaintOn() });
    this.updateQuickPaintButton();
    Sound.click();
  }

  private updateQuickPaintButton(): void {
    const on = isQuickPaintOn();
    this.quickPaintButton.setLabel(`Быстрый покрас: ${on ? 'вкл' : 'выкл'}`, on ? 'icon_check_on' : 'icon_check_off');
    this.quickPaintButton.setActive(on);
  }

  private updateQuickDeleteButton(): void {
    const on = isQuickDeleteOn();
    this.quickDeleteButton.setLabel(`Быстрое удаление: ${on ? 'вкл' : 'выкл'}`, on ? 'icon_check_on' : 'icon_check_off');
    this.quickDeleteButton.setActive(on);
  }

  private pickBuilding(type: BuildingType): void {
    this.gameScene.setMode('build', type);
    this.buildMenu.setOpen(false);
    Sound.click();
  }

  private showToast(text: string): void {
    this.toast.setText(text);
    this.tweens.killTweensOf(this.toast);
    this.toast.setAlpha(1);
    this.tweens.add({ targets: this.toast, alpha: 0, delay: 1300, duration: 400 });
  }

  private showNotice(text: string): void {
    this.notice.setText(text);
    this.tweens.killTweensOf(this.notice);
    this.notice.setAlpha(0).setScale(0.8);
    this.tweens.add({ targets: this.notice, alpha: 1, scale: 1, duration: 300, ease: 'Back.easeOut' });
    this.tweens.add({ targets: this.notice, alpha: 0, delay: 3500, duration: 500 });
  }

  // ---------------------------------------------------------------------------
  // Вызывается из GameScene
  // ---------------------------------------------------------------------------

  toggleBuildMenu(): void {
    if (this.skillTree.visible || this.achievementsWindow.visible) return;
    this.colorPicker.hide();
    this.buildMenu.toggle();
  }

  /** Справочник рецептов: открыть или закрыть (пока выбирается улучшение — нельзя). */
  toggleRecipeBook(): void {
    if (this.skillTree.visible || this.achievementsWindow.visible) return;
    Sound.click();
    if (this.recipeBook.visible) {
      this.recipeBook.hide();
      return;
    }
    this.recipePicker.hide();
    this.recipeBook.show(this.world);
    track('recipe_book_opened', { level: this.world.level });
  }

  /** Открыто ли какое-нибудь окно HUD (с пультом стрелки тогда ходят по его кнопкам, а не по карте). */
  hasOpenPanel(): boolean {
    return this.achievementsWindow.visible || this.skillTree.visible || this.colorPicker.visible || this.recipeBook.visible
      || this.recipePicker.visible || this.buildMenu.isOpen || this.buildingPanel.visible;
  }

  /** Закрывает верхнее открытое окно. Возвращает false, если закрывать было нечего. */
  closePanels(): boolean {
    if (this.achievementsWindow.visible) {
      this.closeAchievements();
      return true;
    }
    if (this.skillTree.visible) {
      this.closeUpgrades();
      return true;
    }
    if (this.colorPicker.visible) {
      this.colorPicker.hide();
      return true;
    }
    if (this.recipeBook.visible) {
      this.recipeBook.hide();
      return true;
    }
    if (this.recipePicker.visible) {
      this.recipePicker.hide();
      return true;
    }
    if (this.buildMenu.isOpen) {
      this.buildMenu.setOpen(false);
      return true;
    }
    if (this.buildingPanel.visible) {
      this.buildingPanel.hide();
      return true;
    }
    return false;
  }

  /** Подсказка у курсора (null — скрыть). affordable — хватает ли монет: зелёный или красный текст. */
  setCursorHint(text: string | null, x: number, y: number, affordable: boolean): void {
    if (text === null) {
      this.cursorHint.setVisible(false);
      return;
    }
    this.cursorHint.setText(text).setColor(affordable ? '#9fe0b5' : '#ffb3b3').setVisible(true);
    // Справа-снизу от курсора, но не за краем экрана.
    const hx = Math.min(x + 16, this.scale.width - this.cursorHint.width - 8);
    const hy = Math.min(y + 20, this.scale.height - this.cursorHint.height - 8);
    this.cursorHint.setPosition(Math.round(hx), Math.round(hy));
  }

  /** Находится ли курсор над элементом интерфейса (тогда карта клик не получает). */
  isPointerOverUI(pointer: Phaser.Input.Pointer): boolean {
    return this.input.hitTestPointer(pointer).length > 0;
  }
}
