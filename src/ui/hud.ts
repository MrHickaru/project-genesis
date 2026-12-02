import { getAffectState } from "../sim/affect.ts";
import { getLifeStage, getWorkMetabolicMultipliers } from "../sim/behavior.ts";
import { SIM_CONFIG } from "../sim/config.ts";
import { getEcologicalPhase, getFertilityMultiplier } from "../sim/ecology.ts";
import { getHearthStatus, getPreferredHearthId } from "../sim/hearth.ts";
import { DivineTool, JournalEntry, SpatialMemory, WorldState } from "../sim/types.ts";
import { getCurrentSeason, getWeatherFertilityMultiplier } from "../sim/weather.ts";
import { formatSimTime, getWorldStats } from "../sim/world.ts";

export interface HudCallbacks {
  onSelectTool: (tool: DivineTool) => void;
  onTogglePause: () => void;
  onSetSpeed: (speed: number) => void;
  onToggleSound: () => void;
  onSave: () => void;
  onLoad: () => void;
  onExport: () => void;
  onImportFile: (file: File) => void;
  onConfirmNewWorld: () => void;
  onSelectCreature: (creatureId: string | null) => void;
  onSelectHearth: (hearthId: string | null) => void;
  onToggleFollow: () => void;
  onToggleMemoryOverlay: () => void;
  onRenameCreature: (creatureId: string, newName: string) => void;
  onRenameHearth: (hearthId: string, newName: string) => void;
}

export class HudController {
  private statPop = document.getElementById("stat-population")!;
  private statBirths = document.getElementById("stat-births")!;
  private statDeaths = document.getElementById("stat-deaths")!;
  private statGen = document.getElementById("stat-generation")!;
  private statTime = document.getElementById("stat-time")!;
  private statHearths = document.getElementById("stat-hearths")!;
  private statEcology = document.getElementById("stat-ecology")!;
  private saveStatus = document.getElementById("save-status")!;

  private btnPause = document.getElementById("btn-pause")!;
  private pauseIcon = document.getElementById("pause-icon")!;
  private speedBtns = Array.from(document.querySelectorAll<HTMLButtonElement>(".speed-btn"));
  private toolBtns = Array.from(document.querySelectorAll<HTMLButtonElement>(".tool-btn"));

  private inspectorPanel = document.getElementById("inspector-panel")!;
  private inspSwatch = document.getElementById("insp-swatch")!;
  private inspName = document.getElementById("insp-name")!;
  private btnRename = document.getElementById("btn-rename") as HTMLButtonElement;
  private renameForm = document.getElementById("rename-form") as HTMLFormElement;
  private renameInput = document.getElementById("rename-input") as HTMLInputElement;
  private inspSubtitle = document.getElementById("insp-subtitle")!;
  private inspDeadBanner = document.getElementById("insp-dead-banner")!;
  private inspActivity = document.getElementById("insp-activity")!;
  private inspMotivation = document.getElementById("insp-motivation")!;
  private inspAffectBadge = document.getElementById("insp-affect-badge")!;
  private inspComfortVal = document.getElementById("insp-comfort-val")!;
  private inspStressVal = document.getElementById("insp-stress-val")!;
  private inspHealthVal = document.getElementById("insp-health-val")!;
  private inspHealthBar = document.getElementById("insp-health-bar")!;
  private inspHungerVal = document.getElementById("insp-hunger-val")!;
  private inspHungerBar = document.getElementById("insp-hunger-bar")!;
  private inspThirstVal = document.getElementById("insp-thirst-val")!;
  private inspThirstBar = document.getElementById("insp-thirst-bar")!;
  private inspEnergyVal = document.getElementById("insp-energy-val")!;
  private inspEnergyBar = document.getElementById("insp-energy-bar")!;
  private inspAge = document.getElementById("insp-age")!;
  private inspOffspring = document.getElementById("insp-offspring")!;
  private inspSpeed = document.getElementById("insp-speed")!;
  private inspCuriosity = document.getElementById("insp-curiosity")!;
  private inspParents = document.getElementById("insp-parents")!;
  private inspProvSummary = document.getElementById("insp-provisioning-summary")!;
  private inspProvMeta = document.getElementById("insp-provisioning-meta")!;
  private inspSocialSummary = document.getElementById("insp-social-summary")!;
  private inspBonds = document.getElementById("insp-bonds")!;
  private inspMemories = document.getElementById("insp-memories")!;
  private inspJournal = document.getElementById("insp-journal")!;
  private activeInspectedId: string | null = null;

  private hearthPanel = document.getElementById("hearth-panel")!;
  private hearthName = document.getElementById("hearth-name")!;
  private btnRenameHearth = document.getElementById("btn-rename-hearth") as HTMLButtonElement;
  private renameHearthForm = document.getElementById("rename-hearth-form") as HTMLFormElement;
  private renameHearthInput = document.getElementById("rename-hearth-input") as HTMLInputElement;
  private hearthSubtitle = document.getElementById("hearth-subtitle")!;
  private hearthReserveVal = document.getElementById("hearth-reserve-val")!;
  private hearthReserveBar = document.getElementById("hearth-reserve-bar")!;
  private hearthDeposited = document.getElementById("hearth-deposited")!;
  private hearthConsumed = document.getElementById("hearth-consumed")!;
  private hearthSpoiled = document.getElementById("hearth-spoiled")!;
  private hearthAge = document.getElementById("hearth-age")!;
  private hearthFounder = document.getElementById("hearth-founder")!;
  private hearthContributors = document.getElementById("hearth-contributors")!;
  private activeHearthId: string | null = null;
  private btnFollow = document.getElementById("btn-follow") as HTMLButtonElement;
  private btnMemoryOverlay = document.getElementById("btn-memory-overlay") as HTMLButtonElement;
  private btnSound = document.getElementById("btn-sound") as HTMLButtonElement;

  private chroniclePanel = document.getElementById("chronicle-panel")!;
  private eventLogList = document.getElementById("event-log-list")!;
  private lastRenderedEventId: string | null = null;

  private modalBackdrop = document.getElementById("modal-backdrop")!;
  private toastContainer = document.getElementById("toast-container")!;
  private importInput = document.getElementById("import-file-input") as HTMLInputElement;

  constructor(private cb: HudCallbacks) {
    this.bindEvents();
  }

  private bindEvents(): void {
    this.btnPause.addEventListener("click", () => this.cb.onTogglePause());

    for (const btn of this.speedBtns) {
      btn.addEventListener("click", () => {
        const speed = Number(btn.dataset.speed ?? "1");
        this.cb.onSetSpeed(speed);
      });
    }

    for (const btn of this.toolBtns) {
      btn.addEventListener("click", () => {
        const tool = (btn.dataset.tool ?? "inspect") as DivineTool;
        this.cb.onSelectTool(tool);
      });
    }

    document.getElementById("btn-close-inspector")!.addEventListener("click", () => {
      this.cb.onSelectCreature(null);
    });

    this.btnFollow.addEventListener("click", () => {
      this.cb.onToggleFollow();
    });

    this.btnMemoryOverlay.addEventListener("click", () => {
      this.cb.onToggleMemoryOverlay();
    });

    this.btnSound.addEventListener("click", () => {
      this.cb.onToggleSound();
    });

    this.btnRename.addEventListener("click", () => {
      if (!this.activeInspectedId) return;
      this.renameInput.value = this.inspName.textContent ?? "";
      this.inspName.parentElement?.classList.add("hidden");
      this.renameForm.classList.remove("hidden");
      this.renameInput.focus();
      this.renameInput.select();
    });

    this.renameForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (this.activeInspectedId) {
        this.cb.onRenameCreature(this.activeInspectedId, this.renameInput.value);
      }
      this.renameForm.classList.add("hidden");
      this.inspName.parentElement?.classList.remove("hidden");
    });

    this.renameInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        this.renameForm.classList.add("hidden");
        this.inspName.parentElement?.classList.remove("hidden");
      }
    });

    document.getElementById("btn-close-hearth")!.addEventListener("click", () => {
      this.cb.onSelectHearth(null);
    });

    this.btnRenameHearth.addEventListener("click", () => {
      if (!this.activeHearthId) return;
      this.renameHearthInput.value = this.hearthName.textContent ?? "";
      this.hearthName.parentElement?.classList.add("hidden");
      this.renameHearthForm.classList.remove("hidden");
      this.renameHearthInput.focus();
      this.renameHearthInput.select();
    });

    this.renameHearthForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (this.activeHearthId) {
        this.cb.onRenameHearth(this.activeHearthId, this.renameHearthInput.value);
      }
      this.renameHearthForm.classList.add("hidden");
      this.hearthName.parentElement?.classList.remove("hidden");
    });

    this.renameHearthInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        this.renameHearthForm.classList.add("hidden");
        this.hearthName.parentElement?.classList.remove("hidden");
      }
    });

    document.getElementById("btn-toggle-log")!.addEventListener("click", (e) => {
      this.chroniclePanel.classList.toggle("collapsed");
      const btn = e.currentTarget as HTMLButtonElement;
      btn.textContent = this.chroniclePanel.classList.contains("collapsed") ? "▸" : "▾";
    });

    document.getElementById("btn-save")!.addEventListener("click", () => this.cb.onSave());
    document.getElementById("btn-load")!.addEventListener("click", () => this.cb.onLoad());
    document.getElementById("btn-export")!.addEventListener("click", () => this.cb.onExport());
    document.getElementById("btn-import")!.addEventListener("click", () => {
      this.importInput.value = "";
      this.importInput.click();
    });

    this.importInput.addEventListener("change", () => {
      const file = this.importInput.files?.[0];
      if (file) this.cb.onImportFile(file);
    });

    document.getElementById("btn-new-world")!.addEventListener("click", () => {
      this.modalBackdrop.classList.remove("hidden");
    });
    document.getElementById("modal-cancel")!.addEventListener("click", () => {
      this.modalBackdrop.classList.add("hidden");
    });
    document.getElementById("modal-confirm")!.addEventListener("click", () => {
      this.modalBackdrop.classList.add("hidden");
      this.cb.onConfirmNewWorld();
    });
  }

  setActiveTool(tool: DivineTool, canvas: HTMLCanvasElement): void {
    for (const btn of this.toolBtns) {
      btn.classList.toggle("active", btn.dataset.tool === tool);
    }
    canvas.classList.toggle("tool-active", tool !== "inspect");
  }

  updateTimeState(paused: boolean, speed: number): void {
    this.btnPause.classList.toggle("paused", paused);
    this.pauseIcon.textContent = paused ? "▶" : "❚❚";
    for (const btn of this.speedBtns) {
      btn.classList.toggle("active", Number(btn.dataset.speed) === speed);
    }
  }

  updateSoundState(enabled: boolean): void {
    this.btnSound.textContent = enabled ? "🔊" : "🔇";
    this.btnSound.classList.toggle("active", enabled);
  }

  setSaveStatus(text: string): void {
    this.saveStatus.textContent = text;
  }

  showToast(message: string): void {
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = message;
    this.toastContainer.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 2600);
  }

  update(
    world: WorldState,
    selectedCreatureId: string | null,
    selectedHearthId: string | null,
    following: boolean,
    showMemoryOverlay: boolean,
  ): void {
    const stats = getWorldStats(world);
    this.statPop.textContent = String(stats.livingCount);
    this.statBirths.textContent = String(stats.totalBirths);
    this.statDeaths.textContent = String(stats.totalDeaths);
    this.statGen.textContent = String(stats.highestGeneration);
    this.statTime.textContent = formatSimTime(stats.simTimeSeconds);
    const activeHearths = world.hearths.filter(
      (h) => getHearthStatus(world, h) !== "Abandoned",
    );
    const totalStored = world.hearths.reduce((sum, h) => sum + h.storedFood.length, 0);
    this.statHearths.textContent =
      activeHearths.length > 0
        ? `${activeHearths.length} (${totalStored}🫐)`
        : "0";
    const ecoPhase = getEcologicalPhase(world);
    const ecoMult = getFertilityMultiplier(world) * getWeatherFertilityMultiplier(world);
    const season = getCurrentSeason(world);
    const weatherKind = world.weather?.kind ?? "Clear";
    const weatherLabel =
      weatherKind === "ColdSnap"
        ? "Cold Snap"
        : weatherKind === "DrySpell"
          ? "Dry Spell"
          : weatherKind;
    const tempStr =
      world.weather !== undefined ? ` · ${Math.round(world.weather.temperatureC)}°C` : "";
    this.statEcology.textContent = `${season} · ${weatherLabel}${tempStr}`;
    this.statEcology.title = `${ecoPhase} (${ecoMult.toFixed(2)}× berry growth)`;

    this.updateInspector(world, selectedCreatureId, following, showMemoryOverlay);
    this.updateHearthInspector(world, selectedCreatureId ? null : selectedHearthId);
    this.updateEventLog(world);
  }

  private updateInspector(
    world: WorldState,
    selectedCreatureId: string | null,
    following: boolean,
    showMemoryOverlay: boolean,
  ): void {
    if (!selectedCreatureId) {
      this.activeInspectedId = null;
      this.renameForm.classList.add("hidden");
      this.inspName.parentElement?.classList.remove("hidden");
      this.inspectorPanel.classList.add("hidden");
      return;
    }

    const living = world.creatures.find((c) => c.id === selectedCreatureId);
    const record = world.lineage[selectedCreatureId];

    if (!living && !record) {
      this.activeInspectedId = null;
      this.renameForm.classList.add("hidden");
      this.inspName.parentElement?.classList.remove("hidden");
      this.inspectorPanel.classList.add("hidden");
      return;
    }

    if (this.activeInspectedId !== selectedCreatureId) {
      this.renameForm.classList.add("hidden");
      this.inspName.parentElement?.classList.remove("hidden");
    }
    this.activeInspectedId = selectedCreatureId;
    this.btnRename.style.display = living ? "inline-block" : "none";

    this.inspectorPanel.classList.remove("hidden");
    this.btnFollow.classList.toggle("active", following && Boolean(living));
    this.btnFollow.disabled = !living;
    this.btnMemoryOverlay.classList.toggle("active", showMemoryOverlay && Boolean(living));
    this.btnMemoryOverlay.disabled = !living;

    if (living) {
      this.inspDeadBanner.classList.add("hidden");
      this.inspSwatch.style.background = `hsl(${living.traits.hue}, ${living.traits.saturation}%, 60%)`;
      this.inspName.textContent = living.name;
      this.inspSubtitle.textContent = `Gen ${living.generation} · ${getLifeStage(living)}`;
      this.inspActivity.textContent = living.activity;
      this.inspMotivation.textContent = living.motivation;

      const affectState = getAffectState(living.affect);
      this.inspAffectBadge.textContent = affectState;
      this.inspAffectBadge.className = `affect-badge ${affectState.toLowerCase()}`;
      this.inspComfortVal.textContent = `${Math.round(living.affect.comfort)}%`;
      this.inspStressVal.textContent = `${Math.round(living.affect.stress)}%`;

      const h = Math.round(living.health);
      const hu = Math.round(living.hunger);
      const th = Math.round(living.thirst);
      const en = Math.round(living.energy);

      this.inspHealthVal.textContent = `${h}%`;
      this.inspHealthBar.style.width = `${h}%`;

      this.inspHungerVal.textContent = `${hu}%`;
      this.inspHungerBar.style.width = `${hu}%`;

      this.inspThirstVal.textContent = `${th}%`;
      this.inspThirstBar.style.width = `${th}%`;

      this.inspEnergyVal.textContent = `${en}%`;
      this.inspEnergyBar.style.width = `${en}%`;

      const ageDays = (living.ageSeconds / SIM_CONFIG.DAY_SECONDS).toFixed(1);
      this.inspAge.textContent = `${ageDays} days`;
      this.inspOffspring.textContent = String(living.offspringCount);
      this.inspSpeed.textContent = `${Math.round(living.traits.speedGene * 100)}%`;
      this.inspCuriosity.textContent = `${Math.round(living.traits.curiosity * 100)}%`;

      this.renderParents(world, living.parentIds);
      this.renderProvisioning(world, living);
      this.renderSocial(world, living);
      this.renderMemories(world, living.memories, world.tileSize);
      this.renderJournal(living.journal);
    } else if (record) {
      // Viewing a deceased ancestor from lineage history
      this.inspSwatch.style.background = `hsl(${record.hue}, ${Math.max(20, record.saturation - 20)}%, 48%)`;
      this.inspName.textContent = record.name;
      this.inspSubtitle.textContent = `Gen ${record.generation} · Ancestor`;
      this.inspDeadBanner.classList.remove("hidden");
      const livedDays = record.deathTimeSeconds !== null
        ? ((record.deathTimeSeconds - record.birthTimeSeconds) / SIM_CONFIG.DAY_SECONDS).toFixed(1)
        : "?";
      this.inspDeadBanner.textContent = `Passed away (${record.deathCause ?? "unknown"}) after ${livedDays} days.`;
      this.inspActivity.textContent = "At rest in memory";
      this.inspMotivation.textContent = "Ancestral record";
      this.inspAffectBadge.textContent = "At Rest";
      this.inspAffectBadge.className = "affect-badge calm";
      this.inspComfortVal.textContent = "—";
      this.inspStressVal.textContent = "—";

      this.inspHealthVal.textContent = "0%";
      this.inspHealthBar.style.width = "0%";
      this.inspHungerVal.textContent = "—";
      this.inspHungerBar.style.width = "0%";
      this.inspThirstVal.textContent = "—";
      this.inspThirstBar.style.width = "0%";
      this.inspEnergyVal.textContent = "0%";
      this.inspEnergyBar.style.width = "0%";

      this.inspAge.textContent = `${livedDays} days`;
      this.inspOffspring.textContent = String(record.offspringCount);
      this.inspSpeed.textContent = "—";
      this.inspCuriosity.textContent = "—";

      this.renderParents(world, record.parentIds);
      this.inspSocialSummary.innerHTML = "";
      this.inspBonds.innerHTML = '<li class="empty-note">No active social bonds.</li>';
      this.renderMemories(world, [], world.tileSize);
      this.renderJournal(record.journal ?? []);
    }
  }

  private renderProvisioning(
    world: WorldState,
    creature: NonNullable<WorldState["creatures"][number]>,
  ): void {
    this.inspProvSummary.innerHTML = "";
    const prefId = getPreferredHearthId(creature);
    const prefHearth = prefId
      ? world.hearths.find((h) => h.id === prefId)
      : null;

    if (creature.carriedFood) {
      const chip = document.createElement("span");
      chip.className = "parent-link";
      chip.textContent = `Carrying ${creature.carriedFood.source} berry`;
      this.inspProvSummary.appendChild(chip);
    }

    if (prefHearth) {
      const btn = document.createElement("button");
      btn.className = "parent-link";
      btn.textContent = `Hearth: ${prefHearth.name}`;
      btn.addEventListener("click", () => {
        this.cb.onSelectCreature(null);
        this.cb.onSelectHearth(prefHearth.id);
      });
      this.inspProvSummary.appendChild(btn);
    } else if (!creature.carriedFood) {
      this.inspProvSummary.textContent = "No familiar hearth yet";
    }

    const mult = getWorkMetabolicMultipliers(world, creature);
    const costTag =
      mult.energy > 1 ? ` · Effort ${mult.energy.toFixed(2)}×` : "";
    this.inspProvMeta.textContent = `Deposited: ${creature.berriesDeposited} · From hearths: ${creature.berriesConsumedFromHearths}${costTag}`;
  }

  private updateHearthInspector(
    world: WorldState,
    selectedHearthId: string | null,
  ): void {
    if (!selectedHearthId) {
      this.activeHearthId = null;
      this.renameHearthForm.classList.add("hidden");
      this.hearthName.parentElement?.classList.remove("hidden");
      this.hearthPanel.classList.add("hidden");
      return;
    }

    const hearth = world.hearths.find((h) => h.id === selectedHearthId);
    if (!hearth) {
      this.activeHearthId = null;
      this.hearthPanel.classList.add("hidden");
      return;
    }

    if (this.activeHearthId !== selectedHearthId) {
      this.renameHearthForm.classList.add("hidden");
      this.hearthName.parentElement?.classList.remove("hidden");
    }
    this.activeHearthId = selectedHearthId;
    this.hearthPanel.classList.remove("hidden");

    const status = getHearthStatus(world, hearth);
    const tierLabel =
      hearth.totalDeposited >= 15
        ? "Thriving Hearth"
        : hearth.totalDeposited >= 5
        ? "Woven Nest"
        : "Camp Patch";
    this.hearthName.textContent = hearth.name;
    this.hearthSubtitle.textContent = `${tierLabel} · ${status}`;

    const count = hearth.storedFood.length;
    const cap = SIM_CONFIG.HEARTH_CAPACITY;
    this.hearthReserveVal.textContent = `${count} / ${cap}`;
    this.hearthReserveBar.style.width = `${Math.round((count / cap) * 100)}%`;

    this.hearthDeposited.textContent = String(hearth.totalDeposited);
    this.hearthConsumed.textContent = String(hearth.totalConsumed);
    this.hearthSpoiled.textContent = String(hearth.totalSpoiled);
    const foundedDay = Math.floor(hearth.createdAt / SIM_CONFIG.DAY_SECONDS) + 1;
    this.hearthAge.textContent = `Day ${foundedDay}`;

    this.hearthFounder.innerHTML = "";
    const founderRec = world.lineage[hearth.createdById];
    if (founderRec) {
      const alive = world.creatures.some(
        (c) => c.alive && c.id === hearth.createdById,
      );
      const btn = document.createElement("button");
      btn.className = "parent-link";
      btn.textContent = alive ? founderRec.name : `${founderRec.name} †`;
      btn.addEventListener("click", () => {
        this.cb.onSelectHearth(null);
        this.cb.onSelectCreature(hearth.createdById);
      });
      this.hearthFounder.appendChild(btn);
    } else {
      this.hearthFounder.textContent = "Unknown";
    }

    this.hearthContributors.innerHTML = "";
    if (hearth.contributors.length === 0) {
      this.hearthContributors.innerHTML =
        '<li class="empty-note">No contributors recorded.</li>';
      return;
    }

    const sorted = [...hearth.contributors]
      .sort((a, b) => b.depositedCount - a.depositedCount)
      .slice(0, 6);
    for (const contrib of sorted) {
      const rec = world.lineage[contrib.creatureId];
      const alive = world.creatures.some(
        (c) => c.alive && c.id === contrib.creatureId,
      );
      const li = document.createElement("li");
      li.className = "memory-item";

      const btn = document.createElement("button");
      btn.className = "parent-link";
      btn.textContent = rec
        ? alive
          ? rec.name
          : `${rec.name} †`
        : contrib.creatureId;
      btn.addEventListener("click", () => {
        this.cb.onSelectHearth(null);
        this.cb.onSelectCreature(contrib.creatureId);
      });

      const meta = document.createElement("span");
      meta.className = "memory-meta";
      meta.textContent = `${contrib.depositedCount} berries`;

      li.appendChild(btn);
      li.appendChild(meta);
      this.hearthContributors.appendChild(li);
    }
  }

  private renderSocial(
    world: WorldState,
    creature: NonNullable<WorldState["creatures"][number]>,
  ): void {
    this.inspSocialSummary.innerHTML = "";
    this.inspBonds.innerHTML = "";

    if (creature.primaryCaregiverId) {
      const cg = world.lineage[creature.primaryCaregiverId];
      if (cg) {
        const btn = document.createElement("button");
        btn.className = "parent-link";
        btn.textContent = `Caregiver: ${cg.name}`;
        btn.addEventListener("click", () => this.cb.onSelectCreature(cg.id));
        this.inspSocialSummary.appendChild(btn);
      }
    }

    const livingOffspring = world.creatures.filter(
      (c) => c.alive && c.parentIds.includes(creature.id),
    );
    for (const child of livingOffspring.slice(0, 4)) {
      const btn = document.createElement("button");
      btn.className = "parent-link";
      btn.textContent = `Offspring: ${child.name}`;
      btn.addEventListener("click", () => this.cb.onSelectCreature(child.id));
      this.inspSocialSummary.appendChild(btn);
    }

    const sortedBonds = [...creature.socialBonds]
      .filter((b) => b.familiarity >= 8 || b.attachment >= 15)
      .sort(
        (a, b) =>
          b.attachment * 0.6 + b.familiarity * 0.4 -
          (a.attachment * 0.6 + a.familiarity * 0.4),
      )
      .slice(0, 5);

    if (sortedBonds.length === 0) {
      const li = document.createElement("li");
      li.className = "empty-note";
      li.textContent = "No familiar companions yet.";
      this.inspBonds.appendChild(li);
      return;
    }

    for (const bond of sortedBonds) {
      const rec = world.lineage[bond.targetId];
      const alive = world.creatures.some((c) => c.alive && c.id === bond.targetId);
      const name = rec ? (alive ? rec.name : `${rec.name} †`) : bond.targetId;
      const tag =
        creature.primaryCaregiverId === bond.targetId
          ? "Caregiver"
          : bond.attachment >= 60
          ? "Strong attachment"
          : bond.familiarity >= 35
          ? "Familiar"
          : "Acquainted";

      const li = document.createElement("li");
      li.className = "memory-item";

      const btn = document.createElement("button");
      btn.className = "parent-link";
      btn.textContent = name;
      btn.addEventListener("click", () => this.cb.onSelectCreature(bond.targetId));

      const meta = document.createElement("span");
      meta.className = "memory-meta";
      meta.textContent = `${tag} · Fam ${Math.round(bond.familiarity)}% · Att ${Math.round(bond.attachment)}%`;

      li.appendChild(btn);
      li.appendChild(meta);
      this.inspBonds.appendChild(li);
    }
  }

  private renderMemories(
    world: WorldState,
    memories: SpatialMemory[],
    tileSize: number,
  ): void {
    this.inspMemories.innerHTML = "";
    if (memories.length === 0) {
      const li = document.createElement("li");
      li.className = "empty-note";
      li.textContent = "No strong spatial associations yet.";
      this.inspMemories.appendChild(li);
      return;
    }

    const sorted = [...memories]
      .sort(
        (a, b) =>
          b.strength * b.reliability - a.strength * a.reliability,
      )
      .slice(0, 5);

    const labels: Record<SpatialMemory["category"], string> = {
      food: "Food spot",
      water: "Water edge",
      restorative: "Restful spot",
      distress: "Hardship spot",
    };

    for (const mem of sorted) {
      const li = document.createElement("li");
      li.className = "memory-item";

      const tx = Math.floor(mem.x / tileSize);
      const ty = Math.floor(mem.y / tileSize);
      const sourceName = mem.learnedFromId
        ? world.lineage[mem.learnedFromId]?.name ?? "another"
        : null;
      const provText =
        mem.origin === "observed"
          ? `Observed (${sourceName ?? "other"})${mem.personallyVerified ? " · Verified" : " · Unverified"}`
          : mem.origin === "legacy"
          ? "Legacy"
          : "Personal";

      const left = document.createElement("span");
      left.textContent = `${labels[mem.category]} (${tx},${ty})`;

      const right = document.createElement("span");
      right.className = "memory-meta";
      right.textContent = `${provText} · ${Math.round(mem.reliability * 100)}% rel`;

      li.appendChild(left);
      li.appendChild(right);
      this.inspMemories.appendChild(li);
    }
  }

  private renderJournal(entries: JournalEntry[]): void {
    this.inspJournal.innerHTML = "";
    if (entries.length === 0) {
      const li = document.createElement("li");
      li.className = "empty-note";
      li.textContent = "No recorded moments yet.";
      this.inspJournal.appendChild(li);
      return;
    }

    for (const entry of entries.slice(0, 12)) {
      const li = document.createElement("li");
      li.className = "journal-item";
      const day = Math.floor(entry.timeSeconds / SIM_CONFIG.DAY_SECONDS) + 1;
      li.textContent = `D${day} · ${entry.text}`;
      this.inspJournal.appendChild(li);
    }
  }

  private renderParents(world: WorldState, parentIds: string[]): void {
    this.inspParents.innerHTML = "";
    if (parentIds.length === 0) {
      this.inspParents.textContent = "First-born (no parents)";
      return;
    }

    for (const pid of parentIds) {
      const parentRec = world.lineage[pid];
      const btn = document.createElement("button");
      btn.className = "parent-link";
      if (parentRec) {
        const alive = world.creatures.some((c) => c.id === pid && c.alive);
        btn.textContent = alive ? parentRec.name : `${parentRec.name} †`;
        btn.addEventListener("click", () => this.cb.onSelectCreature(pid));
      } else {
        btn.textContent = pid;
        btn.disabled = true;
      }
      this.inspParents.appendChild(btn);
    }
  }

  private updateEventLog(world: WorldState): void {
    const latestId = world.events[0]?.id ?? null;
    if (latestId === this.lastRenderedEventId) return;
    this.lastRenderedEventId = latestId;

    this.eventLogList.innerHTML = "";
    for (const evt of world.events.slice(0, 35)) {
      const li = document.createElement("li");
      li.className = `event-item ${evt.category}`;
      const day = Math.floor(evt.timeSeconds / SIM_CONFIG.DAY_SECONDS) + 1;

      const timeSpan = document.createElement("span");
      timeSpan.className = "event-time";
      timeSpan.textContent = `D${day}`;

      li.appendChild(timeSpan);
      li.appendChild(document.createTextNode(evt.message));

      if (evt.creatureId) {
        li.addEventListener("click", () => {
          this.cb.onSelectCreature(evt.creatureId ?? null);
        });
      }
      this.eventLogList.appendChild(li);
    }
  }
}
