import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export function subscribeFeishuMessages({ onMessage }) {
  const child = spawn(
    "lark-cli",
    ["event", "+subscribe", "--event-types", "im.message.receive_v1", "--compact", "--quiet"],
    {
      stdio: ["ignore", "pipe", "pipe"]
    }
  );

  const stdout = createInterface({ input: child.stdout });
  const stderr = createInterface({ input: child.stderr });

  stdout.on("line", async (line) => {
    const event = parseEvent(line);
    if (!event || event.type !== "im.message.receive_v1") {
      return;
    }

    try {
      await onMessage(event);
    } catch (error) {
      console.error("[bot] failed to handle message", error);
    }
  });

  stderr.on("line", (line) => {
    if (line.trim()) {
      console.error(`[lark-event] ${line}`);
    }
  });

  child.on("exit", (code, signal) => {
    console.log(`[lark-event] exited code=${code ?? ""} signal=${signal ?? ""}`);
  });

  return child;
}

function parseEvent(line) {
  try {
    return JSON.parse(line);
  } catch {
    console.error(`[lark-event] ignored non-json line: ${line}`);
    return null;
  }
}
