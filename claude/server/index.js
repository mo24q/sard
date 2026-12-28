/** Sard for AI apps: an MCP server on stdio, and a small hub on this computer that the GM's Foundry page asks for work. */
"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const { randomUUID } = require("node:crypto");
const readline = require("node:readline");

const PORT = Number(process.env.SARD_PORT) || 39117, HOST = "127.0.0.1";
const POLL = 25000, LIMIT = 120000, FRESH = 35000, MOST = 1024 * 1024;
const CLOSED = "سرد غير متصل. افتح عالمك في Foundry بحساب الراوي، وفعّل «وصلة الذكاء الاصطناعي» من إعدادات سرد.";

/* ---------------------------------------- */
/*  The hub                                 */
/* ---------------------------------------- */

const queue = [], pages = [], open = new Map();
let seen = 0;

/** Only pages served from this computer or the home network. No website can pretend to be one: browsers write this header themselves. */
function local(origin) {
  try {
    const { hostname: h, protocol } = new URL(origin);
    return /^https?:$/.test(protocol) && (["localhost", "127.0.0.1", "[::1]"].includes(h) || /^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(h));
  } catch { return false; }
}

function hand() {
  while (queue.length && pages.length) {
    const page = pages.shift(), job = queue.shift();
    clearTimeout(page.timer);
    reply(page.res, 200, job);
  }
}

/** Foundry's Data folder, when this file runs from inside the system. */
const DATA = (() => {
  const up = path.resolve(__dirname, "../../../..");
  return path.relative(up, __dirname).split(path.sep).join("/") === "systems/sard/claude/server" && path.basename(up) === "Data" ? up : null;
})();
const PICTURE = /\.(webp|png|jpe?g|jfif|gif|avif|apng)$/i, ASIDE = "_قديم";

/** Put aside pictures that Foundry has already saved under a new name. Nothing is deleted, and nothing moves unless its new copy is the very same. */
async function aside(list) {
  const done = [];
  if (!DATA || !Array.isArray(list)) return done;
  const root = await fs.realpath(DATA);
  const inside = async file => {
    if (typeof file !== "string" || !PICTURE.test(file) || /^(systems|modules)\//i.test(file)) throw new Error("not a picture");
    const real = await fs.realpath(path.resolve(root, file)), from = path.relative(root, real);
    if (from.startsWith("..") || path.isAbsolute(from)) throw new Error("outside");
    return real;
  };
  for (const { old, now } of list.slice(0, 200)) {
    try {
      let was;
      try { was = await inside(old); } catch (error) { if (error.code === "ENOENT") done.push(old); continue; }
      const is = await inside(now);
      if (was === is || !(await fs.readFile(was)).equals(await fs.readFile(is))) continue;
      const dir = path.join(path.dirname(was), ASIDE), { name, ext } = path.parse(was);
      await fs.mkdir(dir, { recursive: true });
      let to = path.join(dir, name + ext);
      for (let n = 2; await fs.access(to).then(() => true, () => false); n++) to = path.join(dir, `${name} ${n}${ext}`);
      await fs.rename(was, to);
      done.push(old);
    } catch { /* Left where it is, and tried again later. */ }
  }
  return done;
}

function submit(name, args) {
  if (!pages.length && Date.now() - seen > FRESH) return Promise.resolve({ error: CLOSED });
  return new Promise(done => {
    const id = randomUUID(), job = { id, name, args };
    const timer = setTimeout(() => {
      open.delete(id);
      const at = queue.indexOf(job);
      if (at >= 0) queue.splice(at, 1);
      done({ error: at >= 0 ? CLOSED : "لم يصل رد من Foundry في الوقت. قد يكون الأمر نُفذ، فاقرأ الشخصية قبل إعادته." });
    }, LIMIT);
    open.set(id, answer => { clearTimeout(timer); open.delete(id); done(answer); });
    queue.push(job);
    hand();
  });
}

function reply(res, status, data) {
  res.writeHead(status, data ? { "Content-Type": "application/json; charset=utf-8" } : {});
  res.end(data ? JSON.stringify(data) : undefined);
}

async function body(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) { size += part.length; if (size > MOST) throw new Error("too large"); parts.push(part); }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

const hub = http.createServer(async (req, res) => {
  try {
    const { origin, host } = req.headers;
    if (host !== `${HOST}:${PORT}` || (origin && !local(origin))) return reply(res, 403);
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "content-type, x-sard");
      res.setHeader("Access-Control-Allow-Private-Network", "true");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") return reply(res, 204);
    const who = req.headers["x-sard"], at = `${req.method} ${req.url}`;
    // Pages do the work, and only other copies of this server may ask for it.
    if (who === "page" && origin && at === "GET /next") {
      seen = Date.now();
      const page = { res, timer: setTimeout(() => { drop(); reply(res, 204); }, POLL) };
      const drop = () => { const i = pages.indexOf(page); if (i >= 0) pages.splice(i, 1); clearTimeout(page.timer); };
      res.on("close", drop);
      pages.push(page);
      return hand();
    }
    if (who === "page" && origin && at === "POST /answer") {
      seen = Date.now();
      const { id, text, error } = await body(req);
      open.get(id)?.(error ? { error: String(error) } : { text: String(text) });
      return reply(res, 204);
    }
    if (who === "page" && origin && at === "POST /aside") return reply(res, 200, { done: await aside(await body(req)) });
    if (who === "server" && !origin && at === "POST /call") {
      const { name, args } = await body(req);
      return reply(res, 200, await submit(name, args));
    }
    reply(res, 404);
  } catch { if (!res.headersSent) reply(res, 400); }
});

/** An app may run several copies of this server. The first holds the hub, and another takes over if it closes. */
let hosting = false;
const host = () => new Promise(done => {
  if (hosting) return done(true);
  const failed = () => { hub.off("listening", ready); done(false); }, ready = () => { hub.off("error", failed); hosting = true; done(true); };
  hub.once("error", failed);
  hub.once("listening", ready);
  hub.listen(PORT, HOST);
});

function ask(name, args) {
  return new Promise((done, failed) => {
    const req = http.request({ host: HOST, port: PORT, path: "/call", method: "POST", headers: { "X-Sard": "server", "Content-Type": "application/json" }, timeout: LIMIT + 5000 }, async res => {
      try { res.statusCode === 200 ? done(await body(res)) : failed(new Error(`HTTP ${res.statusCode}`)); } catch (error) { failed(error); }
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", failed);
    req.end(JSON.stringify({ name, args }));
  });
}

async function call(name, args) {
  if (await host()) return submit(name, args);
  try { return await ask(name, args); } catch (error) {
    // Asked again only when nobody was there to hear it, so no change is ever made twice.
    if (error.code === "ECONNREFUSED" && await host()) return submit(name, args);
    return { error: `تعذر الوصول إلى سرد على المنفذ ${PORT}: ${error.message}` };
  }
}
host();
setInterval(() => { if (!hosting) host(); }, 10000).unref();

/* ---------------------------------------- */
/*  What the AI sees                        */
/* ---------------------------------------- */

const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const RULES = `Sard (سرد) is an Arabic system. Two kinds of character work differently:
- hero: the players' characters. Skills with points, three defences, four resources (health, sanity, mana, luck). Leave them alone unless asked.
- npc (important) and mob (many tokens): a SIMPLE sheet. Only the three stats body, mind, soul, plus health, init, speed, abilities, and resources or counters when they need them. No skills, no skill points, no save_*.
Rules of npc and mob, worked out by the system itself:
- every check and attack = d20 + the WHOLE stat;
- there is no armour class and targets never roll: whoever attacks or casts rolls against 10 + the target's body, mind or soul (heroes: the stat plus the points of save_*);
- damage = what the ability says + HALF the stat, once per blow. So write dice only ("2d6"), never "+ [الجسد]" and never a fixed dc.
In an ability: weapon or spell alike is check {kind:"attack", stat: the user's, against}. against: either (default, most weapons: the higher of body and mind), body (can only be endured), mind (can only be avoided: ambush, trick, explosion), soul (mental, provoking). Steps use when:"success", or "graze" for full damage on a hit and half on a miss (none when it misses by 10); with no check, check.stat is the stat whose half joins the damage. A stat of 0 is common, 4 trained, 8 strong, 12 and up legendary.
A 20 doubles the damage and any other critical success (10 over) takes the best dice, by itself; its owner may turn it into prone, push, expose or daze on the card. A 1 fails critically, and each point of luck.burden adds one more face (2 points: 1 to 3); so does a pushed roll that fails. A critical failure rolls on a table of short effects by itself. A hero who loses half of a resource at once gets +1 burden, and the GM decides on the card about the injury the table gives; never write those effects yourself. Steps with when:"critical" still fire on a critical success.
Names and texts are written in Arabic. Players' groups can be read with sard_read group, to balance a fight against them.`;
const parts = {
  set: { type: "object", description: "Numbers: health, sanity, mana, luck (number = new max, or {value,max,temp,burden}); init, speed; body, mind, soul; name, role, img. Heroes only: save_body, save_mind, save_soul (points added to the defence). For npc and mob, which show health alone until another resource is set here: rolls (full|half stat), and the card kind, race, age, group, level, state in Arabic words; their token picture is renamed to match" },
  skills: { type: "object", description: 'Heroes only, refused for npc and mob. {"skill name": points | {points,stat:body|mind|soul,name} | null to delete}. Adds missing ones' },
  resist: { type: "object", description: '{"damage type": number | null}' },
  counters: { type: "object", description: '{"counter name": number | {value,max} | null}. For npc and mob' },
  notes: { type: "object", description: '{"page title": text | null}. Private pages of the character' },
  items: { type: "array", items: { type: "object" }, description: 'Abilities to change or add: [{name, rename?, img?, ...changed fields only}]. A list such as steps is replaced whole, or patched by row: {"steps":{"0":{"amount":"2d6"}}}; row null deletes it, the next free number adds one. type is ability unless rune|gesture|inflection|art|technique|knack. Read guide:true once before writing a new one' },
  remove: { type: "array", items: { type: "string" }, description: "Abilities to delete. The GM must approve in Foundry" }
};
const TOOLS = [
  {
    name: "sard_read", command: "read", annotations: { title: "قراءة من سرد", readOnlyHint: true },
    description: "Read the Foundry world open in the Sard system. No arguments: list characters. actor: short summary, with the rolls, save DC and damage bonus already worked out. group: strength, health and damage of a group the GM made. actor + items: those abilities, default values omitted. item: a thing of the world. journal: its pages, or one page. guide: how abilities are written.",
    inputSchema: object({ list: { type: "string", enum: ["actors", "items", "journals", "groups", "library"] }, item: { type: "string" }, journal: { type: "string" }, page: { type: "string" }, group: { type: "string" }, actor: { type: "string", description: "Name or id" }, items: { type: "array", items: { type: "string" } }, guide: { type: "boolean" } })
  },
  {
    name: "sard_edit", command: "edit", annotations: { title: "تعديل شخصية في سرد", readOnlyHint: false, destructiveHint: false },
    description: "Change a character in the open world, live. Send only what changes, all in one call; any mistake changes nothing. The GM sees a card with undo. No need to read back.",
    inputSchema: object({ actor: { type: "string", description: "Name or id" }, ...parts, delete: { type: "boolean", description: "Delete the whole character, alone with actor. The GM must approve" } }, ["actor"])
  },
  {
    name: "sard_create", command: "create", annotations: { title: "إنشاء شخصية في سرد", readOnlyHint: false, destructiveHint: false },
    description: "Create a character in the open world. role: hero (player), npc (important), mob (each token has its own health). npc and mob have no skills: they roll d20 + the whole stat, DC 12 + half the stat, damage + half the stat, all worked out by Sard; write dice only. from copies a character of the world or of Sard's library first.",
    inputSchema: object({ name: { type: "string" }, role: { type: "string", enum: ["hero", "npc", "mob"] }, from: { type: "string" }, set: parts.set, skills: parts.skills, resist: parts.resist, counters: parts.counters, notes: parts.notes, items: parts.items }, ["name"])
  },
  {
    name: "sard_item", command: "item", annotations: { title: "أغراض العالم في سرد", readOnlyHint: false, destructiveHint: false },
    description: "Create a loose item of the world, or change the one with this name. Beside name, type (ability, effect, skillPack, rune, gesture, inflection, art, technique, knack), rename, img, folder and delete, send the item's own fields, as in items of sard_edit. Weapons, armor and potions are abilities with tags.",
    inputSchema: { type: "object", properties: { name: { type: "string" }, type: { type: "string" }, rename: { type: "string" }, img: { type: "string" }, folder: { type: "string" }, delete: { type: "boolean" } }, required: ["name"], additionalProperties: true }
  },
  {
    name: "sard_journal", command: "journal", annotations: { title: "يوميات سرد", readOnlyHint: false, destructiveHint: false },
    description: "Create a journal, or change the one with this name. Pages not mentioned stay as they are. text is HTML; append adds to the end without sending the page again.",
    inputSchema: object({ name: { type: "string" }, rename: { type: "string" }, folder: { type: "string" }, delete: { type: "boolean" }, pages: { type: "array", items: object({ name: { type: "string" }, rename: { type: "string" }, text: { type: "string" }, append: { type: "string" }, src: { type: "string", description: "Picture path, for an image page" }, delete: { type: "boolean" } }, ["name"]) } }, ["name"])
  }
];
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const METHODS = {
  initialize: ({ protocolVersion } = {}) => ({
    protocolVersion: VERSIONS.includes(protocolVersion) ? protocolVersion : VERSIONS[1],
    capabilities: { tools: {} }, serverInfo: { name: "sard", title: "سرد", version: "1.2.3" }, instructions: RULES
  }),
  ping: () => ({}),
  "tools/list": () => ({ tools: TOOLS.map(({ command, ...tool }) => tool) }),
  async "tools/call"({ name, arguments: args = {} } = {}) {
    const tool = TOOLS.find(t => t.name === name);
    if (!tool) throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
    const { text, error } = await call(tool.command, args);
    return { content: [{ type: "text", text: error ?? text }], ...error ? { isError: true } : {} };
  }
};

const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
let busy = 0, ended = false;
const leave = () => { if (ended && !busy) process.exit(0); };
const input = readline.createInterface({ input: process.stdin });
input.on("line", async line => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: "Parse error" } }); }
  const { id, method, params } = message ?? {};
  if (id === undefined || method === undefined) return;
  busy++;
  try {
    if (!Object.hasOwn(METHODS, method)) throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    send({ id, result: await METHODS[method](params) });
  } catch (error) { send({ id, error: { code: error.code ?? -32603, message: error.message } }); }
  busy--;
  leave();
});
input.on("close", () => { ended = true; leave(); });
