/** Real dice on the table, when the Dice So Nice module is there to throw them. */
import { nameOf } from "./cards.mjs";

/** Nothing waits longer than this for dice to settle, so a sleepy computer never stops the game. */
const PATIENCE = 4500;

/** Whose dice are being thrown: the player who asked, not the GM's client that does the work. */
let thrower = null;
/** Empty when the system throws by itself, such as a save at the start of a turn. */
export const throwerId = () => thrower?.id ?? "";
export async function throwingAs(user, work) {
  const before = thrower;
  thrower = user;
  try { return await work(); } finally { thrower = before; }
}

/**
 * Show dice already rolled to everyone, all at once.
 * @param {Roll[]} rolls
 * @param {object} [o]
 * @param {Actor} [o.actor]  Who rolls, so the module can keep what it is told to keep secret
 * @param {boolean} [o.wait]  Return only once they have settled
 * @param {ChatMessage} [o.like]   A card whose secrecy these dice share
 */
export async function tumble(rolls, { actor = null, wait = true, like = null } = {}) {
  const { dice3d } = game, real = rolls.filter(r => r?.dice?.length);
  if (!dice3d?.showForRoll || !real.length) return;
  try {
    const speaker = actor ? ChatMessage.implementation.getSpeaker({ actor, alias: actor.token?.name ?? nameOf(actor) }) : null;
    const shown = Promise.all(real.map(r => dice3d.showForRoll(r, thrower ?? game.user, true, like?.whisper.length ? like.whisper : null, !!like?.blind, null, speaker)))
      .catch(error => console.warn("سرد | Dice So Nice", error));
    if (wait && !document.hidden) await Promise.race([shown, new Promise(done => setTimeout(done, PATIENCE))]);
  } catch (error) {
    // Dice are for show. Whatever happens to them, the ability goes on.
    console.warn("سرد | Dice So Nice", error);
  }
}
