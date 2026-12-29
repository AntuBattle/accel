import * as m from "@shared/i18n/messages.generated";
import type { HomeDevices } from "../devices/homeDevices";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { TaskService } from "../tasks/taskService";
import { MemoryWarningCards } from "./memoryWarningCards";

/** Puts each computer's memory warning on a card, and carries its stop back to that computer. */
export function startHomeMemoryWarnings({
  homeName,
  supervisor,
  tasks,
  homeDevices,
}: {
  homeName: () => string;
  supervisor: Pick<CrewSupervisor, "cards" | "hostOps">;
  tasks: Pick<TaskService, "get">;
  homeDevices: Pick<HomeDevices, "pairing" | "computerLoads">;
}): void {
  const { computerLoads, pairing } = homeDevices;
  const warnings = new MemoryWarningCards({
    raise: (card) => supervisor.cards.hostCards.raiseHostCard(card),
    withdraw: (id) => supervisor.cards.hostCards.withdrawHostCard(id, "memory-warning-ended"),
    chosen: (id) => supervisor.cards.chosenAction(id),
    task: (taskId) => tasks.get(taskId) ?? undefined,
    computerName: (computerId) =>
      computerId === null
        ? homeName() || m.placeThisComputer()
        : (pairing.list().find((device) => device.id === computerId)?.name ?? computerId),
    stop: (computerId, key, why) => computerLoads.stopWarned(computerId, key, why),
  });
  warnings.restore([...supervisor.cards.values()]);
  supervisor.hostOps.setMemoryWarnings(warnings);
  computerLoads.onWarning((computerId, warning) => warnings.observe(computerId, warning));
}
