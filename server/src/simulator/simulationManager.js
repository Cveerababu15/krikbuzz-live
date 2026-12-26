import { DEMO_MATCH_PUBLIC_ID } from '../models/Match.js';
import { listLiveMatchIds } from '../services/matchService.js';
import { createOwnerId } from '../services/simulatorLeaseService.js';
import { createMatchSimulator } from './matchSimulator.js';
import { deliveryEvents } from '../events/deliveryEvents.js';

// Keeps at most one simulator loop per match in this process. Across processes
// the lease decides which loop may actually commit deliveries.
export function createSimulationManager({ ownerId = createOwnerId(), ...simulatorDefaults } = {}) {
  const simulators = new Map();
  // Set when shutdown() begins and never cleared: once the process is
  // shutting down, a late request or startup step cannot add a new loop.
  let shuttingDown = false;

  // Synchronous check-and-add, so simultaneous calls cannot both start a loop.
  // The demo loops forever; any other match stops after it completes.
  function startSimulation(publicId, options = {}) {
    if (shuttingDown || simulators.has(publicId)) {
      return { started: false };
    }
    const simulator = createMatchSimulator({
      ...simulatorDefaults,
      loop: publicId === DEMO_MATCH_PUBLIC_ID,
      ...options,
      publicId,
      ownerId,
      onFinish: () => {
        if (simulators.get(publicId) === simulator) {
          simulators.delete(publicId);
        }
      },
    });
    simulators.set(publicId, simulator);
    simulator.start();
    return { started: true };
  }

  // Starts the demo, and resumes any other match a restart left live. Loops
  // start on timers, so this never waits for a delivery to be saved.
  async function startAutoSimulations() {
    if (shuttingDown) {
      return;
    }
    startSimulation(DEMO_MATCH_PUBLIC_ID);
    // startSimulation() checks shuttingDown again, in case shutdown began
    // while the live matches were being read.
    for (const publicId of await listLiveMatchIds()) {
      startSimulation(publicId);
    }
  }

  // Each loop finishes its current save and releases its lease. The manager
  // can start loops again afterwards.
  async function stopAllSimulations() {
    const running = [...simulators.values()];
    simulators.clear();
    await Promise.all(running.map((simulator) => simulator.stop()));
  }

  // For process shutdown. The flag is set synchronously, before the snapshot
  // that stopAllSimulations() takes, so no loop can be added after it.
  async function shutdown() {
    shuttingDown = true;
    await stopAllSimulations();
  }

  return {
    startSimulation,
    startAutoSimulations,
    stopAllSimulations,
    shutdown,
    isSimulating: (publicId) => simulators.has(publicId),
    // Matches whose lease this process holds right now (it is the one bowling).
    leasedMatchIds: () => [...simulators].filter(([, simulator]) => simulator.hasLease()).map(([publicId]) => publicId),
  };
}

// The manager used by the server and the simulate endpoint. Every committed
// delivery goes to the delivery events, never straight to WebSocket clients.
export const simulationManager = createSimulationManager({ onDelivery: deliveryEvents.publishDelivery });
