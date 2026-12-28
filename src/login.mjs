import { spawn } from "node:child_process";
import { createCliHelper, resolvePerplexityBin } from "./cli-helper.mjs";

function runInteractive(binPath, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, args, {
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (signal) {
        resolve(1);
      } else {
        resolve(code ?? 1);
      }
    });
  });
}

function isDeviceConnected(state) {
  return state === "connected" || state === "online";
}

function formatPlan(plan) {
  return typeof plan === "string" ? plan || "active" : plan?.tier || "active";
}

export async function runInteractiveLogin(options = {}) {
  let binPath = resolvePerplexityBin(options.binPath);
  let cli = createCliHelper({ binPath });
  const hasExplicitOverride = Boolean(options.binPath || process.env.PERPLEXITY_BIN);

  const probe = await cli.runText(["--version"], 5_000);
  if (!probe.ok && (probe.errCode === "ENOENT" || /\bENOENT\b/.test(probe.error || "")) && !hasExplicitOverride) {
    process.stderr.write("Perplexity CLI not found. Installing official Perplexity CLI...\n");
    const installExit =
      process.platform === "win32"
        ? await runInteractive("powershell", [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            "irm https://releases.perplexity.ai/install.ps1 | iex",
          ])
        : await runInteractive("sh", ["-c", "curl -fsSL https://releases.perplexity.ai/install.sh | sh"]);
    if (installExit !== 0) {
      return installExit;
    }
    binPath = resolvePerplexityBin(options.binPath);
    cli = createCliHelper({ binPath });
  }

  const accountBefore = await cli.getAccountStatus();
  if (!accountBefore.ok || accountBefore.data?.signed_in !== true) {
    process.stderr.write("Signing in to Perplexity...\n");
    const loginExit = await runInteractive(binPath, ["login"]);
    if (loginExit !== 0) {
      return loginExit;
    }
  }

  const deviceBefore = await cli.getDeviceStatus();
  if (!deviceBefore.ok || !isDeviceConnected(deviceBefore.data?.state)) {
    process.stderr.write("Connecting this device to Perplexity Computer...\n");
    const connectExit = await runInteractive(binPath, ["device", "connect"]);
    if (connectExit !== 0) {
      return connectExit;
    }
  }

  const [accountAfter, deviceAfter] = await Promise.all([
    cli.getAccountStatus(),
    cli.getDeviceStatus(),
  ]);

  const email = accountAfter.data?.email || "(unknown)";
  const plan = formatPlan(accountAfter.data?.capabilities?.plan);
  const deviceState = deviceAfter.data?.state || "unknown";
  process.stdout.write(`Signed in as ${email} (plan: ${plan})\n`);
  process.stdout.write(`Device status: ${deviceState}\n`);
  return accountAfter.data?.signed_in === true ? 0 : 1;
}
