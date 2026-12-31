const path = require("node:path");
const { randomUUID } = require("node:crypto");
function events(emit, cwd) {
  const items = new Map(),
    prefix = randomUUID() + ":";
  const message = (text, kind = "agent_message_chunk") =>
    emit({ sessionUpdate: kind, content: { type: "text", text } });
  function handle(e) {
    if (e.type === "turn.usage") {
      if (Number.isFinite(e.credits) && e.credits >= 0)
        emit({
          sessionUpdate: "usage_update",
          used: 0,
          size: 0,
          cost: { amount: e.credits, currency: "credits" },
          _meta: {
            stable: e.stable === true,
            turnCredits: e.turn_credits ?? null,
            estimated: e.estimated === true,
          },
        });
      return;
    }
    if (e.type === "turn.waited")
      return message("等待子任务完成。\n", "agent_thought_chunk");
    const i = e.item;
    if (!i?.id || !e.type.startsWith("item.")) return;
    const old = items.get(i.id);
    if (old?.done) return;
    const done = e.type === "item.completed",
      toolCallId = prefix + i.id;
    const entry = { done };
    items.set(i.id, entry);
    if (["answer_markdown", "note", "update"].includes(i.kind)) {
      const full = i.markdown || "",
        prior = old?.text || "";
      entry.text = full;
      const delta = full.startsWith(prior)
        ? full.slice(prior.length)
        : "\n" + full;
      if (delta)
        message(
          delta,
          i.kind === "answer_markdown"
            ? "agent_message_chunk"
            : "agent_thought_chunk",
        );
      return;
    }
    if (i.kind === "step" || i.kind === "subagent") {
      const title = i.title || i.tool_name || "Computer";
      const kind = /read|view/i.test(i.tool_name)
        ? "read"
        : /search/i.test(i.tool_name)
          ? "search"
          : /edit|patch|write/i.test(i.tool_name)
            ? "edit"
            : /shell|bash|command/i.test(i.tool_name)
              ? "execute"
              : "other";
      const status = ["failed", "cancelled"].includes(i.status)
        ? "failed"
        : done || i.status === "completed"
          ? "completed"
          : i.status === "pending"
            ? "pending"
            : "in_progress";
      if (old?.status === status && old.title === title)
        return Object.assign(entry, { status, title });
      Object.assign(entry, { status, title });
      emit({
        sessionUpdate: old ? "tool_call_update" : "tool_call",
        toolCallId,
        title,
        kind,
        status,
      });
    } else if (i.kind === "diff" && done && Array.isArray(i.lines)) {
      const file = path.resolve(cwd, i.path);
      const rel = path.relative(cwd, file);
      const text = i.lines
        .map(
          (l) =>
            (l.kind === "add" ? "+" : l.kind === "delete" ? "-" : " ") + l.text,
        )
        .join("\n");
      emit({
        sessionUpdate: "tool_call",
        toolCallId,
        kind: "edit",
        title: "Diff: " + i.path,
        status: "completed",
        locations:
          rel.startsWith("..") || path.isAbsolute(rel) ? [] : [{ path: file }],
        content: [
          {
            type: "content",
            content: {
              type: "text",
              text:
                text + (i.omitted ? "\n… " + i.omitted + " lines omitted" : ""),
            },
          },
        ],
      });
    } else if (i.kind === "notice" && done)
      message(i.message + "\n", "agent_thought_chunk");
  }
  return handle;
}
module.exports = { events };
