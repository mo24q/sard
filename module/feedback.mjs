/** Show what an ability did as numbers over the token, using Foundry's own scrolling text. */
const COLORS = { health: "#34c56a", sanity: "#c084fc", mana: "#60a5fa", luck: "#fbbf24" };

export function showNumbers(actor, changes, options) {
  if (!canvas.ready) return;
  const { TOP, BOTTOM, CENTER } = CONST.TEXT_ANCHOR_POINTS;
  for (const [id, delta] of Object.entries(options.sard?.numbers ?? {})) {
    if (!delta) continue;
    for (const token of actor.getActiveTokens()) {
      if (token.visible) canvas.interface.createScrollingText(token.center, `${options.sard.crit ? "حاسم! " : ""}${delta > 0 ? "+" : "−"}${Math.abs(delta)}`, {
        anchor: CENTER, direction: delta > 0 ? TOP : BOTTOM, fontSize: options.sard.crit ? 46 : 32,
        fill: id === "health" && delta < 0 ? "#fb7185" : COLORS[id], stroke: 0x000000, strokeThickness: 4, jitter: 0.2
      });
    }
  }
}
