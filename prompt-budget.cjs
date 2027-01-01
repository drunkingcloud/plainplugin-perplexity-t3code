// Local native-ACP compatibility policy, not a claim about CLI internals.
const LIMIT = 40000;
function checkPromptBudget(prompt) {
  let points = 0, units = 0, bytes = 0, count = 0;
  const lengths = [];
  for (const part of prompt) {
    if (part?.type !== "text" || typeof part.text !== "string") continue;
    let length = 0;
    for (const _ of part.text) length++;
    if (count++ > 0) {
      points += 2;
      units += 2;
      bytes += 2;
    }
    points += length;
    units += part.text.length;
    bytes += Buffer.byteLength(part.text);
    if (lengths.length < 8) lengths.push(length);
  }
  if (points > LIMIT) {
    throw Error(
      `Computer 本地预检：合计 ${points} 字符，预算 ${LIMIT}，超出 ${points - LIMIT}。` +
      `文本块 ${count} 个（${lengths.join(", ")}${count > 8 ? ", …" : ""}），` +
      `块间按双换行计；UTF-16 码元 ${units}，UTF-8 字节 ${bytes}。` +
      "含可能的历史交接和系统指令。未提交、未截断；请先恢复原会话或检查交接内容。",
    );
  }
}
module.exports = { checkPromptBudget };
