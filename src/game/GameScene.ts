// Сцена игры: камера, режимы (постройка, конвейер, удаление), ввод на карте и цикл симуляции
// с фиксированным шагом. Правила игры живут в sim/, здесь только ввод → команды миру и отрисовка.

import Phaser from 'phaser';
import {
  AUTOSAVE_INTERVAL, BASE_SIZE, BASE_X, BASE_Y, BUILDINGS, CAMERA_EDGE_MARGIN, CAMERA_MAX_ZOOM, CAMERA_PAN_SPEED, CAMERA_ZOOM_STEP,
  CELL, COLORS, DEPOSITS, DEPOSIT_SIZE, ITEMS, MAP_H, MAP_W, REMOTE_CURSOR_EDGE, TICKS_PER_SECOND, TUTORIAL_CONTROLS_TIME, TUTORIAL_DEPOSIT,
  TUTORIAL_LAST_HINT_TIME,
} from './balance';
import { ALL_ACHIEVEMENTS_ID, achievements, earnedAchievements, recordAchievement, replayAchievements } from './sim/Achievements';
import { checkMap } from './sim/MapCheck';
import { clearSave, loadGame, saveGame } from './sim/Save';
import type { CameraState } from './sim/Save';
import { beltTexture } from './BootScene';
import { canLayBelt, crossesByBridge, planBeltRoute, snapToPort } from './sim/BeltRoute';
import type { PathCell } from './sim/BeltRoute';
import { beltShape } from './sim/Belts';
import { outputPorts, outsidePort } from './sim/Buildings';
import { TUTORIAL } from './sim/Tutorial';
import { checkPlaceOverBelts, overBeltPlacement } from './sim/OverBelts';
import { isMachineType, opposite, turnRight } from './sim/types';
import type { Belt, BuildingType, Dir, GameEvent, Machine, PlaceCheck } from './sim/types';
import { World } from './sim/World';
import { REMOTE, onRemoteKey } from './Remote';
import type { RemoteKey } from './Remote';
import { isQuickDeleteOn, isQuickPaintOn } from './Settings';
import { Sound } from './Sound';
import { playTimeBucket, setGameContext, track } from './Telemetry';
import type { TelemetryParams } from './Telemetry';
import type { UIScene } from './UIScene';
import { formatNumber } from './ui/widgets';
import { DEPTH, WorldView, createPortArrows } from './WorldView';

export type Mode = 'normal' | 'build' | 'belt' | 'delete';

const TICK = 1 / TICKS_PER_SECOND;
const MAP_PX_W = MAP_W * CELL;
const MAP_PX_H = MAP_H * CELL;

interface Drag {
  kind: 'belt' | 'delete' | 'pan';
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  /** Для панорамирования: где была мышь и камера в начале. */
  screenX: number;
  screenY: number;
  camX: number;
  camY: number;
  /** Для конвейера: протяжка началась у выхода здания — направление ленты в первой клетке. */
  startDir: Dir | null;
}

/** Куда встанет постройка: левый верхний угол, направление выхода и встаёт ли она поверх лент. */
interface BuildPlacement {
  x: number;
  y: number;
  dir: Dir;
  overBelts: boolean;
}

/** Путь протяжки ленты и здание, к порту которого «прилип» её конец (если прилип). */
interface BeltPlan {
  cells: PathCell[];
  target: Machine | null;
}

export class GameScene extends Phaser.Scene {
  world!: World;
  view!: WorldView;

  // --- режимы ---
  mode: Mode = 'normal';
  buildType: BuildingType | null = null;
  /** Направление выхода для следующей постройки (R поворачивает). */
  rotation: Dir = 2;
  /** Пока игрок не нажал R, бур сам поворачивается выходом к базе. */
  private drillAutoDir = true;
  /** Цвет новых лент (индекс в BELT_COLORS); клик по ленте другого цвета перекрашивает её. */
  beltColor = 0;

  // --- симуляция ---
  private acc = 0;
  private xpPopup = 0;
  private xpPopupTimer = 0;
  /** Новые достижения, которые HUD ещё не показал (HUD мог ещё не запуститься). */
  private pendingAchievements: string[] = [];

  // --- камера: центр в мировых пикселях и зум ---
  private camX = 0;
  private camY = 0;
  private zoom = 1;

  // --- ввод ---
  private keys!: Record<'up' | 'down' | 'left' | 'right' | 'w' | 'a' | 's' | 'd', Phaser.Input.Keyboard.Key>;
  private hoverX = -1;
  private hoverY = -1;
  private drag: Drag | null = null;
  private startData: { load: boolean } = { load: false };
  private savedCamera: CameraState | null = null;

  // --- пульт (REMOTE): курсор-клетка вместо мыши; стрелки управляют либо картой, либо кнопками HUD ---
  private cursorX = 0;
  private cursorY = 0;
  /** Фокус пульта на кнопках HUD (true) или на карте (false). Пока открыто окно HUD — всегда на кнопках. */
  private hudZone = false;
  private remoteCursor: Phaser.GameObjects.Rectangle | null = null;

  // --- подсветка и «призраки» ---
  private hoverRect!: Phaser.GameObjects.Rectangle;
  private ghost: Phaser.GameObjects.Container | null = null;
  private ghostKey = '';
  private beltGhosts: Phaser.GameObjects.Image[] = [];
  /** Мосты, которые протяжка поставит сама поверх пересекаемых лент (для «призрака»). */
  private bridgeGhosts: Phaser.GameObjects.Image[] = [];
  /** Последний рассчитанный путь протяжки — пересчитываем, только если что-то изменилось. */
  private routeKey = '';
  private route: PathCell[] = [];
  private onUnload = () => this.save();

  constructor() {
    super('GameScene');
  }

  init(data: { load?: boolean }): void {
    this.startData = { load: data?.load === true };
    this.mode = 'normal';
    this.buildType = null;
    this.rotation = 2;
    this.drillAutoDir = true;
    this.acc = 0;
    this.xpPopup = 0;
    this.pendingAchievements = [];
    this.drag = null;
    this.ghost = null;
    this.ghostKey = '';
    this.beltGhosts = [];
    this.bridgeGhosts = [];
    this.routeKey = '';
    this.route = [];
    this.hoverX = -1;
    this.hoverY = -1;
    this.hudZone = false;
    this.remoteCursor = null;
  }

  create(): void {
    // Мир: из сохранения или новый.
    const loaded = this.startData.load ? loadGame() : null;
    this.world = loaded ? loaded.world : new World();
    this.savedCamera = loaded ? loaded.camera : null;
    // Флаги достижений из сохранения проверяются заново: то, чего нет в хранилище (например, после сброса), будет получено.
    if (loaded) replayAchievements(this.world);

    // Dev-проверка карты из balance.ts (на пустом мире, без построек игрока).
    if (import.meta.env.DEV) {
      for (const warning of checkMap(new World())) console.warn('[карта]', warning);
    }

    this.view = new WorldView(this, this.world);
    this.hoverRect = this.add.rectangle(0, 0, CELL, CELL).setOrigin(0, 0)
      .setStrokeStyle(2, 0xffffff, 0.5).setDepth(DEPTH.hover).setVisible(false);

    this.setupCamera();
    this.setupInput();
    if (REMOTE) this.setupRemote();

    this.scene.launch('UIScene');
    this.scene.bringToTop('UIScene');

    // Автосохранение по таймеру и при закрытии вкладки.
    this.time.addEvent({ delay: AUTOSAVE_INTERVAL * 1000, loop: true, callback: () => this.save() });
    window.addEventListener('beforeunload', this.onUnload);
    this.events.once('shutdown', () => window.removeEventListener('beforeunload', this.onUnload));

    if (this.world.tutorial === TUTORIAL.drill && !this.savedCamera) this.time.delayedCall(700, () => this.showTutorialTarget());
    this.scheduleTutorialStep(this.world.tutorial);

    track('game_start', { mode: loaded ? 'continue' : 'new', level: this.world.level, phase: this.world.phase });
    setGameContext(() => this.telemetryContext());
    this.events.once('shutdown', () => setGameContext(null));
  }

  /** Состояние игры для session_hidden: на какой минуте, на каком этапе и на каком задании ушёл игрок. */
  private telemetryContext(): TelemetryParams {
    const w = this.world;
    return {
      play_time_sec: Math.round(w.playTime),
      play_time_bucket: playTimeBucket(w.playTime),
      level: w.level,
      phase: w.phase,
      tutorial: w.tutorial,
      goal_item: w.goal.item,
      goal_delivered: w.goal.delivered,
      goal_amount: w.goal.amount,
      goal_sec: Math.round(w.playTime - w.goal.startedAt),
    };
  }

  // ---------------------------------------------------------------------------
  // Главный цикл
  // ---------------------------------------------------------------------------

  update(time: number, delta: number): void {
    this.moveCameraByKeys(delta);

    // Фиксированный шаг: накапливаем время и делаем столько тиков, сколько «набежало».
    this.acc += Math.min(delta, 250) / 1000;
    while (this.acc >= TICK) {
      this.world.update();
      this.acc -= TICK;
    }
    const alpha = this.acc / TICK;

    this.handleSimEvents(delta);
    this.view.update(time, alpha);
    this.updatePointer();
  }

  /** Разбираем события мира: эффекты здесь, остальное пересылаем в HUD. */
  private handleSimEvents(delta: number): void {
    for (const ev of this.world.events) {
      if (ev.type === 'xp') this.xpPopup += ev.amount;
      if (ev.type === 'goalDone') {
        this.view.goalBurst();
        const money = ev.money > 0 ? ` · +${ev.money} монет` : '';
        this.view.popText(`Задание! +${formatNumber(ev.bonus)}${money}`, '#9fe0b5', 22);
        Sound.goal();
      }
      if (ev.type === 'obstacleCleared') Sound.remove();
      if (ev.type === 'currencyRetired') Sound.levelUp();
      if (ev.type === 'levelUp' || ev.type === 'phase') Sound.levelUp();
      if (ev.type === 'unlock') this.time.delayedCall(300, () => Sound.unlock());
      if (ev.type === 'tutorial') this.scheduleTutorialStep(ev.step);
      if (ev.type === 'achievement') this.onAchievement(ev.id, ev.sec);
      this.trackSimEvent(ev);
      this.events.emit('sim', ev);
    }
    this.world.events.length = 0;
    const ui = this.ui();
    if (ui && this.pendingAchievements.length > 0) {
      ui.showAchievements(this.pendingAchievements);
      this.pendingAchievements = [];
    }

    // Опыт за отдельные предметы копим и показываем одним «+N» раз в ~0.4 сек.
    this.xpPopupTimer += delta;
    if (this.xpPopupTimer > 400 && this.xpPopup > 0) {
      this.view.popText(`+${formatNumber(this.xpPopup)}`);
      this.xpPopup = 0;
      this.xpPopupTimer = 0;
    }
  }

  /** Условие достижения выполнено в мире: записываем в хранилище, новые — в HUD и телеметрию. */
  private onAchievement(id: string, sec: number): void {
    const fresh = recordAchievement(this.world, id, sec);
    if (fresh.length === 0) return;
    const earned = earnedAchievements().size;
    const total = achievements().length;
    const play_time_sec = Math.round(this.world.playTime);
    for (const aid of fresh) track('achievement_unlocked', { achievement_id: aid, earned, total, play_time_sec });
    if (fresh.includes(ALL_ACHIEVEMENTS_ID)) track('perfectionist', { level: this.world.level, play_time_sec });
    this.pendingAchievements.push(...fresh);
  }

  /** Важные события мира — в телеметрию (состояние снимается сразу, в том же кадре). */
  private trackSimEvent(ev: GameEvent): void {
    const w = this.world;
    const play_time_sec = Math.round(w.playTime);
    if (ev.type === 'levelUp') track('level_up', { level: ev.level, points: ev.points, play_time_sec });
    if (ev.type === 'obstacleCleared') track('obstacle_cleared', { obstacle: ev.index, cost: ev.cost, level: w.level, play_time_sec });
    if (ev.type === 'currencyRetired') track('currency_retired', { xp: ev.xp, level: w.level, play_time_sec });
    if (ev.type === 'artifact') track('artifact_found', { xp: ev.xp, level: w.level, play_time_sec });
    if (ev.type === 'phase') track('phase_changed', { phase: ev.phase, level: ev.level, play_time_sec });
    if (ev.type === 'tutorial') track('tutorial_step', { step: ev.step, play_time_sec });
    if (ev.type === 'goalDone') {
      track('goal_completed', { item: ev.item, tier: ITEMS[ev.item].tier, amount: ev.amount, goal_sec: ev.sec, level: w.level, play_time_sec });
    }
  }

  // ---------------------------------------------------------------------------
  // Камера
  // ---------------------------------------------------------------------------

  private setupCamera(): void {
    const cam = this.cameras.main;
    cam.setBackgroundColor(COLORS.outsideBg);
    if (this.savedCamera) {
      this.camX = this.savedCamera.x;
      this.camY = this.savedCamera.y;
      this.zoom = this.savedCamera.zoom;
    } else {
      // При старте камера центрируется на базе.
      this.camX = (BASE_X + BASE_SIZE / 2) * CELL;
      this.camY = (BASE_Y + BASE_SIZE / 2) * CELL;
      this.zoom = 1;
    }
    this.applyCamera();
    this.scale.on('resize', this.applyCamera, this);
    this.events.once('shutdown', () => this.scale.off('resize', this.applyCamera, this));
  }

  /** Минимальный зум — такой, чтобы карта целиком влезала в экран. */
  private minZoom(): number {
    const cam = this.cameras.main;
    return Math.min(cam.width / MAP_PX_W, cam.height / MAP_PX_H);
  }

  /** Ограничивает зум и положение камеры границами карты (с небольшим отступом) и применяет их. */
  private applyCamera(): void {
    const cam = this.cameras.main;
    this.zoom = Phaser.Math.Clamp(this.zoom, this.minZoom(), CAMERA_MAX_ZOOM);
    const viewW = cam.width / this.zoom;
    const viewH = cam.height / this.zoom;
    const m = CAMERA_EDGE_MARGIN / this.zoom;
    this.camX = viewW >= MAP_PX_W + 2 * m ? MAP_PX_W / 2 : Phaser.Math.Clamp(this.camX, viewW / 2 - m, MAP_PX_W - viewW / 2 + m);
    this.camY = viewH >= MAP_PX_H + 2 * m ? MAP_PX_H / 2 : Phaser.Math.Clamp(this.camY, viewH / 2 - m, MAP_PX_H - viewH / 2 + m);
    cam.setZoom(this.zoom);
    cam.centerOn(this.camX, this.camY);
  }

  private moveCameraByKeys(delta: number): void {
    if (this.world.upgradeMenuOpen) return; // под деревом навыков камера стоит
    const k = this.keys;
    let dx = 0;
    let dy = 0;
    // С пультом стрелки двигают курсор, а камера едет за ним сама (WASD остаются).
    const arrows = !REMOTE;
    if ((arrows && k.left.isDown) || k.a.isDown) dx -= 1;
    if ((arrows && k.right.isDown) || k.d.isDown) dx += 1;
    if ((arrows && k.up.isDown) || k.w.isDown) dy -= 1;
    if ((arrows && k.down.isDown) || k.s.isDown) dy += 1;
    if (dx === 0 && dy === 0) return;
    const step = (CAMERA_PAN_SPEED * delta) / 1000 / this.zoom;
    this.camX += dx * step;
    this.camY += dy * step;
    this.applyCamera();
  }

  /** Зум колесом относительно точки под курсором. */
  private zoomAt(screenX: number, screenY: number, factor: number): void {
    const before = this.screenToWorld(screenX, screenY);
    this.zoom = Phaser.Math.Clamp(this.zoom * factor, this.minZoom(), CAMERA_MAX_ZOOM);
    const cam = this.cameras.main;
    this.camX = before.x - (screenX - cam.width / 2) / this.zoom;
    this.camY = before.y - (screenY - cam.height / 2) / this.zoom;
    this.applyCamera();
  }

  private screenToWorld(sx: number, sy: number): { x: number; y: number } {
    const cam = this.cameras.main;
    return { x: this.camX + (sx - cam.width / 2) / this.zoom, y: this.camY + (sy - cam.height / 2) / this.zoom };
  }

  /** Клетка карты на экране: левый верхний угол и размер в пикселях (для подсказок в HUD). */
  cellToScreen(x: number, y: number): { x: number; y: number; size: number } {
    const cam = this.cameras.main;
    return {
      x: (x * CELL - this.camX) * this.zoom + cam.width / 2,
      y: (y * CELL - this.camY) * this.zoom + cam.height / 2,
      size: CELL * this.zoom,
    };
  }

  getCameraState(): CameraState {
    return { x: this.camX, y: this.camY, zoom: this.zoom };
  }

  /**
   * Обучение: камера плавно показывает и железо, на которое нужно поставить бур, и базу —
   * в свободной от интерфейса части экрана (сверху задание и подсказка, снизу кнопки).
   */
  private showTutorialTarget(): void {
    const d = DEPOSITS[TUTORIAL_DEPOSIT];
    const cam = this.cameras.main;
    const screenTop = 175;
    const screenBottom = cam.height - 120;
    const worldTop = d.y * CELL;
    const worldBottom = (BASE_Y + BASE_SIZE) * CELL;
    const zoom = Phaser.Math.Clamp((screenBottom - screenTop) / (worldBottom - worldTop), this.minZoom(), 1);
    const from = { x: this.camX, y: this.camY, zoom: this.zoom };
    const to = {
      x: (d.x + DEPOSIT_SIZE / 2) * CELL,
      y: worldTop + (cam.height / 2 - screenTop) / zoom,
      zoom,
    };
    this.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 1400,
      ease: 'Sine.easeInOut',
      onUpdate: (tween) => {
        const t = tween.getValue() ?? 1;
        this.camX = from.x + (to.x - from.x) * t;
        this.camY = from.y + (to.y - from.y) * t;
        this.zoom = from.zoom + (to.zoom - from.zoom) * t;
        this.applyCamera();
      },
    });
  }

  /** Поясняющие шаги обучения без действия игрока сменяются сами через несколько секунд. */
  private scheduleTutorialStep(step: number): void {
    if (step === TUTORIAL.controls) {
      this.time.delayedCall(TUTORIAL_CONTROLS_TIME * 1000, () => {
        if (this.world.tutorial === TUTORIAL.controls) this.world.setTutorial(TUTORIAL.demolish);
      });
    }
    if (step === TUTORIAL.coins) {
      this.time.delayedCall(TUTORIAL_LAST_HINT_TIME * 1000, () => this.world.setTutorial(TUTORIAL.done));
    }
  }

  // ---------------------------------------------------------------------------
  // Управление: клавиатура и мышь
  // ---------------------------------------------------------------------------

  private setupInput(): void {
    const kb = this.input.keyboard;
    if (!kb) throw new Error('Клавиатура недоступна');
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = kb.addKeys({
      up: K.UP, down: K.DOWN, left: K.LEFT, right: K.RIGHT, w: K.W, a: K.A, s: K.S, d: K.D,
    }) as GameScene['keys'];
    kb.addCapture('TAB');

    // Пока открыто дерево навыков, игровые клавиши не работают (Esc и U его закрывают).
    const key = (name: string, action: () => void) => kb.on(`keydown-${name}`, () => {
      if (!this.world.upgradeMenuOpen) action();
    });
    key('Q', () => this.setMode(this.mode === 'belt' ? 'normal' : 'belt'));
    key('E', () => this.setMode(this.mode === 'delete' ? 'normal' : 'delete'));
    key('R', () => this.rotate());
    key('B', () => this.ui()?.toggleBuildMenu());
    key('TAB', () => this.ui()?.toggleBuildMenu());
    key('P', () => this.openPause());
    // Esc по очереди: закрыть окно → выйти из режима → пауза. С пультом Esc — это «Назад» (см. remoteBack).
    if (!REMOTE) {
      kb.on('keydown-ESC', () => {
        if (this.ui()?.closePanels()) return;
        if (this.mode !== 'normal') this.setMode('normal');
        else this.openPause();
      });
    }
    // Клавиши, отпущенные во время паузы, сцена не заметила — сбрасываем их, чтобы камера не «ехала» сама.
    const resetKeys = () => kb.resetKeys();
    this.events.on('resume', resetKeys);
    this.events.once('shutdown', () => this.events.off('resume', resetKeys));

    this.input.mouse?.disableContextMenu();
    this.input.on('pointerdown', this.onPointerDown, this);
    this.input.on('pointerup', this.onPointerUp, this);
    this.input.on('wheel', (pointer: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
      if (this.world.upgradeMenuOpen) return; // колесо листает дерево навыков
      this.zoomAt(pointer.x, pointer.y, dy > 0 ? 1 / CAMERA_ZOOM_STEP : CAMERA_ZOOM_STEP);
    });
  }

  // ---------------------------------------------------------------------------
  // Пульт: курсор на карте, «ОК» и «Назад»
  // ---------------------------------------------------------------------------

  private setupRemote(): void {
    // Курсор начинает в центре экрана (там база при новой игре).
    const start = this.pointerCell({ x: this.cameras.main.width / 2, y: this.cameras.main.height / 2 });
    this.cursorX = Phaser.Math.Clamp(start.x, 0, MAP_W - 1);
    this.cursorY = Phaser.Math.Clamp(start.y, 0, MAP_H - 1);
    this.remoteCursor = this.add.rectangle(0, 0, CELL, CELL).setOrigin(0, 0)
      .setStrokeStyle(3, COLORS.accent, 1).setDepth(DEPTH.hover);
    this.hudZone = true; // игра начинается с кнопки «Постройки»
    const off = onRemoteKey((key) => this.onRemoteKey(key));
    this.events.once('shutdown', off);
  }

  private onRemoteKey(key: RemoteKey): void {
    const ui = this.ui();
    if (!ui) return;
    if (key === 'back') {
      this.remoteBack(ui);
      return;
    }
    if (this.remoteOnHud(ui)) {
      ui.focus?.handle(key);
      // В режиме стройки нажали кнопку HUD («Поворот», цвет) и окно не открылось — курсор снова на карте.
      if (key === 'ok' && this.mode !== 'normal' && !ui.hasOpenPanel()) this.hudZone = false;
      return;
    }
    if (key === 'ok') this.remoteOk();
    else this.moveCursor(key);
  }

  /** Стрелки и «ОК» сейчас у кнопок HUD: так выбрал игрок или открыто окно (дерево навыков, меню построек…). */
  private remoteOnHud(ui: UIScene): boolean {
    return this.hudZone || this.world.upgradeMenuOpen || ui.hasOpenPanel();
  }

  /**
   * «Назад»: закрыть окно → отменить начатую ленту → с карты перейти на кнопки HUD;
   * на кнопках HUD — выйти из режима (если он был) и вернуться на карту. Пауза — кнопкой «Пауза» в HUD.
   */
  private remoteBack(ui: UIScene): void {
    if (ui.closePanels()) return;
    if (this.drag) {
      this.drag = null;
      return;
    }
    if (!this.hudZone) {
      this.hudZone = true;
      return;
    }
    if (this.mode !== 'normal') this.setMode('normal');
    this.hudZone = false;
  }

  /** «ОК» на карте — как клик: поставить здание, начать или закончить ленту, удалить, выбрать здание. */
  private remoteOk(): void {
    const pointer = this.remotePointer();
    if (this.drag?.kind === 'belt') {
      this.onPointerUp(pointer);
      return;
    }
    this.onPointerDown(pointer);
    if (this.drag?.kind === 'delete') this.drag = null; // с пульта удаляем по одной клетке
  }

  private moveCursor(dir: 'up' | 'down' | 'left' | 'right'): void {
    const [dx, dy] = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
    this.cursorX = Phaser.Math.Clamp(this.cursorX + dx, 0, MAP_W - 1);
    this.cursorY = Phaser.Math.Clamp(this.cursorY + dy, 0, MAP_H - 1);
    this.followCursor();
  }

  /** Камера едет за курсором, когда он подходит к краю экрана ближе REMOTE_CURSOR_EDGE. */
  private followCursor(): void {
    const cam = this.cameras.main;
    const c = this.cellToScreen(this.cursorX, this.cursorY);
    const mx = cam.width * REMOTE_CURSOR_EDGE;
    const my = cam.height * REMOTE_CURSOR_EDGE;
    const shift = (pos: number, size: number, screen: number, margin: number) =>
      pos < margin ? pos - margin : pos + size > screen - margin ? pos + size - (screen - margin) : 0;
    this.camX += shift(c.x, c.size, cam.width, mx) / this.zoom;
    this.camY += shift(c.y, c.size, cam.height, my) / this.zoom;
    this.applyCamera();
  }

  /** Курсор пульта как указатель мыши с зажатой левой кнопкой: в центре клетки курсора. */
  private remotePointer(): Phaser.Input.Pointer {
    const c = this.cellToScreen(this.cursorX, this.cursorY);
    return {
      x: c.x + c.size / 2, y: c.y + c.size / 2, leftButtonDown: () => true, rightButtonDown: () => false,
    } as unknown as Phaser.Input.Pointer;
  }

  /** Каждый кадр: фокус HUD включён, только когда пульт не на карте; рамка-курсор видна, только когда на карте. Возвращает «пульт на HUD». */
  private updateRemoteZone(): boolean {
    const ui = this.ui();
    const onHud = ui ? this.remoteOnHud(ui) : false;
    ui?.focus?.setEnabled(onHud);
    this.remoteCursor?.setPosition(this.cursorX * CELL, this.cursorY * CELL).setVisible(!onHud);
    return onHud;
  }

  /** Кнопки «＋» и «－» в HUD (режим пульта): зум относительно центра экрана. */
  zoomBy(factor: number): void {
    const cam = this.cameras.main;
    this.zoomAt(cam.width / 2, cam.height / 2, factor);
    this.followCursor(); // курсор не должен уйти за край экрана
  }

  /** HUD-сцена (null, пока она ещё не запущена). */
  private ui(): UIScene | null {
    return this.scene.isActive('UIScene') ? (this.scene.get('UIScene') as UIScene) : null;
  }

  /** Переключение режима. В режим постройки передаётся тип здания. */
  setMode(mode: Mode, type: BuildingType | null = null): void {
    if (mode === 'build' && type === 'belt') mode = 'belt';
    this.mode = mode;
    this.buildType = mode === 'build' ? type : null;
    if (mode === 'build' && type === 'drill') this.drillAutoDir = true;
    this.drag = null;
    if (mode !== 'normal') this.hudZone = false; // с пульта: выбрали режим — дальше курсор на карте
    // Пока игрок строит или тянет ленту, стрелки входов и выходов «качаются» — их легко заметить.
    this.view.setPortHighlight(mode === 'build' || mode === 'belt');
    this.events.emit('mode', this.mode, this.buildType);
  }

  /** R или кнопка «Поворот»: повернуть следующую постройку (в обычном режиме — ленту под курсором). */
  rotate(): void {
    if (this.mode === 'build' || this.mode === 'belt') {
      this.rotation = turnRight(this.rotation);
      this.drillAutoDir = false;
      return;
    }
    // В обычном режиме R поворачивает ленту под курсором.
    const cell = this.world.cellAt(this.hoverX, this.hoverY);
    if (this.mode === 'normal' && cell !== null && cell !== 'base' && cell.kind === 'belt') {
      this.world.placeBelt(cell.x, cell.y, turnRight(cell.dir), cell.color);
    }
  }

  private onPointerDown(pointer: Phaser.Input.Pointer): void {
    if (this.world.upgradeMenuOpen) return; // под деревом навыков карта не управляется
    const cell = this.pointerCell(pointer);
    // Клетка под курсором обновляется раз в кадр; клик мог прийти раньше (касание экрана, быстрый клик
    // сразу после движения мыши) — тогда постройка встала бы туда, где курсор был в прошлом кадре.
    this.hoverX = cell.x;
    this.hoverY = cell.y;
    // ПКМ — перетаскивание камеры (колесо — только зум).
    if (pointer.rightButtonDown()) {
      this.drag = {
        kind: 'pan', startX: 0, startY: 0, lastX: 0, lastY: 0,
        screenX: pointer.x, screenY: pointer.y, camX: this.camX, camY: this.camY, startDir: null,
      };
      return;
    }
    if (!pointer.leftButtonDown()) return;

    switch (this.mode) {
      case 'build':
        this.placeSelected();
        break;
      case 'belt': {
        // Протяжка, начатая на здании, начинается у его выхода (оранжевая стрелка).
        const start = snapToPort(this.world, cell.x, cell.y, 'start');
        const sx = start ? start.x : cell.x;
        const sy = start ? start.y : cell.y;
        this.drag = { kind: 'belt', startX: sx, startY: sy, lastX: sx, lastY: sy, screenX: 0, screenY: 0, camX: 0, camY: 0, startDir: start?.dir ?? null };
        break;
      }
      case 'delete':
        this.drag = { kind: 'delete', startX: cell.x, startY: cell.y, lastX: cell.x, lastY: cell.y, screenX: 0, screenY: 0, camX: 0, camY: 0, startDir: null };
        this.deleteAt(cell.x, cell.y, true);
        break;
      case 'normal': {
        const e = this.world.cellAt(cell.x, cell.y);
        // Клик по препятствию — снос за монеты (цена видна у курсора).
        if (e === null && this.world.obstacleIndexAt(cell.x, cell.y) >= 0) {
          this.demolishAt(cell.x, cell.y);
          break;
        }
        const id = e !== null && e !== 'base' && e.kind === 'machine' ? e.id : null;
        this.events.emit('select', id);
        if (id !== null) Sound.click();
        break;
      }
    }
  }

  private onPointerUp(pointer: Phaser.Input.Pointer): void {
    if (this.drag?.kind === 'belt') {
      const end = this.pointerCell(pointer);
      this.placeBeltPath(this.beltPlan(end.x, end.y).cells);
    }
    this.drag = null;
  }

  private pointerCell(pointer: { x: number; y: number }): { x: number; y: number } {
    const w = this.screenToWorld(pointer.x, pointer.y);
    return { x: Math.floor(w.x / CELL), y: Math.floor(w.y / CELL) };
  }

  /** Каждый кадр: клетка под курсором, протяжка, призраки. */
  private updatePointer(): void {
    const pointer = REMOTE ? this.remotePointer() : this.input.activePointer;
    const cell = this.pointerCell(pointer);
    this.hoverX = cell.x;
    this.hoverY = cell.y;

    if (this.drag?.kind === 'pan') {
      if (!pointer.rightButtonDown()) {
        this.drag = null;
      } else {
        this.camX = this.drag.camX - (pointer.x - this.drag.screenX) / this.zoom;
        this.camY = this.drag.camY - (pointer.y - this.drag.screenY) / this.zoom;
        this.applyCamera();
      }
    }
    // Кнопку отпустили над интерфейсом — сцена игры не получила pointerup; завершаем протяжку здесь.
    if (this.drag && this.drag.kind !== 'pan' && !pointer.leftButtonDown()) this.onPointerUp(pointer);

    if (this.drag?.kind === 'delete' && (cell.x !== this.drag.lastX || cell.y !== this.drag.lastY)) {
      for (const c of lineCells(this.drag.lastX, this.drag.lastY, cell.x, cell.y)) this.deleteAt(c.x, c.y, false);
      this.drag.lastX = cell.x;
      this.drag.lastY = cell.y;
    }

    const overUi = REMOTE ? this.updateRemoteZone() : this.ui()?.isPointerOverUI(pointer) ?? false;
    this.updateGhost(overUi);
    this.updateDemolishHint(pointer, overUi);
  }

  /** У препятствия под курсором — цена сноса (в обычном режиме и в режиме удаления). */
  private updateDemolishHint(pointer: Phaser.Input.Pointer, overUi: boolean): void {
    let text: string | null = null;
    let affordable = false;
    const index = this.world.obstacleIndexAt(this.hoverX, this.hoverY);
    if (index >= 0 && !overUi && !this.drag && (this.mode === 'normal' || this.mode === 'delete')) {
      const cost = this.world.demolishCost(index);
      affordable = this.world.money >= cost;
      text = affordable ? `Снести за ${cost} монет — ${REMOTE ? 'ОК' : 'клик'}` : `Снос: ${cost} монет (есть ${this.world.money})`;
    }
    this.ui()?.setCursorHint(text, pointer.x, pointer.y, affordable);
  }

  private demolishAt(x: number, y: number): void {
    const result = this.world.demolish(x, y);
    if (!result.ok) {
      this.hint(result.reason);
      Sound.error();
    }
  }

  // ---------------------------------------------------------------------------
  // Постройка, конвейеры, удаление
  // ---------------------------------------------------------------------------

  /**
   * Где встанет постройка под курсором. Бур «прилипает» к месторождению, остальные постройки —
   * к лентам рядом с курсором (тогда направление берётся от ленты, см. sim/OverBelts.ts).
   */
  private buildPlacement(): BuildPlacement | null {
    if (!this.buildType) return null;
    const over = overBeltPlacement(this.world, this.buildType, this.hoverX, this.hoverY);
    if (over) return { ...over, overBelts: true };
    if (this.buildType === 'drill') {
      const index = this.world.depositAt(this.hoverX, this.hoverY);
      if (index >= 0) {
        const d = DEPOSITS[index];
        if (this.drillAutoDir) this.rotation = dirToBase(d.x + 1, d.y + 1);
        return { x: d.x, y: d.y, dir: this.rotation, overBelts: false };
      }
    }
    const half = (BUILDINGS[this.buildType].size - 1) / 2;
    return { x: this.hoverX - half, y: this.hoverY - half, dir: this.rotation, overBelts: false };
  }

  private checkPlacement(type: BuildingType, p: BuildPlacement): PlaceCheck {
    return p.overBelts ? checkPlaceOverBelts(this.world, type, p.x, p.y, p.dir) : this.world.checkPlace(type, p.x, p.y);
  }

  private placeSelected(): void {
    const origin = this.buildPlacement();
    if (!origin || !this.buildType) return;
    const result = origin.overBelts
      ? this.world.placeOverBelts(this.buildType, origin.x, origin.y, origin.dir)
      : this.world.placeBuilding(this.buildType, origin.x, origin.y, origin.dir);
    if (!result.ok) {
      this.hint(result.reason);
      Sound.error();
      return;
    }
    Sound.place();
    if (isMachineType(this.buildType)) {
      track('building_placed', { building: this.buildType, level: this.world.level, play_time_sec: Math.round(this.world.playTime) });
    }
    // Здание с выбираемым рецептом: сразу открываем окно выбора.
    const placed = this.world.cellAt(origin.x, origin.y);
    if (placed !== null && placed !== 'base' && placed.kind === 'machine' && BUILDINGS[placed.type].recipeMode === 'select') {
      this.events.emit('pickRecipe', placed.id);
    }
  }

  /**
   * Путь протяжки от (sx, sy) до (ex, ey): Г-образный или в обход препятствий (см. sim/BeltRoute.ts).
   * Поиск обхода не самый дешёвый, поэтому результат запоминается, пока не сдвинется курсор или мир.
   */
  private currentRoute(sx: number, sy: number, ex: number, ey: number, fallbackDir: Dir): PathCell[] {
    const key = `${sx},${sy},${ex},${ey},${fallbackDir},${this.world.version}`;
    if (key !== this.routeKey) {
      this.routeKey = key;
      this.route = planBeltRoute(this.world, sx, sy, ex, ey, fallbackDir);
    }
    return this.route;
  }

  /**
   * Лента до клетки под курсором (hx, hy). Концы «прилипают» к портам зданий:
   * без протяжки и в начале — к выходу, в конце протяжки — к ближайшему входу.
   */
  private beltPlan(hx: number, hy: number): BeltPlan {
    const machineAt = (x: number, y: number): Machine | null => {
      const c = this.world.cellAt(x, y);
      return c !== null && c !== 'base' && c.kind === 'machine' ? c : null;
    };
    if (this.drag?.kind !== 'belt') {
      const start = snapToPort(this.world, hx, hy, 'start');
      return { cells: [start ?? { x: hx, y: hy, dir: this.rotation }], target: start ? machineAt(hx, hy) : null };
    }
    const { startX: sx, startY: sy, startDir } = this.drag;
    const hovered = machineAt(hx, hy);
    if (hovered && startDir !== null) {
      // Курсор ещё над зданием, от выхода которого начата протяжка: это клик — одна клетка у выхода.
      const fromHovered = outputPorts(hovered).map(outsidePort).some((o) => o.x === sx && o.y === sy);
      if (fromHovered) return { cells: [{ x: sx, y: sy, dir: startDir }], target: hovered };
    }
    const end = snapToPort(this.world, hx, hy, 'end', sx, sy);
    const path = this.currentRoute(sx, sy, end ? end.x : hx, end ? end.y : hy, startDir ?? this.rotation);
    if (!end) return { cells: path, target: null };
    // Последняя клетка смотрит прямо во вход (копия — запомненный путь не трогаем).
    const last = { ...path[path.length - 1], dir: end.dir };
    return { cells: [...path.slice(0, -1), last], target: hovered };
  }

  /**
   * Ставит ленту по пути протяжки (или одну клетку при простом клике). Чужие ленты поперёк пути
   * пересекаются мостом (если мосты открыты). Клик по ленте другого цвета только перекрашивает её.
   */
  private placeBeltPath(path: PathCell[]): void {
    // Клик по ленте другого цвета перекрашивает её, а с быстрым покрасом — всю её цепочку.
    if (path.length === 1) {
      const { x, y } = path[0];
      const painted = isQuickPaintOn() ? this.world.recolorBeltChain(x, y, this.beltColor) > 0 : this.world.recolorBelt(x, y, this.beltColor);
      if (painted) {
        Sound.click();
        return;
      }
    }
    let placed = 0;
    let firstError = '';
    path.forEach((c, i) => {
      const crossing = crossesByBridge(this.world, path, i);
      const cell = this.world.cellAt(c.x, c.y);
      if (crossing && cell !== null && cell !== 'base' && cell.kind === 'bridge') return; // мост уже стоит
      const r = crossing ? this.world.placeBridgeOver(c.x, c.y, c.dir) : this.world.placeBelt(c.x, c.y, c.dir, this.beltColor);
      if (r.ok) placed++;
      else if (!firstError) firstError = r.reason;
    });
    if (path.length > 1) this.rotation = path[path.length - 1].dir;
    if (firstError) {
      this.hint(firstError);
      if (placed === 0) Sound.error();
    }
    if (placed > 0) Sound.place();
  }

  private deleteAt(x: number, y: number, explain: boolean): void {
    const cell = this.world.cellAt(x, y);
    if (cell === 'base') {
      if (explain) this.hint('Базу удалить нельзя');
      return;
    }
    if (cell === null) {
      // Препятствие сносится только кликом (не протяжкой), за монеты.
      if (explain && this.world.obstacleIndexAt(x, y) >= 0) this.demolishAt(x, y);
      else if (explain && this.world.depositAt(x, y) >= 0) this.hint('Месторождение удалить нельзя');
      return;
    }
    // Быстрое удаление: клик или протяжка по ленте убирает всю её цепочку.
    if (cell.kind === 'belt' && isQuickDeleteOn()) {
      if (this.world.removeBeltChain(x, y) > 0) Sound.remove();
      return;
    }
    if (this.world.remove(x, y)) {
      Sound.remove();
      this.events.emit('removed', cell.id);
    }
  }

  private hint(text: string): void {
    this.events.emit('hint', text);
  }

  // ---------------------------------------------------------------------------
  // «Призраки» и подсветка
  // ---------------------------------------------------------------------------

  private updateGhost(overUi: boolean): void {
    this.hoverRect.setVisible(false);
    for (const g of this.beltGhosts) g.setVisible(false);
    for (const g of this.bridgeGhosts) g.setVisible(false);
    if (this.ghost) this.ghost.setVisible(false);
    if (overUi && !this.drag) return;

    if (this.mode === 'build' && this.buildType) {
      const origin = this.buildPlacement();
      if (!origin) return;
      const ghost = this.getGhost(this.buildType, origin.dir);
      const ok = this.checkPlacement(this.buildType, origin).ok;
      ghost.setPosition(origin.x * CELL, origin.y * CELL).setVisible(true);
      for (const child of ghost.list) {
        if (child instanceof Phaser.GameObjects.Image) child.setTint(ok ? 0x9cffaa : 0xff6b6b);
        // Подложка: зелёная — можно поставить, красная — нельзя.
        if (child instanceof Phaser.GameObjects.Rectangle) {
          child.setFillStyle(ok ? COLORS.good : COLORS.bad, 0.25).setStrokeStyle(2, ok ? COLORS.good : COLORS.bad, 0.9);
        }
      }
      return;
    }

    if (this.mode === 'belt') {
      const plan = this.beltPlan(this.hoverX, this.hoverY);
      const path = plan.cells;
      // Лента «прилипла» к зданию — обводим его, чтобы было видно, к чему она подключится.
      if (plan.target) {
        const t = plan.target;
        this.hoverRect.setPosition(t.x * CELL, t.y * CELL).setSize(t.size * CELL, t.size * CELL)
          .setStrokeStyle(2, COLORS.accent, 0.9).setVisible(true);
      }
      let bridges = 0;
      path.forEach((c, i) => {
        if (i >= this.beltGhosts.length) {
          this.beltGhosts.push(this.add.image(0, 0, beltTexture('straight', 0, 0)).setDepth(DEPTH.ghost).setAlpha(0.7));
        }
        // Пересечение чужой ленты: на этом месте встанет мост.
        if (crossesByBridge(this.world, path, i)) {
          if (bridges >= this.bridgeGhosts.length) {
            this.bridgeGhosts.push(this.add.image(0, 0, 'bridge').setDepth(DEPTH.ghost).setAlpha(0.8));
          }
          this.bridgeGhosts[bridges++].setPosition((c.x + 0.5) * CELL, (c.y + 0.5) * CELL).setTint(0x9cffaa).setVisible(true);
          return;
        }
        // Форма — по тому же правилу, что у настоящей ленты: вход от предыдущей клетки пути
        // плюс то, что уже подаёт в эту клетку (например, выход бура сбоку от первой клетки).
        const virtual: Belt = { kind: 'belt', id: -1, x: c.x, y: c.y, dir: c.dir, color: this.beltColor, items: [] };
        const shape = beltShape(this.world, virtual, i > 0 ? opposite(path[i - 1].dir) : null);
        const ok = canLayBelt(this.world, c.x, c.y);
        this.beltGhosts[i]
          .setTexture(beltTexture(shape, this.beltColor, 0))
          .setPosition((c.x + 0.5) * CELL, (c.y + 0.5) * CELL)
          .setAngle(c.dir * 90)
          .setTint(ok ? 0x9cffaa : 0xff6b6b)
          .setVisible(true);
      });
      return;
    }

    // Обычный режим и удаление: подсветка клетки или объекта под курсором.
    const cell = this.world.cellAt(this.hoverX, this.hoverY);
    let x = this.hoverX;
    let y = this.hoverY;
    let size = 1;
    if (cell === 'base') {
      x = BASE_X;
      y = BASE_Y;
      size = BASE_SIZE;
    } else if (cell !== null) {
      x = cell.x;
      y = cell.y;
      size = cell.kind === 'machine' ? cell.size : 1;
    }
    if (!this.world.inBounds(this.hoverX, this.hoverY)) return;
    const color = this.mode === 'delete' ? COLORS.bad : 0xffffff;
    this.hoverRect.setPosition(x * CELL, y * CELL).setSize(size * CELL, size * CELL)
      .setStrokeStyle(2, color, this.mode === 'delete' ? 0.9 : 0.35).setVisible(true);
  }

  /** Призрак здания: корпус + стрелки портов. Пересоздаётся при смене типа или поворота. */
  private getGhost(type: BuildingType, dir: Dir): Phaser.GameObjects.Container {
    const key = `${type}:${dir}`;
    if (this.ghost && this.ghostKey === key) return this.ghost;
    this.ghost?.destroy();
    this.ghostKey = key;
    const size = BUILDINGS[type].size;
    const c = this.add.container(0, 0).setDepth(DEPTH.ghost).setAlpha(0.75);
    const center = (size * CELL) / 2;
    c.add(this.add.rectangle(0, 0, size * CELL, size * CELL).setOrigin(0, 0));
    if (isMachineType(type)) {
      c.add(this.add.image(center, center, `bld_${type}`));
      c.add(createPortArrows(this, { x: 0, y: 0, size, dir, type }, DEPTH.ghost).map((p) => p.img));
    } else {
      const img = this.add.image(center, center, type);
      if (type !== 'bridge') img.setAngle(dir * 90);
      c.add(img);
    }
    this.ghost = c;
    return c;
  }

  // ---------------------------------------------------------------------------
  // Сохранение и выход в меню
  // ---------------------------------------------------------------------------

  save(): void {
    saveGame(this.world, this.getCameraState());
  }

  /** Пауза: игра и HUD останавливаются (но остаются видны), поверх открывается PauseScene. */
  openPause(): void {
    if (this.scene.isActive('PauseScene')) return;
    this.drag = null;
    this.scene.pause();
    this.scene.pause('UIScene');
    this.scene.launch('PauseScene');
    this.scene.bringToTop('PauseScene');
  }

  /** Из окна паузы: сохранить и выйти на стартовый экран. */
  exitToMenu(): void {
    this.save();
    this.scene.stop('PauseScene');
    this.scene.stop('UIScene');
    this.scene.start('MenuScene');
  }

  /** Из окна паузы: «Рестарт» — стереть сохранение и начать новую игру с нуля. */
  restartGame(): void {
    track('restart', { level: this.world.level, phase: this.world.phase, play_time_sec: Math.round(this.world.playTime) });
    clearSave();
    this.scene.stop('PauseScene');
    this.scene.stop('UIScene');
    this.scene.restart({ load: false });
  }
}

// ---------------------------------------------------------------------------
// Вспомогательные функции
// ---------------------------------------------------------------------------

/** Клетки на отрезке (для удаления протяжкой без пропусков при быстром движении мыши). */
function lineCells(x0: number, y0: number, x1: number, y1: number): { x: number; y: number }[] {
  const cells: { x: number; y: number }[] = [];
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 1; i <= steps; i++) {
    cells.push({ x: Math.round(x0 + ((x1 - x0) * i) / steps), y: Math.round(y0 + ((y1 - y0) * i) / steps) });
  }
  return cells;
}

/** Направление от точки (x, y) к центру базы — так бур по умолчанию «смотрит» выходом на базу. */
function dirToBase(x: number, y: number): Dir {
  const dx = BASE_X + (BASE_SIZE - 1) / 2 - x;
  const dy = BASE_Y + (BASE_SIZE - 1) / 2 - y;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 1 : 3;
  return dy > 0 ? 2 : 0;
}
