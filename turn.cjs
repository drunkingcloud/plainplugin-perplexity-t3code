const { spawn, execFile } = require("node:child_process");
const { events } = require("./events.cjs");
const { uuid } = require("./store.cjs");
function run({
  cli,
  s,
  id,
  prompt,
  emit,
  save,
  files = [],
  skill,
  launch = spawn,
  exec = execFile,
}) {
  const flags = [
    ...(s.model === "computer" ? [] : ["--model", s.model]),
    ...(s.effort ? ["--effort", s.effort] : []),
  ];
  const args = [
    "computer",
    "exec",
    "--json",
    "--usage",
    "--on-interaction",
    "fail",
    ...files.flatMap((f) => ["--attach", f]),
    ...(skill ? ["--skill", skill] : []),
    "--verbose=2",
    "--no-save-assets",
    "--timeout",
    "30m",
    ...(s.thread
      ? ["--resume", s.thread]
      : [
          ...(s.fork ? ["--fork", s.fork] : []),
          "--device",
          "here",
          "--no-project",
          ...flags,
        ]),
    "-",
  ];
  const child = launch(cli, args, {
    cwd: s.cwd,
    windowsHide: true,
    shell: false,
  });
  const render = events(emit, s.cwd);
  let buffer = "",
    problem = "",
    terminal = "",
    confirmed = false,
    stopping = false,
    cancelled = false,
    finished = false,
    timer,
    started = false,
    ended = false,
    interaction = false;
  const link = () =>
    s.thread ? " https://www.perplexity.ai/computer/tasks/" + s.thread : "";
  return new Promise((resolve, reject) => {
    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      s.cancel = null;
      child.stdout.destroy();
      child.stderr.destroy();
      if (terminal === "turn.cancelled" || confirmed)
        return resolve({ stopReason: "cancelled" });
      if (cancelled && !terminal)
        return reject(
          Error("未能确认远端停止，请检查 Computer 会话。" + link()),
        );
      if (interaction)
        return reject(
          Error("Computer 正在等待你的回复或授权，请打开会话处理。" + link()),
        );
      if (problem || terminal !== "turn.completed")
        return reject(
          Error((problem || "Computer CLI 未返回完成事件。") + link()),
        );
      resolve({ stopReason: "end_turn" });
    }
    function stop() {
      if (stopping || finished || terminal || !started) return;
      stopping = true;
      exec(
        cli,
        ["computer", "session", "stop", s.thread, "--yes", "--json"],
        { windowsHide: true, timeout: 10000 },
        (err) => {
          if (finished) return;
          if (!err) confirmed = true;
          if (confirmed || ended) {
            child.kill();
            finish();
          }
        },
      );
    }
    s.cancel = () => {
      if (cancelled || terminal || finished) return;
      cancelled = true;
      timer = setTimeout(() => {
        child.kill();
        finish();
      }, 15000);
      stop();
    };
    function line(raw) {
      if (finished || !raw.trim()) return;
      try {
        const e = JSON.parse(raw);
        if (e.type === "session.started") {
          if (
            !uuid(e.thread_id) ||
            e.thread_id === s.fork ||
            (s.thread && s.thread !== e.thread_id)
          )
            throw Error("Computer session mismatch");
          s.thread = e.thread_id;
          started = true;
          if (cancelled) stop();
          save(id, s);
        } else if (e.type === "error" || e.type === "turn.failed") {
          problem =
            problem ||
            (e.recovery === "sign_in"
              ? "请先运行 Perplexity CLI login。"
              : String(
                  e.error?.message ||
                    e.error ||
                    e.code ||
                    "Computer run failed",
                ).slice(0, 600));
        } else if (
          e.type === "interaction.requested" ||
          e.type === "turn.awaiting_reply"
        ) {
          interaction = true;
        } else if (e.type === "interaction.resolved") {
          interaction = false;
        } else if (["turn.completed", "turn.cancelled"].includes(e.type))
          terminal = e.type;
        else if (!cancelled) render(e);
      } catch (e) {
        problem =
          e instanceof SyntaxError
            ? "Computer 输出不是有效的 JSON 事件。"
            : e.message;
      }
    }
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const l of lines) line(l);
    });
    child.stderr.resume();
    child.on("error", (e) => {
      problem = "CLI 启动失败: " + e.code;
      finish();
    });
    function drain() {
      if (finished || ended) return;
      ended = true;
      if (buffer) line(buffer);
      if (!cancelled || terminal || confirmed || !stopping) finish();
    }
    child.once("exit", () => setTimeout(drain, 450).unref());
    child.once("close", drain);
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
}
module.exports = { run };
