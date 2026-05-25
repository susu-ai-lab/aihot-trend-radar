import cron from "node-cron";
import { fileURLToPath } from "node:url";
import { startChatAgent } from "./agents/chatAgent.js";
import { runBackfill } from "./backfill.js";
import { config } from "./config.js";
import { runOnce } from "./run.js";

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2] || "once";

  if (mode === "once") {
    runOnce()
      .then(() => {
        process.exitCode = 0;
      })
      .catch(handleFatal)
      .finally(() => {
        process.exit();
      });
  } else if (mode === "backfill") {
    runBackfill(process.argv.slice(3))
      .then(() => {
        process.exitCode = 0;
      })
      .catch(handleFatal)
      .finally(() => {
        process.exit();
      });
  } else if (mode === "schedule") {
    startScheduler();
  } else if (mode === "bot") {
    startChatAgent();
  } else if (mode === "all") {
    startScheduler();
    startChatAgent();
  } else {
    console.error(`Unknown mode: ${mode}. Use "once", "backfill", "schedule", "bot", or "all".`);
    process.exitCode = 1;
  }
}

export function startScheduler() {
  const schedules = [
    ["morning", config.morningCron],
    ["evening", config.eveningCron]
  ];

  for (const [name, expression] of schedules) {
    cron.schedule(
      expression,
      () => {
        console.log(`[schedule:${name}] running at ${new Date().toISOString()}`);
        runOnce().catch((error) => {
          console.error(`[schedule:${name}] failed`, error);
        });
      },
      { timezone: config.timezone }
    );
  }

  console.log(`[schedule] AI observation monitor started. Timezone: ${config.timezone}`);
  console.log(`[schedule] morning=${config.morningCron}, evening=${config.eveningCron}`);
}

function handleFatal(error) {
  console.error(error);
  process.exitCode = 1;
}
